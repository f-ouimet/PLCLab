/**
 * Shared intermediate representation (IR).
 *
 * Both ladder diagrams and Structured Text compile into this small,
 * statement-based tree. The interpreter only ever sees IR, so a new
 * language only needs a compiler to IR, not a new engine.
 */

export type DataType = 'BOOL' | 'INT' | 'REAL' | 'TIME';
export type FbType = 'TON' | 'TOF' | 'TP' | 'CTU' | 'CTD' | 'R_TRIG' | 'F_TRIG' | 'PID';
export const FB_TYPES: readonly FbType[] = ['TON', 'TOF', 'TP', 'CTU', 'CTD', 'R_TRIG', 'F_TRIG', 'PID'];

export type Value = boolean | number;

/** Where a variable lives: physical input, physical output, or internal memory. */
export type VarScope = 'input' | 'output' | 'memory';

export interface VarDecl {
  name: string;
  type: DataType;
  scope: VarScope;
  initial?: Value;
}

export interface FbDecl {
  name: string;
  type: FbType;
}

export type BinOp =
  | 'AND' | 'OR' | 'XOR'
  | '=' | '<>' | '<' | '<=' | '>' | '>='
  | '+' | '-' | '*' | '/' | 'MOD';

export type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'var'; name: string }
  | { k: 'member'; obj: string; field: string }
  | { k: 'not'; e: Expr }
  | { k: 'neg'; e: Expr }
  | { k: 'bin'; op: BinOp; a: Expr; b: Expr };

export type Stmt =
  | { k: 'assign'; target: string; e: Expr }
  | { k: 'if'; branches: { cond: Expr; body: Stmt[] }[]; otherwise: Stmt[] }
  | { k: 'call'; fb: string; args: Record<string, Expr> };

export interface Program {
  vars: VarDecl[];
  fbs: FbDecl[];
  body: Stmt[];
}

/** Small helpers so compilers stay readable. */
export const lit = (v: Value): Expr => ({ k: 'lit', v });
export const ref = (name: string): Expr => ({ k: 'var', name });
export const not = (e: Expr): Expr => ({ k: 'not', e });
export const and = (a: Expr, b: Expr): Expr => ({ k: 'bin', op: 'AND', a, b });
export const or = (a: Expr, b: Expr): Expr => ({ k: 'bin', op: 'OR', a, b });
