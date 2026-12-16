import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, LadderCompileError, PlcRuntime, powerTag, type LadderProgram } from '../src/plc';
import { IO } from './helpers';

/** |--+--[ Start ]--+--[/ Stop ]--( Motor )--|
 *     +--[ Motor ]--+                         */
const SEAL_IN: LadderProgram = {
  rungs: [{
    id: 'r1',
    network: [
      { kind: 'parallel', id: 'p1', branches: [
        [{ kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' }],
        [{ kind: 'contact', id: 'c2', contact: 'NO', tag: 'Motor' }],
      ] },
      { kind: 'contact', id: 'c3', contact: 'NC', tag: 'Stop' },
    ],
    coils: [{ id: 'o1', coil: 'OUT', tag: 'Motor' }],
  }],
};

function run(prog: LadderProgram) {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(compileLadder(prog, IO));
  rt.run();
  return rt;
}

describe('Ladder', () => {
  it('runs a seal-in rung', () => {
    const rt = run(SEAL_IN);
    rt.setInput('Start', true); rt.scan();
    rt.setInput('Start', false); rt.scan();
    expect(rt.getOutput('Motor')).toBe(true);
    rt.setInput('Stop', true); rt.scan();
    expect(rt.getOutput('Motor')).toBe(false);
  });

  it('exposes per-element power flow for the editor', () => {
    const rt = run(SEAL_IN);
    rt.setInput('Stop', true);
    rt.setInput('Start', true);
    rt.scan();
    expect(rt.peek(powerTag('c1'))).toBe(true);
    expect(rt.peek(powerTag('c2'))).toBe(false);
    expect(rt.peek(powerTag('p1'))).toBe(true);
    expect(rt.peek(powerTag('c3'))).toBe(false);
    expect(rt.peek(powerTag('o1'))).toBe(false);
  });

  it('matches the equivalent Structured Text scan for scan', () => {
    const lad = run(SEAL_IN);
    const st = new PlcRuntime({ scanTimeMs: 10 });
    st.load(compileSt('Motor := (Start OR Motor) AND NOT Stop;', IO));
    st.run();
    const pattern = [[1, 0], [0, 0], [0, 0], [0, 1], [0, 0], [1, 1], [1, 0], [0, 0]];
    for (const [start, stop] of pattern) {
      for (const rt of [lad, st]) {
        rt.setInput('Start', !!start);
        rt.setInput('Stop', !!stop);
        rt.scan();
      }
      expect(lad.getOutput('Motor')).toBe(st.getOutput('Motor'));
    }
  });

  it('runs timer boxes, SET/RESET coils and edge contacts', () => {
    const rt = run({
      rungs: [
        { id: 'r1', network: [
          { kind: 'contact', id: 'a', contact: 'NO', tag: 'Sensor' },
          { kind: 'box', id: 't', fb: 'TON', instance: 'T1', params: { PT: { value: 30 } } },
        ], coils: [{ id: 'o1', coil: 'SET', tag: 'Lamp' }] },
        { id: 'r2', network: [{ kind: 'contact', id: 'b', contact: 'P', tag: 'Stop' }],
          coils: [{ id: 'o2', coil: 'RESET', tag: 'Lamp' }] },
        { id: 'r3', network: [
          { kind: 'contact', id: 'c', contact: 'NO', tag: 'Start' },
          { kind: 'box', id: 'k', fb: 'CTU', instance: 'C1', params: { PV: { value: 99 }, R: { tag: 'Stop' } } },
        ], coils: [] },
      ],
    });
    rt.setInput('Sensor', true);
    rt.scan(); rt.scan(); rt.scan();
    expect(rt.getOutput('Lamp')).toBe(false);
    rt.scan();
    expect(rt.getOutput('Lamp')).toBe(true);
    rt.setInput('Sensor', false); rt.scan();
    expect(rt.getOutput('Lamp')).toBe(true); // latched
    rt.setInput('Stop', true); rt.scan();
    expect(rt.getOutput('Lamp')).toBe(false);
    expect(rt.peek(powerTag('b'))).toBe(true);
    rt.scan();
    expect(rt.peek(powerTag('b'))).toBe(false); // P contact is a one-scan pulse
    rt.setInput('Stop', false);
    rt.setInput('Start', true); rt.scan();
    rt.setInput('Start', false); rt.scan();
    rt.setInput('Start', true); rt.scan();
    expect(rt.peekFb('C1', 'CV')).toBe(2);
  });

  it('rejects unknown tags and coils on inputs', () => {
    const bad = (prog: LadderProgram) => () => compileLadder(prog, IO);
    expect(bad({ rungs: [{ id: 'r', network: [{ kind: 'contact', id: 'x', contact: 'NO', tag: 'Nope' }], coils: [] }] }))
      .toThrow(LadderCompileError);
    expect(bad({ rungs: [{ id: 'r', network: [], coils: [{ id: 'o', coil: 'OUT', tag: 'Start' }] }] }))
      .toThrow(/input and cannot drive a coil/);
  });
});
