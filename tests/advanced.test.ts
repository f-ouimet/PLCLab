import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime } from '../src/plc';
import { MACHINES, MEMORY_BITS, type Machine } from '../src/machines';
import { ChallengeRun } from '../src/machines/challengeRunner';
import { SorterModel } from '../src/machines/sorter/model';
import { DEMO_ST } from '../src/machines/sorter/examples';
import { TankModel } from '../src/machines/tank/model';
import { VisionModel } from '../src/machines/vision/model';
import { VISION_ST } from '../src/machines/vision/examples';

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

function attempt(m: Machine, id: string, st: string | 'ladder') {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(st === 'ladder' ? compileLadder(m.examples.find((e) => e.lang === 'ladder')!.ladder!, m.io, MEMORY_BITS) : compileSt(st, m.io));
  rt.run();
  const run = new ChallengeRun(m, m.challenges.find((c) => c.id === id)!);
  for (let i = 0; i < 30_000 && !run.done; i++) {
    run.step(0.01);
    for (const [k, v] of Object.entries(m.readInputs())) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
  }
  return run.status;
}

const PUSHER_WATCH = `
VAR Kick : TP; Watch : TON; Alarm : BOOL; END_VAR
Watch(IN := Pusher AND NOT PusherOut, PT := T#500ms);
IF Watch.Q THEN Alarm := TRUE; END_IF;
Conveyor := (Start OR Conveyor) AND NOT Stop AND NOT Alarm;
Kick(IN := Conveyor AND Sensor AND RedBox, PT := T#600ms);
Pusher := Kick.Q AND NOT Alarm;
LampGreen := Conveyor;
LampRed := Alarm;
`;

const PLAUSIBLE = `
VAR Running, Alarm : BOOL; Disagree : TON; END_VAR
Running := (Start OR Running) AND NOT Stop;
Disagree(IN := Level > 30 AND NOT LevelLow, PT := T#2s);
IF Disagree.Q THEN Alarm := TRUE; END_IF;
FillValve := Running AND NOT Alarm AND (NOT LevelLow OR FillValve) AND NOT LevelHigh;
LampRed := Alarm;
`;

const GRADE = VISION_ST.replace(
  'IF ResultEdge.Q AND NOT CamPass THEN\n  RejectNext := TRUE;\nEND_IF;',
  'IF ResultEdge.Q THEN\n  RejectNext := CamCode = 1 OR CamCode = 3;\nEND_IF;',
);

const DIRTY = VISION_ST
  .replace('  RejectNext : BOOL;', '  RejectNext : BOOL;\n  Fails : CTU;')
  .replace('Running := (Start OR Running) AND NOT Stop;', `Fails(CU := ResultEdge.Q AND NOT CamPass, R := ResultEdge.Q AND CamPass, PV := 4);
Running := (Start OR Running) AND NOT Stop AND NOT Fails.Q;`)
  .replace('LampRed := NOT Running;', 'LampRed := Fails.Q;');

describe('Difficulty levels', () => {
  it('every challenge has one', () => {
    for (const entry of MACHINES) {
      for (const c of entry.create().challenges) expect(['beginner', 'intermediate', 'advanced']).toContain(c.level);
    }
  });
});

describe('Advanced challenges', () => {
  it('seized pusher: watchdog passes, plain sorter fails', () => {
    expect(attempt(new SorterModel(rng(4)), 'sorter-pusher-fault', PUSHER_WATCH).state).toBe('pass');
    expect(attempt(new SorterModel(rng(4)), 'sorter-pusher-fault', DEMO_ST).state).toBe('fail');
  });

  it('lying sensor: plausibility check passes, plain level control fails', () => {
    expect(attempt(new TankModel(), 'tank-plausible', PLAUSIBLE)).toMatchObject({ state: 'pass' });
    expect(attempt(new TankModel(), 'tank-plausible', 'ladder').state).toBe('fail');
  });

  it.each([2, 5, 9])('grading with CamCode passes (seed %i), plain pass/fail does not', (seed) => {
    expect(GRADE).not.toBe(VISION_ST);
    expect(attempt(new VisionModel(rng(seed)), 'vision-grade', GRADE)).toMatchObject({ state: 'pass' });
  });
  it('plain pass/fail rejects skewed labels and fails grading', () => {
    expect(attempt(new VisionModel(rng(5)), 'vision-grade', VISION_ST).state).toBe('fail');
  });

  it.each([2, 5, 9])('dirty lens: fail counter passes (seed %i)', (seed) => {
    expect(DIRTY).toContain('Fails : CTU');
    const r = attempt(new VisionModel(rng(seed)), 'vision-dirty', DIRTY); expect(r.state + ': ' + (r as {message?: string}).message).toMatch(/^pass/);
  });
  it('dirty lens: no detection fails', () => {
    expect(attempt(new VisionModel(rng(5)), 'vision-dirty', VISION_ST).state).toBe('fail');
  });
});
