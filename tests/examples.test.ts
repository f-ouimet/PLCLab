import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime, type Program } from '../src/plc';
import { MACHINES, MEMORY_BITS, type Example, type Machine } from '../src/machines';
import { SorterModel } from '../src/machines/sorter/model';
import { TankModel } from '../src/machines/tank/model';
import { highlightSt } from '../src/ui/stEditor';

const compile = (m: Machine, e: Example): Program =>
  e.lang === 'ladder' ? compileLadder(e.ladder!, m.io, MEMORY_BITS) : compileSt(e.st!, m.io);

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

/** Run a machine in closed loop with the PLC, pressing Start for the first 0.1 s. */
function simulate(m: Machine, example: string, seconds: number, each?: (t: number) => void) {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(compile(m, m.examples.find((e) => e.name === example)!));
  rt.run();
  for (let t = 0; t < seconds; t += 0.01) {
    m.press('Start', t < 0.1);
    for (const [k, v] of Object.entries(m.readInputs())) rt.setInput(k, v);
    rt.scan();
    m.writeOutputs((n) => rt.getOutput(n));
    m.step(0.01);
    each?.(t);
  }
  return rt;
}

describe('Examples', () => {
  const all = MACHINES.flatMap((entry) => {
    const m = entry.create();
    return m.examples.map((e) => [`${m.name}: ${e.name}`, m, e] as [string, Machine, Example]);
  });
  it.each(all)('%s compiles', (_name, m, e) => {
    expect(() => compile(m, e)).not.toThrow();
  });

  it.each(['Sorter (ladder)', 'Sorter (Structured Text)'])('%s sorts with zero mistakes', (name) => {
    const m = new SorterModel(rng(7));
    simulate(m, name, 60);
    expect(m.counts.reject).toBeGreaterThan(0);
    expect(m.counts.mistakes).toBe(0);
  });

  it.each(['Level control (ladder)', 'Level control (Structured Text)'])('%s keeps the tank level in band', (name) => {
    const m = new TankModel();
    let min = 1, max = 0;
    simulate(m, name, 180, (t) => {
      if (t > 30) { min = Math.min(min, m.level); max = Math.max(max, m.level); }
    });
    expect(m.stats.spilled).toBe(0);
    expect(min).toBeGreaterThan(0.15);
    expect(max).toBeLessThan(0.95);
  });

  it('Batch mixer runs repeated batches without spilling or dry mixing', () => {
    const m = new TankModel();
    simulate(m, 'Batch mixer (Structured Text)', 180);
    expect(m.stats.batches).toBeGreaterThanOrEqual(3);
    expect(m.stats.spilled).toBe(0);
    expect(m.stats.dryMixSeconds).toBe(0);
  });

  it('Overflow exercise really overflows', () => {
    const m = new TankModel();
    simulate(m, 'Overflow exercise (Structured Text)', 60);
    expect(m.stats.spilled).toBeGreaterThan(0);
  });
});

describe('Tank model', () => {
  it('reports level switches and the 0–100 % transmitter', () => {
    const m = new TankModel();
    m.volume = 500;
    expect(m.readInputs()).toMatchObject({ LevelLow: true, LevelHigh: false, Level: 50 });
    m.volume = 850;
    expect(m.readInputs()).toMatchObject({ LevelHigh: true, Level: 85 });
  });

  it('drains through the tap even with all valves closed', () => {
    const m = new TankModel();
    m.volume = 100;
    for (let i = 0; i < 100; i++) m.step(0.1);
    expect(m.volume).toBeCloseTo(60, 5);
  });
});

describe('ST highlighter', () => {
  it('escapes HTML and marks keywords, types, numbers and comments', () => {
    const html = highlightSt('(* c *) IF a < 1 THEN t : TON; x := T#2s; END_IF');
    expect(html).toContain('<span class="hl-comment">(* c *)</span>');
    expect(html).toContain('<span class="hl-kw">IF</span>');
    expect(html).toContain('&lt;');
    expect(html).toContain('<span class="hl-type">TON</span>');
    expect(html).toContain('<span class="hl-number">T#2s</span>');
  });
});
