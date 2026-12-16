/**
 * IR → Verilog compiler.
 *
 * The generated `plc_core` module behaves exactly like PLCLab's software PLC
 * (src/plc/runtime.ts), scan for scan:
 *
 *   1. every SCAN_MS milliseconds the PLC clock advances and the inputs are latched
 *   2. a few clock cycles later the whole program runs, top to bottom, in ONE clock
 *      edge: Verilog blocking assignments (`=`) give the same "later rungs see the
 *      values written by earlier rungs" order as the interpreter
 *   3. the outputs are copied to the output pins
 *
 * Timers count real milliseconds from the board clock. Counters, edge detectors
 * and timers are translated line by line from src/plc/fb.ts, so the hardware and
 * the browser agree, which tests/fpga.sim.test.ts checks in a Verilog simulator.
 *
 * Numbers are 32-bit signed integers. REAL is not supported (FPGAs have no
 * floating point unit unless you build one).
 */
import type { DataType, Expr, FbType, Program, Stmt, VarDecl } from '../plc/ir';

export class VerilogCompileError extends Error {}

type Kind = 'bool' | 'int';

/** Pins of each function block and whether they hold a BOOL or a number. */
const FB_PINS: Record<FbType, Record<string, Kind>> = {
  TON: { IN: 'bool', PT: 'int', Q: 'bool', ET: 'int' },
  TOF: { IN: 'bool', PT: 'int', Q: 'bool', ET: 'int' },
  TP: { IN: 'bool', PT: 'int', Q: 'bool', ET: 'int' },
  CTU: { CU: 'bool', R: 'bool', PV: 'int', Q: 'bool', CV: 'int' },
  CTD: { CD: 'bool', LD: 'bool', PV: 'int', Q: 'bool', CV: 'int' },
  R_TRIG: { CLK: 'bool', Q: 'bool' },
  F_TRIG: { CLK: 'bool', Q: 'bool' },
};

/** Hidden state each block keeps between scans (the `let` variables in fb.ts). */
const FB_STATE: Record<FbType, Record<string, Kind>> = {
  TON: { run: 'bool', start: 'int' },
  TOF: { run: 'bool', start: 'int' },
  TP: { run: 'bool', start: 'int', prev: 'bool' },
  CTU: { prev: 'bool' },
  CTD: { prev: 'bool' },
  R_TRIG: { prev: 'bool' },
  F_TRIG: { prev: 'bool' },
};

export interface CorePort {
  /** PLC variable name, as declared. */
  name: string;
  /** Verilog port name on plc_core, e.g. in_Start. */
  port: string;
  dir: 'input' | 'output';
}

export interface VerilogResult {
  /** Source of `module plc_core`. */
  code: string;
  /** BOOL inputs and outputs, which become plc_core ports. */
  ports: CorePort[];
  /** Things the user should know, e.g. INT inputs that cannot be wired to a pin. */
  warnings: string[];
}

export interface VerilogOptions {
  /** Default board clock in Hz (a parameter, can be overridden). */
  clockHz?: number;
  /** Scan time in ms. PLCLab's built-in PLC uses 10 ms. */
  scanMs?: number;
}

const key = (n: string) => n.toUpperCase();
const kindOf = (t: DataType): Kind => (t === 'BOOL' ? 'bool' : 'int');

export function compileToVerilog(program: Program, opts: VerilogOptions = {}): VerilogResult {
  const clockHz = opts.clockHz ?? 27_000_000;
  const scanMs = opts.scanMs ?? 10;
  const warnings: string[] = [];

  const vars = new Map<string, VarDecl>();
  for (const v of program.vars) {
    if (v.type === 'REAL') {
      throw new VerilogCompileError(`'${v.name}' is a REAL. FPGA export supports BOOL, INT and TIME only.`);
    }
    vars.set(key(v.name), v);
  }
  const fbs = new Map<string, FbType>();
  for (const f of program.fbs) {
    if (vars.has(key(f.name))) throw new VerilogCompileError(`'${f.name}' is both a variable and a function block`);
    fbs.set(key(f.name), f.type);
  }

  const vname = (name: string): string => {
    const v = vars.get(key(name));
    if (!v) throw new VerilogCompileError(`Unknown variable '${name}'`);
    return `v_${v.name}`;
  };
  const fbDecl = (name: string): { name: string; type: FbType } => {
    const f = program.fbs.find((x) => key(x.name) === key(name));
    if (!f) throw new VerilogCompileError(`Unknown function block instance '${name}'`);
    return f;
  };
  const pin = (fb: string, p: string): { v: string; kind: Kind } => {
    const f = fbDecl(fb);
    const kind = FB_PINS[f.type][key(p)];
    if (!kind) throw new VerilogCompileError(`${f.type} '${f.name}' has no pin '${p}'`);
    return { v: `fb_${f.name}_${key(p)}`, kind };
  };

  // ---------- Expressions ----------
  /** Verilog text and its kind. Bool values are 1 bit, numbers 32-bit signed. */
  interface V { s: string; k: Kind }
  const asBool = (x: V): string => (x.k === 'bool' ? x.s : `(${x.s} != 32'sd0)`);
  const asInt = (x: V): string => (x.k === 'int' ? x.s : `$signed({31'd0, ${x.s}})`);

  /** Division checks that must run before the statement using the expression. */
  let divChecks: string[] = [];

  const expr = (e: Expr): V => {
    switch (e.k) {
      case 'lit':
        if (typeof e.v === 'boolean') return { s: e.v ? "1'b1" : "1'b0", k: 'bool' };
        if (!Number.isInteger(e.v)) throw new VerilogCompileError(`${e.v} is not a whole number. FPGA export supports integers only.`);
        if (e.v > 2147483647 || e.v < -2147483648) throw new VerilogCompileError(`${e.v} does not fit in 32 bits`);
        return { s: e.v < 0 ? `(-32'sd${-e.v})` : `32'sd${e.v}`, k: 'int' };
      case 'var': {
        const v = vars.get(key(e.name));
        if (!v) throw new VerilogCompileError(`Unknown variable '${e.name}'`);
        return { s: vname(e.name), k: kindOf(v.type) };
      }
      case 'member': {
        const p = pin(e.obj, e.field);
        return { s: p.v, k: p.kind };
      }
      case 'not': {
        const x = expr(e.e);
        return x.k === 'bool' ? { s: `!${x.s}`, k: 'bool' } : { s: `(~${x.s})`, k: 'int' };
      }
      case 'neg':
        return { s: `(-${asInt(expr(e.e))})`, k: 'int' };
      case 'bin': {
        const a = expr(e.a);
        const b = expr(e.b);
        switch (e.op) {
          case 'AND': case 'OR': case 'XOR': {
            if (a.k === 'bool') {
              const op = e.op === 'AND' ? '&&' : e.op === 'OR' ? '||' : '!=';
              return { s: `(${a.s} ${op} ${asBool(b)})`, k: 'bool' };
            }
            const op = e.op === 'AND' ? '&' : e.op === 'OR' ? '|' : '^';
            return { s: `(${a.s} ${op} ${asInt(b)})`, k: 'int' };
          }
          case '=': case '<>': case '<': case '<=': case '>': case '>=': {
            const op = e.op === '=' ? '==' : e.op === '<>' ? '!=' : e.op;
            return { s: `(${asInt(a)} ${op} ${asInt(b)})`, k: 'bool' };
          }
          case '+': case '-': case '*':
            return { s: `(${asInt(a)} ${e.op} ${asInt(b)})`, k: 'int' };
          case '/': case 'MOD': {
            divChecks.push(`if (${asInt(b)} == 32'sd0) div_zero = 1'b1;`);
            return { s: `(${asInt(a)} ${e.op === '/' ? '/' : '%'} ${asInt(b)})`, k: 'int' };
          }
        }
      }
    }
  };

  /** Compile an expression and return the division checks it needs first. */
  const withChecks = (e: Expr): { checks: string[]; v: V } => {
    const saved = divChecks;
    divChecks = [];
    const v = expr(e);
    const checks = divChecks;
    divChecks = saved;
    return { checks, v };
  };

  const convert = (x: V, to: Kind): string => (to === 'bool' ? asBool(x) : asInt(x));

  // ---------- Function blocks (translated from src/plc/fb.ts) ----------
  const fbBody = (name: string, type: FbType): string[] => {
    const p = (x: string) => `fb_${name}_${x}`;
    const minEt = [
      `tmp = now_ms - ${p('start')};`,
      `${p('ET')} = (tmp < ${p('PT')}) ? tmp : ${p('PT')};`,
    ];
    switch (type) {
      case 'TON':
        return [
          `if (!${p('IN')}) begin`,
          `  ${p('run')} = 1'b0; ${p('Q')} = 1'b0; ${p('ET')} = 32'sd0;`,
          `end else begin`,
          `  if (!${p('run')}) begin ${p('run')} = 1'b1; ${p('start')} = now_ms; end`,
          ...minEt.map((l) => `  ${l}`),
          `  ${p('Q')} = (${p('ET')} >= ${p('PT')});`,
          `end`,
        ];
      case 'TOF':
        return [
          `if (${p('IN')}) begin`,
          `  ${p('run')} = 1'b0; ${p('Q')} = 1'b1; ${p('ET')} = 32'sd0;`,
          `end else if (${p('Q')}) begin`,
          `  if (!${p('run')}) begin ${p('run')} = 1'b1; ${p('start')} = now_ms; end`,
          ...minEt.map((l) => `  ${l}`),
          `  if (${p('ET')} >= ${p('PT')}) begin ${p('Q')} = 1'b0; ${p('run')} = 1'b0; end`,
          `end`,
        ];
      case 'TP':
        return [
          `rising = ${p('IN')} && !${p('prev')};`,
          `${p('prev')} = ${p('IN')};`,
          `if (!${p('run')} && rising) begin ${p('run')} = 1'b1; ${p('start')} = now_ms; end`,
          `if (${p('run')}) begin`,
          ...minEt.map((l) => `  ${l}`),
          `  ${p('Q')} = (${p('ET')} < ${p('PT')});`,
          `  if (!${p('Q')} && !${p('IN')}) begin ${p('run')} = 1'b0; ${p('ET')} = 32'sd0; end`,
          `  if (!${p('Q')} && ${p('IN')}) ${p('ET')} = ${p('PT')};`,
          `end else begin`,
          `  ${p('Q')} = 1'b0; ${p('ET')} = 32'sd0;`,
          `end`,
        ];
      case 'CTU':
        return [
          `if (${p('R')}) ${p('CV')} = 32'sd0;`,
          `else if (${p('CU')} && !${p('prev')}) ${p('CV')} = ${p('CV')} + 32'sd1;`,
          `${p('prev')} = ${p('CU')};`,
          `${p('Q')} = (${p('CV')} >= ${p('PV')});`,
        ];
      case 'CTD':
        return [
          `if (${p('LD')}) ${p('CV')} = ${p('PV')};`,
          `else if (${p('CD')} && !${p('prev')}) ${p('CV')} = ${p('CV')} - 32'sd1;`,
          `${p('prev')} = ${p('CD')};`,
          `${p('Q')} = (${p('CV')} <= 32'sd0);`,
        ];
      case 'R_TRIG':
        return [`${p('Q')} = ${p('CLK')} && !${p('prev')};`, `${p('prev')} = ${p('CLK')};`];
      case 'F_TRIG':
        return [`${p('Q')} = !${p('CLK')} && ${p('prev')};`, `${p('prev')} = ${p('CLK')};`];
    }
  };

  // ---------- Statements ----------
  const indent = (lines: string[], n = 1) => lines.map((l) => '  '.repeat(n) + l);

  const stmts = (body: Stmt[]): string[] => body.flatMap(stmt);
  const stmt = (s: Stmt): string[] => {
    switch (s.k) {
      case 'assign': {
        const v = vars.get(key(s.target));
        if (!v) throw new VerilogCompileError(`Unknown variable '${s.target}'`);
        const { checks, v: x } = withChecks(s.e);
        return [...checks, `${vname(s.target)} = ${convert(x, kindOf(v.type))};`];
      }
      case 'if': {
        // if / elsif chains become nested else blocks, so each condition (and its
        // division check) is only evaluated when the earlier ones were FALSE.
        const chain = (i: number): string[] => {
          if (i >= s.branches.length) return stmts(s.otherwise);
          const br = s.branches[i];
          const { checks, v } = withChecks(br.cond);
          const rest = chain(i + 1);
          return [
            ...checks,
            `if (${asBool(v)}) begin`,
            ...indent(stmts(br.body)),
            ...(rest.length ? ['end else begin', ...indent(rest), 'end'] : ['end']),
          ];
        };
        return chain(0);
      }
      case 'call': {
        const f = fbDecl(s.fb);
        const out: string[] = [];
        for (const [pinName, e] of Object.entries(s.args)) {
          const p = pin(f.name, pinName);
          const { checks, v } = withChecks(e);
          out.push(...checks, `${p.v} = ${convert(v, p.kind)};`);
        }
        out.push(`// ${f.type} ${f.name}`, ...fbBody(f.name, f.type));
        return out;
      }
    }
  };

  const body = stmts(program.body);

  // ---------- Ports ----------
  const ports: CorePort[] = [];
  for (const v of program.vars) {
    if (v.scope === 'memory') continue;
    if (v.type !== 'BOOL') {
      warnings.push(`${v.name} (${v.type} ${v.scope}) cannot be wired to a single pin, so it stays inside the FPGA${v.scope === 'input' ? ' and reads 0' : ''}.`);
      continue;
    }
    ports.push({ name: v.name, port: `${v.scope === 'input' ? 'in' : 'out'}_${v.name}`, dir: v.scope });
  }
  const inputs = program.vars.filter((v) => v.scope === 'input');
  const outputs = program.vars.filter((v) => v.scope === 'output');

  // ---------- Declarations ----------
  const decl = (k: Kind, name: string) => (k === 'bool' ? `reg ${name};` : `reg signed [31:0] ${name};`);
  const decls: string[] = [];
  const resets: string[] = [];
  const resetVal = (k: Kind, v: VarDecl['initial']) => {
    if (k === 'bool') return Boolean(v) ? "1'b1" : "1'b0";
    const n = Math.trunc(Number(v ?? 0));
    return n < 0 ? `-32'sd${-n}` : `32'sd${n}`;
  };
  for (const v of program.vars) {
    const k = kindOf(v.type);
    decls.push(`${decl(k, `v_${v.name}`)}${v.name.startsWith('__pf_') ? '' : `  // ${v.type} ${v.scope}`}`);
    resets.push(`v_${v.name} = ${resetVal(k, v.initial)};`);
  }
  for (const f of program.fbs) {
    for (const [p, k] of Object.entries({ ...FB_PINS[f.type], ...FB_STATE[f.type] })) {
      const n = `fb_${f.name}_${p}`; // pins are upper case, hidden state (run, start, prev) lower case
      decls.push(decl(k, n));
      resets.push(`${n} = ${k === 'bool' ? "1'b0" : "32'sd0"};`);
    }
  }
  const portList = [
    'input  wire clk,',
    'input  wire rst,          // synchronous, active high: back to the initial state',
    ...ports.map((p) => `${p.dir === 'input' ? 'input  wire' : 'output reg '} ${p.port},`),
    'output reg  fault,        // division by zero: outputs off until reset',
    'output reg  scan_done     // one clock pulse after every scan',
  ];

  const code = [
    '// Generated by PLCLab (https://github.com/f-ouimet/plclab). Do not edit by hand:',
    '// change the ladder or Structured Text program and export again.',
    '`default_nettype none',
    '',
    'module plc_core #(',
    `  parameter integer CLK_HZ  = ${clockHz},  // board clock`,
    `  parameter integer SCAN_MS = ${scanMs},  // scan time, like the PLCLab simulator`,
    '  parameter integer SETTLE  = 8   // clock cycles between latching inputs and running the program',
    ') (',
    ...indent(portList),
    ');',
    '  localparam integer CYCLES_PER_SCAN = (CLK_HZ / 1000) * SCAN_MS;',
    '',
    '  // PLC memory: inputs, outputs, internal tags and function block pins',
    ...indent(decls),
    '',
    '  reg [31:0] phase;            // counts clock cycles within one scan',
    '  reg signed [31:0] now_ms;    // PLC clock, like PlcRuntime.timeMs',
    '  reg signed [31:0] tmp;       // scratch for timers',
    '  reg rising;                  // scratch for TP',
    '  reg div_zero;',
    '',
    '  always @(posedge clk) begin',
    '    scan_done <= 1\'b0;',
    '    if (rst) begin',
    ...indent(resets, 3),
    '      phase = 32\'d0;',
    '      now_ms = 32\'sd0;',
    '      fault <= 1\'b0;',
    ...outputs.filter((v) => v.type === 'BOOL').map((v) => `      out_${v.name} <= 1'b0;`),
    '    end else if (!fault) begin',
    '      if (phase == 32\'d0) begin',
    '        // 1. advance the clock and latch the input image',
    '        now_ms = now_ms + SCAN_MS;',
    ...inputs.map((v) => (v.type === 'BOOL' ? `        v_${v.name} = in_${v.name};` : `        v_${v.name} = ${resetVal(kindOf(v.type), 0)};`)),
    '      end',
    '      if (phase == SETTLE) begin',
    '        // 2. run the program once, top to bottom',
    '        div_zero = 1\'b0;',
    ...indent(body, 4),
    '        // 3. copy the output image to the pins, or fault',
    '        if (div_zero) begin',
    '          fault <= 1\'b1;',
    ...outputs.filter((v) => v.type === 'BOOL').map((v) => `          out_${v.name} <= 1'b0;`),
    '        end else begin',
    ...outputs.filter((v) => v.type === 'BOOL').map((v) => `          out_${v.name} <= v_${v.name};`),
    '          scan_done <= 1\'b1;',
    '        end',
    '      end',
    '      phase = (phase == CYCLES_PER_SCAN - 1) ? 32\'d0 : phase + 32\'d1;',
    '    end',
    '  end',
    'endmodule',
    '',
    '`default_nettype wire',
    '',
  ].join('\n');

  return { code, ports, warnings };
}
