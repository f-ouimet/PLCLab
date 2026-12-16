/**
 * The FPGA version of a program must behave exactly like the browser PLC.
 * Each test drives the same inputs into PlcRuntime and into the generated
 * Verilog (in Icarus Verilog) and compares every output after every scan.
 * Skipped when iverilog is not installed.
 */
import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime, type Program, type VarDecl } from '../src/plc';
import { MACHINES, MEMORY_BITS, type Example, type Machine } from '../src/machines';
import { compileToVerilog } from '../src/fpga/verilog';
import { hasIverilog, simulateCore } from './fpgaSim';
import { IO } from './helpers';

const compile = (m: Machine, e: Example): Program =>
  e.lang === 'ladder' ? compileLadder(e.ladder!, m.io, MEMORY_BITS) : compileSt(e.st!, m.io);

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

type Frame = Record<string, boolean>;

/** Run the browser PLC on a stimulus and return outputs after each scan. */
function runSoftware(prog: Program, stimulus: Frame[]): { outputs: Frame[]; faultAt: number | null } {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(prog);
  rt.run();
  const outs = prog.vars.filter((v) => v.scope === 'output' && v.type === 'BOOL');
  const outputs: Frame[] = [];
  for (let k = 0; k < stimulus.length; k++) {
    for (const v of prog.vars.filter((x) => x.scope === 'input' && x.type === 'BOOL')) rt.setInput(v.name, stimulus[k][v.name] ?? false);
    rt.scan();
    if (rt.runState === 'FAULT') return { outputs, faultAt: k };
    outputs.push(Object.fromEntries(outs.map((v) => [v.name, Boolean(rt.getOutput(v.name))])));
  }
  return { outputs, faultAt: null };
}

/** Inputs that hold their value for a while, so timers and counters get exercised. */
function randomStimulus(io: VarDecl[], scans: number, seed: number, flipChance = 0.03): Frame[] {
  const r = rng(seed);
  const ins = io.filter((v) => v.scope === 'input' && v.type === 'BOOL');
  const cur: Frame = Object.fromEntries(ins.map((v) => [v.name, false]));
  return Array.from({ length: scans }, () => {
    for (const v of ins) if (r() < flipChance) cur[v.name] = !cur[v.name];
    return { ...cur };
  });
}

/** Inputs recorded from the real 3D machine model running with the browser PLC. */
function closedLoopStimulus(m: Machine, prog: Program, seconds: number): Frame[] {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(prog);
  rt.run();
  const frames: Frame[] = [];
  for (let t = 0; t < seconds; t += 0.01) {
    m.press('Start', t < 0.1);
    m.press('Stop', t > seconds * 0.8 && t < seconds * 0.8 + 0.1);
    const inputs = m.readInputs();
    frames.push(Object.fromEntries(Object.entries(inputs).filter(([, v]) => typeof v === 'boolean')) as Frame);
    for (const [k, v] of Object.entries(inputs)) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
  }
  return frames;
}

function expectSame(prog: Program, stimulus: Frame[]) {
  const sw = runSoftware(prog, stimulus);
  const hw = simulateCore(compileToVerilog(prog), stimulus);
  expect(hw.faultAt).toBe(sw.faultAt);
  expect(hw.outputs.length).toBe(sw.outputs.length);
  for (let k = 0; k < sw.outputs.length; k++) {
    if (JSON.stringify(hw.outputs[k]) !== JSON.stringify(sw.outputs[k])) {
      expect.fail(`Scan ${k}: hardware ${JSON.stringify(hw.outputs[k])} vs browser ${JSON.stringify(sw.outputs[k])}`);
    }
  }
  return sw;
}

const examples = MACHINES.flatMap((entry) =>
  entry.create().examples.map((e) => [`${entry.name}: ${e.name}`, entry.id, e.name] as const),
);

describe.skipIf(!hasIverilog())('FPGA core matches the browser PLC (Icarus Verilog)', () => {
  it.each(examples)('%s, driven by the 3D machine', (_label, id, exName) => {
    const m = MACHINES.find((x) => x.id === id)!.create();
    const prog = compile(m, m.examples.find((e) => e.name === exName)!);
    const stim = closedLoopStimulus(m, prog, 30);
    const sw = expectSame(compile(m, m.examples.find((e) => e.name === exName)!), stim);
    // The run must actually do something, or the comparison proves little.
    if (!exName.startsWith('Blank')) expect(sw.outputs.some((o) => Object.values(o).some(Boolean))).toBe(true);
  }, 60_000);

  it.each(examples)('%s, random inputs', (_label, id, exName) => {
    const m = MACHINES.find((x) => x.id === id)!.create();
    expectSame(compile(m, m.examples.find((e) => e.name === exName)!), randomStimulus(m.io, 1500, 7));
  }, 60_000);

  it('handles every function block, integer maths and ELSIF chains', () => {
    const prog = compileSt(`
      VAR
        T1 : TON; T2 : TOF; T3 : TP; C1 : CTU; C2 : CTD; R1 : R_TRIG; F1 : F_TRIG;
        n : INT := 5; k : INT; t : TIME := T#120ms;
      END_VAR
      T1(IN := Start, PT := t);
      T2(IN := Sensor, PT := T#90ms);
      T3(IN := Stop, PT := T#70ms);
      R1(CLK := Sensor);
      F1(CLK := Start);
      C1(CU := R1.Q, R := Stop AND Start, PV := 3);
      C2(CD := F1.Q, LD := T3.Q, PV := n);
      k := (C1.CV * 7 - 3) MOD 4 + C2.CV / 2;
      IF k > 2 THEN
        Motor := T1.Q OR T2.Q;
      ELSIF C1.Q XOR C2.Q THEN
        Motor := NOT T3.Q;
      ELSE
        Motor := T1.ET >= T#60ms;
      END_IF;
      Lamp := (T2.ET > T#30ms) AND NOT (k = 1) OR (C2.CV < 0);
      Count := k;
    `, IO);
    for (const seed of [1, 2, 3]) expectSame(prog, randomStimulus(IO, 1500, seed, 0.08));
  }, 60_000);

  it('faults on division by zero on the same scan as the browser', () => {
    const prog = compileSt(`
      VAR n : INT; END_VAR
      IF Start THEN n := n + 1; END_IF;
      Motor := 10 / (3 - n) > 0;
      Lamp := TRUE;
    `, IO);
    const stim = Array.from({ length: 50 }, (_, k) => ({ Start: k % 4 === 0 }));
    const sw = expectSame(prog, stim);
    expect(sw.faultAt).not.toBeNull();
  });
});
