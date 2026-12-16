/**
 * Structured Text (IEC 61131-3) subset → IR.
 *
 * Supported:
 *   VAR ... END_VAR blocks (BOOL, INT, REAL, TIME and the standard FBs), with optional `:= initial`
 *   x := expr;          IF / ELSIF / ELSE / END_IF
 *   Fb(IN := a, PT := T#2s);     Fb.Q     (TON TOF TP CTU CTD R_TRIG F_TRIG PID)
 *   NOT AND & OR XOR  = <> < <= > >=  + - * / MOD   TRUE FALSE   T#1s500ms
 *   (* block *) and // line comments
 */
import { FB_TYPES, type BinOp, type DataType, type Expr, type FbDecl, type FbType, type Program, type Stmt, type Value, type VarDecl } from '../ir';
import { StSyntaxError, tokenize, type Token } from './lexer';

const DATA_TYPES: readonly DataType[] = ['BOOL', 'INT', 'REAL', 'TIME'];

const KEYWORDS = new Set([
  'VAR', 'END_VAR', 'IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF',
  'AND', 'OR', 'XOR', 'NOT', 'MOD', 'TRUE', 'FALSE',
]);

/** Valid FB pin names, so typos like `T1.QQ` are caught at compile time. */
const FB_PINS: Record<FbType, { inputs: string[]; outputs: string[] }> = {
  TON: { inputs: ['IN', 'PT'], outputs: ['Q', 'ET'] },
  TOF: { inputs: ['IN', 'PT'], outputs: ['Q', 'ET'] },
  TP: { inputs: ['IN', 'PT'], outputs: ['Q', 'ET'] },
  CTU: { inputs: ['CU', 'R', 'PV'], outputs: ['Q', 'CV'] },
  CTD: { inputs: ['CD', 'LD', 'PV'], outputs: ['Q', 'CV'] },
  R_TRIG: { inputs: ['CLK'], outputs: ['Q'] },
  F_TRIG: { inputs: ['CLK'], outputs: ['Q'] },
  PID: { inputs: ['EN', 'SP', 'PV', 'KP', 'TI', 'TD', 'OUT_MIN', 'OUT_MAX'], outputs: ['OUT', 'ERR', 'Q'] },
};

export { StSyntaxError };

/**
 * Compile ST source. `externals` are variables owned by the machine (its inputs and outputs),
 * which programs may use without declaring them.
 */
export function compileSt(src: string, externals: VarDecl[] = []): Program {
  return new Parser(tokenize(src), externals).program();
}

class Parser {
  private pos = 0;
  private readonly vars = new Map<string, VarDecl>();
  private readonly fbs = new Map<string, FbDecl>();

  constructor(private readonly toks: Token[], externals: VarDecl[]) {
    for (const v of externals) this.vars.set(v.name.toUpperCase(), v);
  }

  // ---- token helpers ----
  private get tok(): Token { return this.toks[this.pos]; }
  private fail(msg: string, t: Token = this.tok): never { throw new StSyntaxError(msg, t.line, t.col); }
  private isKw(kw: string, t: Token = this.tok): boolean { return t.kind === 'ident' && t.text.toUpperCase() === kw; }
  private isOp(op: string): boolean { return this.tok.kind === 'op' && this.tok.text === op; }
  private next(): Token { return this.toks[this.pos++]; }
  private expectKw(kw: string): void {
    if (!this.isKw(kw)) this.fail(`Expected ${kw} but found ${this.describe()}`);
    this.pos++;
  }
  private expectOp(op: string): void {
    if (!this.isOp(op)) this.fail(`Expected '${op}' but found ${this.describe()}`);
    this.pos++;
  }
  private describe(t: Token = this.tok): string { return t.kind === 'eof' ? 'end of program' : `'${t.text}'`; }
  private ident(what: string): Token {
    const t = this.tok;
    if (t.kind !== 'ident' || KEYWORDS.has(t.text.toUpperCase())) this.fail(`Expected ${what} but found ${this.describe()}`);
    this.pos++;
    return t;
  }

  // ---- program ----
  program(): Program {
    while (this.isKw('VAR')) this.varBlock();
    const body = this.statements(() => this.tok.kind === 'eof');
    return { vars: [...this.vars.values()], fbs: [...this.fbs.values()], body };
  }

  private varBlock(): void {
    this.expectKw('VAR');
    while (!this.isKw('END_VAR')) {
      if (this.tok.kind === 'eof') this.fail('Missing END_VAR');
      const names = [this.ident('a variable name')];
      while (this.isOp(',')) { this.pos++; names.push(this.ident('a variable name')); }
      this.expectOp(':');
      const typeTok = this.ident('a type');
      const typeName = typeTok.text.toUpperCase();
      let initial: Value | undefined;
      if (this.isOp(':=')) {
        this.pos++;
        initial = this.constant();
      }
      this.expectOp(';');
      for (const n of names) {
        const k = n.text.toUpperCase();
        if (this.vars.has(k) || this.fbs.has(k)) this.fail(`'${n.text}' is already declared`, n);
        if ((DATA_TYPES as readonly string[]).includes(typeName)) {
          this.vars.set(k, { name: n.text, type: typeName as DataType, scope: 'memory', initial });
        } else if ((FB_TYPES as readonly string[]).includes(typeName)) {
          if (initial !== undefined) this.fail('Function blocks cannot have an initial value', typeTok);
          this.fbs.set(k, { name: n.text, type: typeName as FbType });
        } else {
          this.fail(`Unknown type '${typeTok.text}'`, typeTok);
        }
      }
    }
    this.expectKw('END_VAR');
  }

  private constant(): Value {
    const neg = this.isOp('-');
    if (neg) this.pos++;
    const t = this.next();
    if (t.kind === 'number' || t.kind === 'time') return neg ? -(t.value as number) : (t.value as number);
    if (!neg && this.isKw('TRUE', t)) return true;
    if (!neg && this.isKw('FALSE', t)) return false;
    return this.fail(`Expected a constant but found ${this.describe(t)}`, t);
  }

  // ---- statements ----
  private statements(stop: () => boolean): Stmt[] {
    const out: Stmt[] = [];
    while (!stop()) {
      if (this.tok.kind === 'eof') this.fail('Unexpected end of program (missing END_IF?)');
      if (this.isOp(';')) { this.pos++; continue; }
      out.push(this.statement());
    }
    return out;
  }

  private statement(): Stmt {
    if (this.isKw('IF')) return this.ifStmt();
    if (this.isKw('VAR')) this.fail('VAR blocks must come before the first statement');
    const name = this.ident('a statement');
    const k = name.text.toUpperCase();
    if (this.isOp('(')) {
      const fb = this.fbs.get(k);
      if (!fb) this.fail(`'${name.text}' is not a function block instance`, name);
      this.pos++;
      const args: Record<string, Expr> = {};
      while (!this.isOp(')')) {
        const pin = this.ident('an input name');
        const pinName = pin.text.toUpperCase();
        if (!FB_PINS[fb.type].inputs.includes(pinName)) {
          this.fail(`${fb.type} has no input '${pin.text}' (inputs: ${FB_PINS[fb.type].inputs.join(', ')})`, pin);
        }
        this.expectOp(':=');
        args[pinName] = this.expr();
        if (!this.isOp(',')) break;
        this.pos++;
      }
      this.expectOp(')');
      this.expectOp(';');
      return { k: 'call', fb: fb.name, args };
    }
    const v = this.vars.get(k);
    if (!v) {
      if (this.fbs.has(k)) this.fail(`Function block outputs are read-only; call '${name.text}(...)' instead`, name);
      this.fail(`Unknown variable '${name.text}'`, name);
    }
    if (v.scope === 'input') this.fail(`'${v.name}' is an input and cannot be written`, name);
    this.expectOp(':=');
    const e = this.expr();
    this.expectOp(';');
    return { k: 'assign', target: v.name, e };
  }

  private ifStmt(): Stmt {
    const branches: { cond: Expr; body: Stmt[] }[] = [];
    this.expectKw('IF');
    const cond = this.expr();
    this.expectKw('THEN');
    const stop = () => this.isKw('ELSIF') || this.isKw('ELSE') || this.isKw('END_IF');
    branches.push({ cond, body: this.statements(stop) });
    let otherwise: Stmt[] = [];
    while (this.isKw('ELSIF')) {
      this.pos++;
      const c = this.expr();
      this.expectKw('THEN');
      branches.push({ cond: c, body: this.statements(stop) });
    }
    if (this.isKw('ELSE')) {
      this.pos++;
      otherwise = this.statements(() => this.isKw('END_IF'));
    }
    this.expectKw('END_IF');
    if (this.isOp(';')) this.pos++;
    return { k: 'if', branches, otherwise };
  }

  // ---- expressions, lowest precedence first ----
  private expr(): Expr { return this.binary(0); }

  private static readonly LEVELS: { ops: string[]; kw: boolean }[] = [
    { ops: ['OR'], kw: true },
    { ops: ['XOR'], kw: true },
    { ops: ['AND', '&'], kw: true },
    { ops: ['=', '<>'], kw: false },
    { ops: ['<', '<=', '>', '>='], kw: false },
    { ops: ['+', '-'], kw: false },
    { ops: ['*', '/', 'MOD'], kw: true },
  ];

  private matchOp(level: number): BinOp | null {
    const t = this.tok;
    for (const op of Parser.LEVELS[level].ops) {
      if (/^[A-Z]+$/.test(op) ? this.isKw(op) : t.kind === 'op' && t.text === op) {
        return (op === '&' ? 'AND' : op) as BinOp;
      }
    }
    return null;
  }

  private binary(level: number): Expr {
    if (level >= Parser.LEVELS.length) return this.unary();
    let a = this.binary(level + 1);
    for (let op = this.matchOp(level); op; op = this.matchOp(level)) {
      this.pos++;
      a = { k: 'bin', op, a, b: this.binary(level + 1) };
    }
    return a;
  }

  private unary(): Expr {
    if (this.isKw('NOT')) { this.pos++; return { k: 'not', e: this.unary() }; }
    if (this.isOp('-')) { this.pos++; return { k: 'neg', e: this.unary() }; }
    return this.primary();
  }

  private primary(): Expr {
    const t = this.tok;
    if (this.isOp('(')) {
      this.pos++;
      const e = this.expr();
      this.expectOp(')');
      return e;
    }
    if (t.kind === 'number' || t.kind === 'time') { this.pos++; return { k: 'lit', v: t.value as number }; }
    if (this.isKw('TRUE')) { this.pos++; return { k: 'lit', v: true }; }
    if (this.isKw('FALSE')) { this.pos++; return { k: 'lit', v: false }; }
    const name = this.ident('a value');
    const k = name.text.toUpperCase();
    if (this.isOp('.')) {
      const fb = this.fbs.get(k);
      if (!fb) this.fail(`'${name.text}' is not a function block instance`, name);
      this.pos++;
      const field = this.ident('an output name');
      const f = field.text.toUpperCase();
      const pins = FB_PINS[fb.type];
      if (![...pins.outputs, ...pins.inputs].includes(f)) this.fail(`${fb.type} has no pin '${field.text}'`, field);
      return { k: 'member', obj: fb.name, field: f };
    }
    const v = this.vars.get(k);
    if (!v) {
      if (this.fbs.has(k)) this.fail(`Use '${name.text}.Q' to read a function block's output`, name);
      this.fail(`Unknown variable '${name.text}'`, name);
    }
    return { k: 'var', name: v.name };
  }
}
