/**
 * Turns a compiled PLC program plus a pin assignment into a complete FPGA
 * project: plc_core.v, top.v, the board's constraint file, a Makefile and a README.
 */
import type { Program } from '../plc/ir';
import { allPins, type Board, type BoardPin } from './boards';
import { compileToVerilog, type CorePort, type VerilogResult } from './verilog';

/** Board-level signals that are not PLC variables. */
export const SPECIALS = [
  { id: '@RUN', label: 'RUN light', dir: 'output' as const, help: 'Blinks once a second while the PLC is running' },
  { id: '@FAULT', label: 'FAULT light', dir: 'output' as const, help: 'On after a division by zero' },
  { id: '@RESET', label: 'RESET button', dir: 'input' as const, help: 'Restarts the PLC from its initial state' },
];

export interface PinAssignment {
  loc: string;
  /** Pin is active low: LED on / button pressed when the pin reads 0. */
  invert: boolean;
  /** Inputs only: turn on the FPGA's internal pull-up. */
  pullUp: boolean;
}

/** signal name (PLC variable or one of SPECIALS) → pin */
export type Assignment = Record<string, PinAssignment>;

export interface Signal {
  id: string;
  label: string;
  dir: 'input' | 'output';
  /** Verilog port name on `top`. */
  port: string;
  help?: string;
}

export interface FpgaProject {
  files: { name: string; text: string }[];
  core: VerilogResult;
  warnings: string[];
}

/** The signals a program offers for pin assignment. */
export function signalsOf(core: VerilogResult): Signal[] {
  return [
    ...core.ports.map((p: CorePort): Signal => ({ id: p.name, label: p.name, dir: p.dir, port: p.port })),
    ...SPECIALS.map((s): Signal => ({ id: s.id, label: s.label, dir: s.dir, port: s.id.slice(1).toLowerCase() === 'reset' ? 'reset_btn' : `${s.id.slice(1).toLowerCase()}_led`, help: s.help })),
  ];
}

/** Can this pin carry a signal in that direction? */
export function pinAccepts(pin: BoardPin, dir: 'input' | 'output'): boolean {
  if (pin.reserved) return false;
  if (pin.kind === 'gpio') return true;
  return dir === 'input' ? pin.kind === 'button' : pin.kind === 'led';
}

export function defaultPinAssignment(pin: BoardPin, dir: 'input' | 'output'): PinAssignment {
  return { loc: pin.loc, invert: pin.activeLow ?? false, pullUp: dir === 'input' && (pin.kind === 'button' || pin.kind === 'gpio') };
}

/** Assign inputs to buttons and outputs to LEDs, in order, as a starting point. */
export function autoAssign(board: Board, signals: Signal[]): Assignment {
  const out: Assignment = {};
  const used = new Set<string>();
  const take = (s: Signal, kind: BoardPin['kind']) => {
    const pin = board.pins.find((p) => p.kind === kind && !used.has(p.loc));
    if (!pin) return;
    used.add(pin.loc);
    out[s.id] = defaultPinAssignment(pin, s.dir);
  };
  for (const s of signals.filter((x) => !x.id.startsWith('@'))) take(s, s.dir === 'input' ? 'button' : 'led');
  return out;
}

/** Problems that would stop the build: unknown pins, pins used twice, wrong direction. */
export function checkAssignment(board: Board, signals: Signal[], a: Assignment): string[] {
  const pins = new Map(allPins(board).map((p) => [p.loc, p]));
  const reserved = new Map(board.pins.filter((p) => p.reserved).map((p) => [p.loc, p.reserved!]));
  const errors: string[] = [];
  const seen = new Map<string, string>();
  for (const s of signals) {
    const pa = a[s.id];
    if (!pa) continue;
    const pin = pins.get(pa.loc);
    if (!pin && reserved.has(pa.loc)) { errors.push(`${s.label}: pin ${pa.loc} is already used on the board (${reserved.get(pa.loc)})`); continue; }
    if (!pin) { errors.push(`${s.label}: pin ${pa.loc} does not exist on the ${board.name}`); continue; }
    if (!pinAccepts(pin, s.dir)) errors.push(`${s.label} is an ${s.dir} but ${pin.label} is ${pin.kind === 'led' ? 'an LED' : 'a button'}`);
    const other = seen.get(pa.loc);
    if (other) errors.push(`${s.label} and ${other} are both on pin ${pa.loc}`);
    seen.set(pa.loc, s.label);
  }
  return errors;
}

export function buildProject(program: Program, board: Board, assignment: Assignment, opts: { programName?: string; scanMs?: number } = {}): FpgaProject {
  const core = compileToVerilog(program, { clockHz: board.clock.hz, scanMs: opts.scanMs ?? 10 });
  const signals = signalsOf(core);
  const errors = checkAssignment(board, signals, assignment);
  if (errors.length) throw new Error(errors.join('\n'));
  const pins = new Map(allPins(board).map((p) => [p.loc, p]));
  const used = signals.filter((s) => assignment[s.id]);
  const warnings = [...core.warnings];
  const unusedIn = signals.filter((s) => s.dir === 'input' && !s.id.startsWith('@') && !assignment[s.id]);
  const unusedOut = signals.filter((s) => s.dir === 'output' && !s.id.startsWith('@') && !assignment[s.id]);
  if (unusedIn.length) warnings.push(`Not wired, read as FALSE: ${unusedIn.map((s) => s.label).join(', ')}`);
  if (unusedOut.length) warnings.push(`Not wired, computed but not visible: ${unusedOut.map((s) => s.label).join(', ')}`);

  const top = buildTop(core, signals, assignment, board);
  const constraints = board.id === 'tangnano9k' ? buildCst(board, used, assignment, pins) : buildPcf(board, used, assignment);
  const pinTable = used
    .map((s) => {
      const pa = assignment[s.id];
      const p = pins.get(pa.loc)!;
      return `| ${s.label} | ${s.dir} | ${p.header ? `ball ${pa.loc}, ${p.header}` : p.kind === 'gpio' ? `pin ${pa.loc}` : `${p.label} (pin ${pa.loc})`} | ${pa.invert ? 'active low' : 'active high'}${s.dir === 'input' && pa.pullUp ? ', pull-up' : ''} |`;
    })
    .join('\n');

  return {
    core,
    warnings,
    files: [
      { name: 'plc_core.v', text: core.code },
      { name: 'top.v', text: top },
      { name: board.constraintFile, text: constraints },
      { name: 'Makefile', text: makefile(board) },
      { name: 'README.md', text: readme(board, opts.programName ?? 'PLC program', pinTable, warnings) },
    ],
  };
}

function buildTop(core: VerilogResult, signals: Signal[], a: Assignment, board: Board): string {
  const wired = signals.filter((s) => a[s.id]);
  const ports = ['input  wire clk,', ...wired.map((s) => `${s.dir === 'input' ? 'input  wire' : 'output wire'} ${s.port},`)];
  ports[ports.length - 1] = ports[ports.length - 1].replace(/,$/, '');
  const syncs = wired.filter((s) => s.dir === 'input').flatMap((s) => [
    `  // ${s.label}: two flip-flops stop a changing pin from upsetting the logic${a[s.id].invert ? ', inverted (active low)' : ''}`,
    `  reg [1:0] sync_${s.port} = 2'b00;`,
    `  always @(posedge clk) sync_${s.port} <= {sync_${s.port}[0], ${a[s.id].invert ? '~' : ''}${s.port}};`,
  ]);
  const coreIn = core.ports.filter((p) => p.dir === 'input').map((p) => `    .${p.port}(${a[p.name] ? `sync_${p.port}[1]` : "1'b0"}),`);
  const coreOut = core.ports.filter((p) => p.dir === 'output').map((p) => `    .${p.port}(core_${p.port}),`);
  const outAssigns = wired.filter((s) => s.dir === 'output').map((s) => {
    const src = s.id === '@RUN' ? 'run_blink' : s.id === '@FAULT' ? 'fault' : `core_${s.port}`;
    return `  assign ${s.port} = ${a[s.id].invert ? '~' : ''}${src};`;
  });
  const resetBtn = a['@RESET'] ? ' || sync_reset_btn[1]' : '';
  const hz = board.clock.hz;
  return [
    '// Generated by PLCLab. Board wrapper for the ' + board.name + '.',
    '`default_nettype none',
    '',
    'module top (',
    ...ports.map((p) => `  ${p}`),
    ');',
    '  // Power-on reset: hold the PLC in reset for the first 255 clock cycles.',
    "  reg [7:0] por = 8'd0;",
    "  always @(posedge clk) if (por != 8'hFF) por <= por + 8'd1;",
    '',
    ...syncs,
    `  wire rst = (por != 8'hFF)${resetBtn};`,
    '',
    ...core.ports.filter((p) => p.dir === 'output').map((p) => `  wire core_${p.port};`),
    '  wire fault, scan_done;',
    `  plc_core #(.CLK_HZ(${hz})) core (`,
    '    .clk(clk), .rst(rst),',
    ...coreIn,
    ...coreOut,
    '    .fault(fault), .scan_done(scan_done));',
    '',
    '  // RUN light: toggles every 500 ms while the PLC is running.',
    '  reg [31:0] blink_cnt = 0;',
    '  reg run_blink = 0;',
    '  always @(posedge clk) begin',
    `    if (rst || fault) begin blink_cnt <= 0; run_blink <= 1'b0; end`,
    `    else if (blink_cnt == ${hz / 2 - 1}) begin blink_cnt <= 0; run_blink <= ~run_blink; end`,
    '    else blink_cnt <= blink_cnt + 1;',
    '  end',
    '',
    ...outAssigns,
    'endmodule',
    '',
    '`default_nettype wire',
    '',
  ].join('\n');
}

function buildCst(board: Board, used: Signal[], a: Assignment, pins: Map<string, BoardPin>): string {
  const lines = [
    `// ${board.name} (${board.fpga}) constraints, generated by PLCLab`,
    `IO_LOC  "clk" ${board.clock.loc};`,
    `IO_PORT "clk" IO_TYPE=${board.clock.ioType} PULL_MODE=UP;`,
  ];
  for (const s of used) {
    const pa = a[s.id];
    const pin = pins.get(pa.loc)!;
    const pull = s.dir === 'input' ? (pa.pullUp ? 'UP' : 'NONE') : 'NONE';
    lines.push(`IO_LOC  "${s.port}" ${pa.loc};`, `IO_PORT "${s.port}" IO_TYPE=${pin.ioType ?? 'LVCMOS33'} PULL_MODE=${pull};`);
  }
  return lines.join('\n') + '\n';
}

function buildPcf(board: Board, used: Signal[], a: Assignment): string {
  const lines = [`# ${board.name} (${board.fpga}) pins, generated by PLCLab`, `set_io clk ${board.clock.loc}`];
  for (const s of used) {
    const pa = a[s.id];
    lines.push(`set_io${s.dir === 'input' && pa.pullUp ? ' -pullup yes' : ''} ${s.port} ${pa.loc}`);
  }
  return lines.join('\n') + '\n';
}

function makefile(board: Board): string {
  if (board.id === 'tangnano9k') {
    return `# Build and flash for the ${board.name} with the open-source toolchain
# (Yosys, nextpnr-himbaechel, Apicula, openFPGALoader). See README.md.
DEVICE = GW1NR-LV9QN88PC6/I5
FAMILY = GW1N-9C

all: plc.fs

plc.json: top.v plc_core.v
\tyosys -q -p "read_verilog top.v plc_core.v; synth_gowin -top top -json plc.json"

pnr.json: plc.json ${board.constraintFile}
\tnextpnr-himbaechel --json plc.json --write pnr.json --device $(DEVICE) \\
\t  --vopt family=$(FAMILY) --vopt cst=${board.constraintFile}

plc.fs: pnr.json
\tgowin_pack -d $(FAMILY) -o plc.fs pnr.json

# Load into the FPGA (lost at power off)
load: plc.fs
\topenFPGALoader -b tangnano9k plc.fs

# Write to the board's flash (kept after power off)
flash: plc.fs
\topenFPGALoader -b tangnano9k -f plc.fs

clean:
\trm -f plc.json pnr.json plc.fs

.PHONY: all load flash clean
`;
  }
  return `# Build and flash for the ${board.name} with the open-source toolchain
# (Yosys, nextpnr-ice40, IceStorm). See README.md.

all: plc.bin

plc.json: top.v plc_core.v
\tyosys -q -p "read_verilog top.v plc_core.v; synth_ice40 -top top -json plc.json"

# The program only runs once per scan, so its logic has many clock cycles to
# settle (see SETTLE in plc_core.v). Timing reports for it are pessimistic.
plc.asc: plc.json ${board.constraintFile}
\tnextpnr-ice40 --hx8k --package ct256 --json plc.json --pcf ${board.constraintFile} --asc plc.asc --timing-allow-fail

plc.bin: plc.asc
\ticepack plc.asc plc.bin

# Write to the board's SPI flash (the default jumper setting)
flash: plc.bin
\ticeprog plc.bin

clean:
\trm -f plc.json plc.asc plc.bin

.PHONY: all flash clean
`;
}

function readme(board: Board, programName: string, pinTable: string, warnings: string[]): string {
  const install = board.id === 'tangnano9k'
    ? 'Yosys, nextpnr-himbaechel (with Gowin support), Apicula (`pip install apycula`) and openFPGALoader'
    : 'Yosys, nextpnr-ice40 and IceStorm (icepack, iceprog)';
  return `# ${programName} on the ${board.name}

Generated by [PLCLab](https://github.com/f-ouimet/plclab). Your PLC program now runs as
real logic on an FPGA (${board.fpga}), with the same scan behaviour as the simulator.

## Wiring

| Signal | Direction | Board pin | Polarity |
|---|---|---|---|
${pinTable || '| (nothing wired) | | | |'}

${board.note}
${warnings.length ? `\n## Notes\n\n${warnings.map((w) => `- ${w}`).join('\n')}\n` : ''}
## Build and load

1. Install ${install}. The easiest way is the [OSS CAD Suite](https://github.com/YosysHQ/oss-cad-suite-build), which has all of them.
2. Run \`make\` in this folder to build the bitstream.
3. Plug in the board over USB and run \`make ${board.id === 'tangnano9k' ? 'load' : 'flash'}\`.

## Files

- \`plc_core.v\`: your program, translated from PLCLab. Inputs are read, the program runs, outputs are written, every scan (10 ms).
- \`top.v\`: connects the core to the board: clock, power-on reset, input synchronisers and pin polarity.
- \`${board.constraintFile}\`: which signal goes to which FPGA pin.
`;
}
