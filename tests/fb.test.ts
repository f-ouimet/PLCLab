import { describe, expect, it } from 'vitest';
import { createFb } from '../src/plc/fb';

function drive(type: Parameters<typeof createFb>[0], steps: [number, Record<string, boolean | number>][]) {
  const fb = createFb(type);
  return steps.map(([t, pins]) => {
    Object.assign(fb.pins, pins);
    fb.execute(t);
    return { ...fb.pins };
  });
}

describe('TON', () => {
  it('turns on after PT and resets when IN drops', () => {
    const r = drive('TON', [
      [0, { IN: true, PT: 100 }],
      [99, {}],
      [100, {}],
      [150, { IN: false }],
    ]);
    expect(r.map((p) => p.Q)).toEqual([false, false, true, false]);
    expect(r[1].ET).toBe(99);
    expect(r[3].ET).toBe(0);
  });
});

describe('TOF', () => {
  it('holds Q for PT after IN drops', () => {
    const r = drive('TOF', [
      [0, { IN: true, PT: 100 }],
      [10, { IN: false }],
      [109, {}],
      [110, {}],
    ]);
    expect(r.map((p) => p.Q)).toEqual([true, true, true, false]);
  });
});

describe('TP', () => {
  it('gives a fixed pulse regardless of IN length', () => {
    const r = drive('TP', [
      [0, { IN: true, PT: 50 }],
      [10, { IN: false }],
      [49, {}],
      [50, {}],
    ]);
    expect(r.map((p) => p.Q)).toEqual([true, true, true, false]);
  });
});

describe('CTU / CTD', () => {
  it('CTU counts rising edges only and resets', () => {
    const r = drive('CTU', [
      [0, { CU: true, PV: 2 }],
      [1, { CU: true }],
      [2, { CU: false }],
      [3, { CU: true }],
      [4, { R: true }],
    ]);
    expect(r.map((p) => p.CV)).toEqual([1, 1, 1, 2, 0]);
    expect(r[3].Q).toBe(true);
  });

  it('CTD loads and counts down', () => {
    const r = drive('CTD', [
      [0, { LD: true, PV: 2 }],
      [1, { LD: false, CD: true }],
      [2, { CD: false }],
      [3, { CD: true }],
    ]);
    expect(r.map((p) => p.CV)).toEqual([2, 1, 1, 0]);
    expect(r[3].Q).toBe(true);
  });
});

describe('R_TRIG / F_TRIG', () => {
  it('detect edges for exactly one evaluation', () => {
    expect(drive('R_TRIG', [[0, { CLK: true }], [1, {}], [2, { CLK: false }]]).map((p) => p.Q)).toEqual([true, false, false]);
    expect(drive('F_TRIG', [[0, { CLK: true }], [1, { CLK: false }], [2, {}]]).map((p) => p.Q)).toEqual([false, true, false]);
  });
});
