/** Executes IR programs against a memory image. Names are case-insensitive, as in IEC 61131-3. */
import { createFb, type FbInstance } from './fb';
import type { DataType, Expr, Program, Stmt, Value } from './ir';

export class PlcRuntimeError extends Error {}

const key = (name: string) => name.toUpperCase();

function defaultValue(type: DataType): Value {
  return type === 'BOOL' ? false : 0;
}

function coerce(type: DataType, v: Value): Value {
  switch (type) {
    case 'BOOL': return Boolean(v);
    case 'INT': return Math.trunc(Number(v));
    case 'REAL':
    case 'TIME': return Number(v);
  }
}

/** Guards against `WHILE`-style runaway loops in future languages; IF-only programs never hit it. */
const MAX_STATEMENTS_PER_SCAN = 1_000_000;

export class Memory {
  readonly values = new Map<string, Value>();
  readonly types = new Map<string, DataType>();
  readonly fbs = new Map<string, FbInstance>();

  constructor(program: Program) {
    for (const v of program.vars) {
      const k = key(v.name);
      this.types.set(k, v.type);
      this.values.set(k, coerce(v.type, v.initial ?? defaultValue(v.type)));
    }
    for (const fb of program.fbs) this.fbs.set(key(fb.name), createFb(fb.type));
  }

  get(name: string): Value {
    const v = this.values.get(key(name));
    if (v === undefined) throw new PlcRuntimeError(`Unknown variable '${name}'`);
    return v;
  }

  set(name: string, v: Value): void {
    const k = key(name);
    const type = this.types.get(k);
    if (!type) throw new PlcRuntimeError(`Unknown variable '${name}'`);
    this.values.set(k, coerce(type, v));
  }

  has(name: string): boolean {
    return this.values.has(key(name));
  }

  fb(name: string): FbInstance {
    const fb = this.fbs.get(key(name));
    if (!fb) throw new PlcRuntimeError(`Unknown function block instance '${name}'`);
    return fb;
  }
}

export function evaluate(e: Expr, mem: Memory): Value {
  switch (e.k) {
    case 'lit': return e.v;
    case 'var': return mem.get(e.name);
    case 'member': {
      const pins = mem.fb(e.obj).pins;
      const v = pins[key(e.field)];
      if (v === undefined) throw new PlcRuntimeError(`'${e.obj}' has no output '${e.field}'`);
      return v;
    }
    case 'not': {
      const v = evaluate(e.e, mem);
      return typeof v === 'boolean' ? !v : ~v;
    }
    case 'neg': return -Number(evaluate(e.e, mem));
    case 'bin': {
      const a = evaluate(e.a, mem);
      const b = evaluate(e.b, mem);
      switch (e.op) {
        case 'AND': return typeof a === 'boolean' ? a && Boolean(b) : Number(a) & Number(b);
        case 'OR': return typeof a === 'boolean' ? a || Boolean(b) : Number(a) | Number(b);
        case 'XOR': return typeof a === 'boolean' ? a !== Boolean(b) : Number(a) ^ Number(b);
        case '=': return Number(a) === Number(b);
        case '<>': return Number(a) !== Number(b);
        case '<': return Number(a) < Number(b);
        case '<=': return Number(a) <= Number(b);
        case '>': return Number(a) > Number(b);
        case '>=': return Number(a) >= Number(b);
        case '+': return Number(a) + Number(b);
        case '-': return Number(a) - Number(b);
        case '*': return Number(a) * Number(b);
        case '/':
          if (Number(b) === 0) throw new PlcRuntimeError('Division by zero');
          return Number(a) / Number(b);
        case 'MOD':
          if (Number(b) === 0) throw new PlcRuntimeError('Division by zero (MOD)');
          return Number(a) % Number(b);
      }
    }
  }
}

export function execute(body: Stmt[], mem: Memory, nowMs: number): void {
  let budget = MAX_STATEMENTS_PER_SCAN;
  const run = (stmts: Stmt[]): void => {
    for (const s of stmts) {
      if (--budget < 0) throw new PlcRuntimeError('Scan took too many steps (endless loop?)');
      switch (s.k) {
        case 'assign':
          mem.set(s.target, evaluate(s.e, mem));
          break;
        case 'if': {
          const hit = s.branches.find((b) => Boolean(evaluate(b.cond, mem)));
          run(hit ? hit.body : s.otherwise);
          break;
        }
        case 'call': {
          const fb = mem.fb(s.fb);
          for (const [pin, e] of Object.entries(s.args)) {
            const k = key(pin);
            if (!(k in fb.pins)) throw new PlcRuntimeError(`${fb.type} '${s.fb}' has no input '${pin}'`);
            fb.pins[k] = evaluate(e, mem);
          }
          fb.execute(nowMs);
          break;
        }
      }
    }
  };
  run(body);
}
