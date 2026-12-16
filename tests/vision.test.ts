import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime } from '../src/plc';
import { MEMORY_BITS } from '../src/machines';
import { ChallengeRun } from '../src/machines/challengeRunner';
import { VisionModel, CAM_X } from '../src/machines/vision/model';

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

function attempt(challengeId: string, program: { example?: string; st?: string }, seed = 5) {
  const m = new VisionModel(rng(seed));
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  const ex = program.example ? m.examples.find((e) => e.name === program.example)! : null;
  rt.load(ex?.ladder ? compileLadder(ex.ladder, m.io, MEMORY_BITS) : compileSt(ex?.st ?? program.st!, m.io));
  rt.run();
  const run = new ChallengeRun(m, m.challenges.find((c) => c.id === challengeId)!);
  for (let i = 0; i < 20_000 && !run.done; i++) {
    run.step(0.01);
    for (const [k, v] of Object.entries(m.readInputs())) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
  }
  return { status: run.status, m };
}

const WATCHDOG_ST = `
VAR Running, RejectNext, Alarm, Waiting : BOOL; Trig, Kick : TP; ResultEdge, AtPusher, TrigEdge : R_TRIG; Watch : TON; END_VAR
Running := (Start OR Running) AND NOT Stop AND NOT Alarm;
Conveyor := Running;
Trig(IN := Running AND CamPE, PT := T#50ms);
CamTrigger := Trig.Q;
TrigEdge(CLK := CamTrigger);
IF TrigEdge.Q THEN Waiting := TRUE; END_IF;
ResultEdge(CLK := CamDone);
IF ResultEdge.Q THEN Waiting := FALSE; END_IF;
Watch(IN := Waiting, PT := T#500ms);
IF Watch.Q THEN Alarm := TRUE; END_IF;
IF ResultEdge.Q AND NOT CamPass THEN RejectNext := TRUE; END_IF;
AtPusher(CLK := Sensor);
Kick(IN := AtPusher.Q AND RejectNext, PT := T#600ms);
IF AtPusher.Q THEN RejectNext := FALSE; END_IF;
Pusher := Kick.Q;
LampGreen := Running;
LampRed := Alarm;
`;

describe('Vision inspection line', () => {
  it('camera handshake: trigger → busy → done with result code', () => {
    const m = new VisionModel(() => 0.1); // every box has a defect
    m.boxes.push({ id: 99, red: true, defect: 2, x: CAM_X, z: 0, y: 0, vy: 0, state: 'belt', bin: null });
    m.writeOutputs((n) => n === 'CamTrigger');
    m.step(0.01);
    expect(m.readInputs()).toMatchObject({ CamBusy: true, CamDone: false });
    for (let i = 0; i < 15; i++) m.step(0.01);
    expect(m.readInputs()).toMatchObject({ CamBusy: false, CamDone: true, CamPass: false, CamCode: 2 });
  });

  it('a trigger with nothing in view reports "no part" (code 9)', () => {
    const m = new VisionModel(() => 0.9);
    m.writeOutputs((n) => n === 'CamTrigger');
    for (let i = 0; i < 20; i++) m.step(0.01);
    expect(m.readInputs()).toMatchObject({ CamDone: true, CamPass: false, CamCode: 9 });
  });

  it.each(['Label inspection (ladder)', 'Label inspection (Structured Text)'])('%s passes "Inspect 10 boxes"', (example) => {
    const { status, m } = attempt('vision-inspect', { example });
    expect(status).toMatchObject({ state: 'pass' });
    expect(m.counts.reject).toBeGreaterThan(0);
  });

  it('never triggering the camera fails', () => {
    expect(attempt('vision-inspect', { st: 'Conveyor := TRUE;' }).status.state).toBe('fail');
  });

  it('watchdog: example fails, a timeout on CamDone passes', () => {
    expect(attempt('vision-watchdog', { example: 'Label inspection (Structured Text)' }).status.state).toBe('fail');
    expect(attempt('vision-watchdog', { st: WATCHDOG_ST }).status).toMatchObject({ state: 'pass' });
  });
});
