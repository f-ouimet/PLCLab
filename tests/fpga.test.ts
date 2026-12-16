import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, type Program } from '../src/plc';
import { MACHINES, MEMORY_BITS } from '../src/machines';
import { BOARDS, ICE40_HX8K, TANG_NANO_9K } from '../src/fpga/boards';
import { autoAssign, buildProject, checkAssignment, signalsOf, type Assignment } from '../src/fpga/project';
import { compileToVerilog, VerilogCompileError } from '../src/fpga/verilog';
import { makeZip } from '../src/fpga/zip';
import { IO } from './helpers';

const sorter = MACHINES.find((m) => m.id === 'sorter')!.create();
const sorterLadder = (): Program =>
  compileLadder(sorter.examples.find((e) => e.lang === 'ladder' && !e.name.startsWith('Blank'))!.ladder!, sorter.io, MEMORY_BITS);

const has = (cmd: string, arg = '-V') => {
  try { execFileSync(cmd, [arg], { stdio: 'ignore' }); return true; } catch { return false; }
};

describe('Verilog compiler', () => {
  it('rejects REAL variables', () => {
    const prog = compileSt('VAR x : REAL; END_VAR x := 1.5;', IO);
    expect(() => compileToVerilog(prog)).toThrow(VerilogCompileError);
  });

  it('turns BOOL inputs and outputs into ports and warns about INT ones', () => {
    const r = compileToVerilog(compileSt('Motor := Start;', IO));
    expect(r.ports.map((p) => p.port)).toEqual(['in_Start', 'in_Stop', 'in_Sensor', 'out_Motor', 'out_Lamp']);
    expect(r.warnings.join()).toMatch(/Count/);
  });
});

describe('FPGA project', () => {
  it.each(BOARDS.map((b) => [b.name, b] as const))('builds a project for the %s', (_n, board) => {
    const core = compileToVerilog(sorterLadder());
    const a = autoAssign(board, signalsOf(core));
    const p = buildProject(sorterLadder(), board, a);
    expect(p.files.map((f) => f.name)).toEqual(['plc_core.v', 'top.v', board.constraintFile, 'Makefile', 'README.md']);
    const constraints = p.files[2].text;
    expect(Object.keys(a).length).toBeGreaterThan(0);
    for (const pa of Object.values(a)) expect(constraints).toContain(pa.loc);
  });

  it('writes Gowin and IceStorm constraint syntax', () => {
    const prog = compileSt('Motor := Start;', IO);
    const a: Assignment = { Start: { loc: '4', invert: true, pullUp: true }, Motor: { loc: '10', invert: true, pullUp: false } };
    const cst = buildProject(prog, TANG_NANO_9K, a).files[2].text;
    expect(cst).toContain('IO_LOC  "in_Start" 4;');
    expect(cst).toContain('IO_PORT "in_Start" IO_TYPE=LVCMOS18 PULL_MODE=UP;');
    expect(cst).toContain('IO_LOC  "out_Motor" 10;');
    const b: Assignment = { Start: { loc: 'T1', invert: false, pullUp: true }, Motor: { loc: 'B5', invert: false, pullUp: false } };
    const pcf = buildProject(prog, ICE40_HX8K, b).files[2].text;
    expect(pcf).toContain('set_io -pullup yes in_Start T1');
    expect(pcf).toContain('set_io out_Motor B5');
  });

  it('refuses pins used twice, LEDs as inputs and reserved balls', () => {
    const sigs = signalsOf(compileToVerilog(compileSt('Motor := Start;', IO)));
    expect(checkAssignment(TANG_NANO_9K, sigs, {
      Start: { loc: '10', invert: false, pullUp: false },
      Motor: { loc: '10', invert: false, pullUp: false },
    }).join('\n')).toMatch(/LED.*\n.*both on pin 10/);
    expect(checkAssignment(ICE40_HX8K, sigs, { Start: { loc: 'J3', invert: false, pullUp: false } })).toHaveLength(1);
  });

  it('makes a zip that unzip accepts', () => {
    const zip = makeZip([{ name: 'a/hello.txt', text: 'hello' }, { name: 'a/b.txt', text: 'é'.repeat(100) }]);
    expect(zip[0]).toBe(0x50);
    if (!has('unzip', '-v')) return;
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    try {
      writeFileSync(join(dir, 'x.zip'), zip);
      expect(execFileSync('unzip', ['-t', 'x.zip'], { cwd: dir, encoding: 'utf8' })).toMatch(/No errors/);
      expect(execFileSync('unzip', ['-p', 'x.zip', 'a/hello.txt'], { cwd: dir, encoding: 'utf8' })).toBe('hello');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Runs the real open-source FPGA toolchain when it is installed (not in CI). */
describe.skipIf(!has('yosys'))('FPGA toolchain', () => {
  const build = (board: typeof BOARDS[number], cmds: string[][]) => {
    const prog = sorterLadder();
    const core = compileToVerilog(prog);
    const a = autoAssign(board, signalsOf(core));
    a['@RUN'] = { loc: board.id === 'tangnano9k' ? '16' : 'B5', invert: board.id === 'tangnano9k', pullUp: false };
    if (board.id === 'tangnano9k') { a['@RESET'] = { loc: '25', invert: true, pullUp: true }; a.Sensor = { loc: '26', invert: false, pullUp: false }; }
    else { a.Start = { loc: 'T1', invert: false, pullUp: true }; a.Stop = { loc: 'R3', invert: true, pullUp: true }; }
    const dir = mkdtempSync(join(tmpdir(), `fpga-${board.id}-`));
    try {
      for (const f of buildProject(prog, board, a).files) writeFileSync(join(dir, f.name), f.text);
      for (const [cmd, ...args] of cmds) execFileSync(cmd, args, { cwd: dir, stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it.skipIf(!has('nextpnr-ice40'))('places and routes on the iCE40-HX8K', () => {
    build(ICE40_HX8K, [
      ['yosys', '-q', '-p', 'read_verilog top.v plc_core.v; synth_ice40 -top top -json plc.json'],
      ['nextpnr-ice40', '--hx8k', '--package', 'ct256', '--json', 'plc.json', '--pcf', 'ice40hx8k.pcf', '--asc', 'plc.asc', '--timing-allow-fail'],
      ['icepack', 'plc.asc', 'plc.bin'],
    ]);
  }, 300_000);

  // Uses the older nextpnr-gowin front end if that is what is installed; the
  // generated Makefile uses nextpnr-himbaechel, its replacement.
  it.skipIf(!has('nextpnr-gowin') && !has('nextpnr-himbaechel'))('places and routes on the Tang Nano 9K', () => {
    const pnr = has('nextpnr-himbaechel')
      ? ['nextpnr-himbaechel', '--json', 'plc.json', '--write', 'pnr.json', '--device', 'GW1NR-LV9QN88PC6/I5', '--vopt', 'family=GW1N-9C', '--vopt', 'cst=tangnano9k.cst']
      : ['nextpnr-gowin', '--json', 'plc.json', '--write', 'pnr.json', '--device', 'GW1NR-LV9QN88PC6/I5', '--family', 'GW1N-9C', '--cst', 'tangnano9k.cst'];
    build(TANG_NANO_9K, [
      ['yosys', '-q', '-p', 'read_verilog top.v plc_core.v; synth_gowin -top top -json plc.json'],
      pnr,
      ['gowin_pack', '-d', 'GW1N-9C', '-o', 'plc.fs', 'pnr.json'],
    ]);
  }, 300_000);
});
