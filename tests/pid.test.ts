import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime, StSyntaxError } from '../src/plc';
import { createFb } from '../src/plc/fb';
import { MEMORY_BITS } from '../src/machines';
import { ChallengeRun } from '../src/machines/challengeRunner';
import { TankModel } from '../src/machines/tank/model';

describe('PID block', () => {
  it('is P-only with TI = 0, clamps output, resets when disabled', () => {
    const pid = createFb('PID');
    Object.assign(pid.pins, { EN: true, SP: 50, PV: 40, KP: 2 });
    pid.execute(0);
    expect(pid.pins.OUT).toBe(20);
    pid.pins.KP = 50;
    pid.execute(10);
    expect(pid.pins.OUT).toBe(100);
    pid.pins.EN = false;
    pid.execute(20);
    expect(pid.pins.OUT).toBe(0);
  });

  it('integral removes steady error and is limited (anti-windup)', () => {
    const pid = createFb('PID');
    Object.assign(pid.pins, { EN: true, SP: 10, PV: 0, KP: 1, TI: 1000 });
    for (let t = 0; t <= 1000; t += 10) pid.execute(t);
    // after 1 s with constant error 10: P = 10, I ≈ 10
    expect(Number(pid.pins.OUT)).toBeCloseTo(20, 0);
    for (let t = 1000; t <= 60_000; t += 10) pid.execute(t);
    expect(pid.pins.OUT).toBe(100);
    pid.pins.PV = 10; // error gone: output must drop to the clamped integral, not stay wound up beyond limits
    pid.execute(60_010);
    expect(Number(pid.pins.OUT)).toBeLessThanOrEqual(100);
  });

  it('is available in ST with pin checking', () => {
    expect(() => compileSt('VAR c : PID; END_VAR c(EN := TRUE, SP := 1, PV := 0, KP := 2); ')).not.toThrow();
    expect(() => compileSt('VAR c : PID; END_VAR c(SETPOINT := 1);')).toThrow(StSyntaxError);
  });
});

function attempt(program: { st?: string; example?: string }) {
  const m = new TankModel();
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  const ex = program.example ? m.examples.find((e) => e.name === program.example)! : null;
  rt.load(ex?.ladder ? compileLadder(ex.ladder, m.io, MEMORY_BITS) : compileSt(ex?.st ?? program.st!, m.io));
  rt.run();
  const run = new ChallengeRun(m, m.challenges.find((c) => c.id === 'tank-pid')!);
  for (let i = 0; i < 20_000 && !run.done; i++) {
    run.step(0.01);
    for (const [k, v] of Object.entries(m.readInputs())) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
  }
  return run.status;
}

describe('PID challenge', () => {
  it.each(['PID level control (ladder)', 'PID level control (Structured Text)'])('%s passes', (example) => {
    expect(attempt({ example })).toMatchObject({ state: 'pass' });
  });
  it('P-only control leaves an offset and fails under extra demand', () => {
    const st = 'VAR r : BOOL; c : PID; END_VAR r := (Start OR r) AND NOT Stop; c(EN := r, SP := 60, PV := Level, KP := 2); FillValvePos := c.OUT;';
    expect(attempt({ st })).toMatchObject({ state: 'fail', message: expect.stringMatching(/drifted/) });
  });
  it('on/off control with FillValve is not accepted', () => {
    expect(attempt({ st: 'FillValve := Level < 60;' })).toMatchObject({ state: 'fail', message: expect.stringMatching(/FillValvePos/) });
  });
});
