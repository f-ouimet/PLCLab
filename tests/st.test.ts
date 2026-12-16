import { describe, expect, it } from 'vitest';
import { compileSt, PlcRuntime, StSyntaxError } from '../src/plc';
import { parseDuration } from '../src/plc/st/lexer';
import { IO } from './helpers';

function load(src: string) {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(compileSt(src, IO));
  rt.run();
  return rt;
}

describe('Structured Text', () => {
  it('runs a start/stop seal-in circuit', () => {
    const rt = load(`
      (* classic motor starter *)
      Motor := (Start OR Motor) AND NOT Stop;
    `);
    rt.scan();
    expect(rt.getOutput('Motor')).toBe(false);
    rt.setInput('Start', true);
    rt.scan();
    rt.setInput('Start', false);
    rt.scan();
    expect(rt.getOutput('Motor')).toBe(true);
    rt.setInput('Stop', true);
    rt.scan();
    expect(rt.getOutput('Motor')).toBe(false);
  });

  it('supports VAR blocks, timers and IF/ELSIF/ELSE', () => {
    const rt = load(`
      VAR
        Delay : TON;
        Level : INT := 5;
      END_VAR
      Delay(IN := Sensor, PT := T#50ms);
      IF Delay.Q THEN
        Lamp := TRUE;
        Level := Level + 1;
      ELSIF Sensor THEN
        Lamp := FALSE;
      ELSE
        Level := 0;
      END_IF;
      Count := Level;
    `);
    rt.setInput('Sensor', true);
    for (let i = 0; i < 4; i++) rt.scan(); // t = 10..40ms
    expect(rt.getOutput('Lamp')).toBe(false);
    rt.scan(); // anchor at 10ms → done at 60ms
    rt.scan();
    expect(rt.getOutput('Lamp')).toBe(true);
    expect(rt.getOutput('Count')).toBe(6);
    rt.setInput('Sensor', false);
    rt.scan();
    expect(rt.getOutput('Count')).toBe(0);
  });

  it('counts boxes with CTU and edge detection', () => {
    const rt = load(`
      VAR boxes : CTU; END_VAR
      boxes(CU := Sensor, R := Stop, PV := 3);
      Count := boxes.CV;
      Lamp := boxes.Q;
    `);
    for (let i = 0; i < 3; i++) {
      rt.setInput('Sensor', true); rt.scan();
      rt.setInput('Sensor', false); rt.scan();
    }
    expect(rt.getOutput('Count')).toBe(3);
    expect(rt.getOutput('Lamp')).toBe(true);
  });

  it('follows IEC operator precedence', () => {
    const rt = load(`
      VAR a : INT; b : BOOL; END_VAR
      a := 2 + 3 * 4 - 10 MOD 4;
      b := 1 < 2 AND 3 > 4 OR TRUE XOR TRUE;
      Count := a;
      Lamp := b;
    `);
    rt.scan();
    expect(rt.getOutput('Count')).toBe(12);
    expect(rt.getOutput('Lamp')).toBe(false);
  });

  it('is case-insensitive like real PLCs', () => {
    const rt = load('motor := START;');
    rt.setInput('start', true);
    rt.scan();
    expect(rt.getOutput('MOTOR')).toBe(true);
  });

  it.each([
    ['Motor := Strat;', /Unknown variable 'Strat'/],
    ['Start := TRUE;', /input and cannot be written/],
    ['Motor := TRUE', /Expected ';'/],
    ['IF Start THEN Motor := TRUE;', /missing END_IF/],
    ['VAR t : TON; END_VAR t(IN := Start, XX := 1);', /TON has no input 'XX'/],
    ['VAR t : TON; END_VAR Motor := t;', /Use 't.Q'/],
    ['VAR x : WORDY; END_VAR', /Unknown type 'WORDY'/],
    ['Motor := T#5parsecs;', /Bad TIME literal/],
  ])('reports a clear error for %s', (src, msg) => {
    expect(() => compileSt(src, IO)).toThrow(StSyntaxError);
    expect(() => compileSt(src, IO)).toThrow(msg);
  });

  it('reports line and column', () => {
    try {
      compileSt('Motor := Start;\n  Lamp := ???;', IO);
      expect.unreachable();
    } catch (e) {
      expect((e as StSyntaxError).line).toBe(2);
      expect((e as StSyntaxError).col).toBe(11);
    }
  });

  it('parses TIME literals', () => {
    expect(parseDuration('1m30s')).toBe(90_000);
    expect(parseDuration('2.5s')).toBe(2500);
    expect(parseDuration('500ms')).toBe(500);
    expect(parseDuration('1h_2m')).toBe(3_720_000);
    expect(parseDuration('5x')).toBeNull();
  });
});
