/**
 * Ladder → IR compiler.
 *
 * Each element's power output is stored in a hidden BOOL named by `powerTag(id)`,
 * so the editor can light up energised elements while the program runs.
 */
import { and, lit, not, or, ref, type Expr, type FbDecl, type Program, type Stmt, type VarDecl } from '../ir';
import { BOX_POWER_PIN, type LadderProgram, type Network, type Operand } from './model';

export class LadderCompileError extends Error {
  constructor(message: string, readonly elementId?: string) {
    super(message);
  }
}

export const powerTag = (id: string) => `__pf_${id}`;
const edgeInstance = (id: string) => `__edge_${id}`;

export function compileLadder(prog: LadderProgram, externals: VarDecl[] = [], declared: VarDecl[] = []): Program {
  const vars = new Map<string, VarDecl>();
  for (const v of [...externals, ...declared]) vars.set(v.name.toUpperCase(), v);
  const fbs = new Map<string, FbDecl>();
  const body: Stmt[] = [];
  const seenIds = new Set<string>();

  const probe = (id: string, e: Expr): Expr => {
    if (seenIds.has(id)) throw new LadderCompileError(`Duplicate element id '${id}'`, id);
    seenIds.add(id);
    const name = powerTag(id);
    vars.set(name.toUpperCase(), { name, type: 'BOOL', scope: 'memory' });
    body.push({ k: 'assign', target: name, e });
    return ref(name);
  };

  const tagRef = (tag: string, id: string): Expr => {
    const v = vars.get(tag.toUpperCase());
    if (!v) throw new LadderCompileError(`Unknown tag '${tag}'`, id);
    return ref(v.name);
  };

  const operand = (o: Operand, id: string): Expr => ('tag' in o ? tagRef(o.tag, id) : lit(o.value));

  const declareFb = (decl: FbDecl, id: string) => {
    const k = decl.name.toUpperCase();
    const existing = fbs.get(k);
    if (existing && existing.type !== decl.type) {
      throw new LadderCompileError(`'${decl.name}' is used as both ${existing.type} and ${decl.type}`, id);
    }
    if (vars.has(k)) throw new LadderCompileError(`'${decl.name}' is already a tag name`, id);
    fbs.set(k, decl);
  };

  const network = (net: Network, powerIn: Expr): Expr => {
    let power = powerIn;
    for (const el of net) {
      switch (el.kind) {
        case 'contact': {
          const t = tagRef(el.tag, el.id);
          let cond: Expr;
          if (el.contact === 'NO') cond = t;
          else if (el.contact === 'NC') cond = not(t);
          else {
            const inst = edgeInstance(el.id);
            declareFb({ name: inst, type: el.contact === 'P' ? 'R_TRIG' : 'F_TRIG' }, el.id);
            body.push({ k: 'call', fb: inst, args: { CLK: t } });
            cond = { k: 'member', obj: inst, field: 'Q' };
          }
          power = probe(el.id, and(power, cond));
          break;
        }
        case 'box': {
          if (!el.instance) throw new LadderCompileError('Box has no instance name', el.id);
          declareFb({ name: el.instance, type: el.fb }, el.id);
          const args: Record<string, Expr> = { [BOX_POWER_PIN[el.fb]]: power };
          for (const [pin, o] of Object.entries(el.params)) args[pin.toUpperCase()] = operand(o, el.id);
          body.push({ k: 'call', fb: el.instance, args });
          for (const [pin, tag] of Object.entries(el.outputs ?? {})) {
            if (!tag) continue;
            const v = vars.get(tag.toUpperCase());
            if (!v) throw new LadderCompileError(`Unknown tag '${tag}'`, el.id);
            if (v.scope === 'input') throw new LadderCompileError(`'${v.name}' is an input and cannot be written`, el.id);
            body.push({ k: 'assign', target: v.name, e: { k: 'member', obj: el.instance, field: pin.toUpperCase() } });
          }
          power = probe(el.id, { k: 'member', obj: el.instance, field: 'Q' });
          break;
        }
        case 'parallel': {
          if (el.branches.length === 0) throw new LadderCompileError('Empty parallel branch', el.id);
          const outs = el.branches.map((b) => network(b, power));
          power = probe(el.id, outs.reduce((a, b) => or(a, b)));
          break;
        }
      }
    }
    return power;
  };

  for (const rung of prog.rungs) {
    const power = network(rung.network, lit(true));
    for (const c of rung.coils) {
      const v = vars.get(c.tag.toUpperCase());
      if (!v) throw new LadderCompileError(`Unknown tag '${c.tag}'`, c.id);
      if (v.scope === 'input') throw new LadderCompileError(`'${v.name}' is an input and cannot drive a coil`, c.id);
      const p = probe(c.id, power);
      switch (c.coil) {
        case 'OUT': body.push({ k: 'assign', target: v.name, e: p }); break;
        case 'NEG': body.push({ k: 'assign', target: v.name, e: not(p) }); break;
        case 'SET': body.push({ k: 'if', branches: [{ cond: p, body: [{ k: 'assign', target: v.name, e: lit(true) }] }], otherwise: [] }); break;
        case 'RESET': body.push({ k: 'if', branches: [{ cond: p, body: [{ k: 'assign', target: v.name, e: lit(false) }] }], otherwise: [] }); break;
      }
    }
  }

  return { vars: [...vars.values()], fbs: [...fbs.values()], body };
}
