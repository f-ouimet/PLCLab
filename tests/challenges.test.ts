import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime } from '../src/plc';
import { MEMORY_BITS, type Machine } from '../src/machines';
import { ChallengeRun } from '../src/machines/challengeRunner';
import { SorterModel } from '../src/machines/sorter/model';
import { DEMO_ST } from '../src/machines/sorter/examples';
import { TankModel } from '../src/machines/tank/model';
import { BATCH_ST } from '../src/machines/tank/examples';

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

function attempt(m: Machine, challengeId: string, program: string | 'ladder-example') {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(program === 'ladder-example'
    ? compileLadder(m.examples.find((e) => e.lang === 'ladder')!.ladder!, m.io, MEMORY_BITS)
    : compileSt(program, m.io));
  rt.run();
  const run = new ChallengeRun(m, m.challenges.find((c) => c.id === challengeId)!);
  for (let i = 0; i < 40_000 && !run.done; i++) {
    run.step(0.01);
    for (const [k, v] of Object.entries(m.readInputs())) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
  }
  return run.status;
}

const SEAL = 'Conveyor := (Start OR Conveyor) AND NOT Stop;';
const JAM_ST = `
VAR Kick : TP; Jam : TON; Alarm : BOOL; END_VAR
Jam(IN := Sensor AND Conveyor, PT := T#3s);
IF Jam.Q THEN Alarm := TRUE; END_IF;
IF Start THEN Alarm := FALSE; END_IF;
Conveyor := (Start OR Conveyor) AND NOT Stop AND NOT Alarm;
Kick(IN := Conveyor AND Sensor AND RedBox, PT := T#600ms);
Pusher := Kick.Q;
LampGreen := Conveyor;
LampRed := Alarm;
`;
const STUCK_ST = `
VAR Running : BOOL; FillTimeout : TON; Alarm : BOOL; END_VAR
Running := (Start OR Running) AND NOT Stop;
FillTimeout(IN := FillValve AND NOT LevelHigh, PT := T#25s);
IF FillTimeout.Q THEN Alarm := TRUE; END_IF;
FillValve := Running AND NOT Alarm AND (NOT LevelLow OR FillValve) AND NOT LevelHigh;
LampRed := Alarm;
`;

describe('Sorter challenges', () => {
  const sorter = () => new SorterModel(rng(3));
  it('1: seal-in passes, a plain contact fails', () => {
    expect(attempt(sorter(), 'sorter-run', SEAL).state).toBe('pass');
    const r = attempt(sorter(), 'sorter-run', 'Conveyor := Start AND NOT Stop;');
    expect(r).toMatchObject({ state: 'fail', message: expect.stringMatching(/seal-in/) });
  });
  it('2: stack light', () => {
    expect(attempt(sorter(), 'sorter-lights', `${SEAL} LampGreen := Conveyor; LampRed := NOT Conveyor;`).state).toBe('pass');
    expect(attempt(sorter(), 'sorter-lights', `${SEAL} LampGreen := Conveyor;`).state).toBe('fail');
  });
  it('3: sorting', () => {
    expect(attempt(sorter(), 'sorter-sort', DEMO_ST).state).toBe('pass');
    expect(attempt(sorter(), 'sorter-sort', SEAL).state).toBe('fail');
  });
  it('4: jam detection', () => {
    expect(attempt(sorter(), 'sorter-jam', JAM_ST)).toMatchObject({ state: 'pass' });
    expect(attempt(sorter(), 'sorter-jam', DEMO_ST)).toMatchObject({ state: 'fail', message: expect.stringMatching(/did not react/) });
  });
});

describe('Tank challenges', () => {
  it('1: level band (ladder example passes, always-fill fails)', () => {
    expect(attempt(new TankModel(), 'tank-level', 'ladder-example').state).toBe('pass');
    expect(attempt(new TankModel(), 'tank-level', 'FillValve := TRUE;').state).toBe('fail');
  });
  it('2: batches', () => {
    expect(attempt(new TankModel(), 'tank-batch', BATCH_ST).state).toBe('pass');
  });
  it('3: stuck fill valve', () => {
    expect(attempt(new TankModel(), 'tank-stuck', STUCK_ST).state).toBe('pass');
    expect(attempt(new TankModel(), 'tank-stuck', 'ladder-example').state).toBe('fail');
  });
});

describe('Faults', () => {
  it('photo-eye faults override the sensor', () => {
    const m = new SorterModel();
    m.activeFaults.add('eye-on');
    expect(m.readInputs().Sensor).toBe(true);
  });
  it('a frozen level transmitter keeps its last value', () => {
    const m = new TankModel();
    m.volume = 300;
    m.activeFaults.add('level-frozen');
    expect(m.readInputs().Level).toBe(30);
    m.volume = 700;
    expect(m.readInputs().Level).toBe(30);
    m.activeFaults.delete('level-frozen');
    expect(m.readInputs().Level).toBe(70);
  });
});
