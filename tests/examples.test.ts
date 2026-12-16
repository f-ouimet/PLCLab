import { describe, expect, it } from 'vitest';
import { compileLadder, compileSt, PlcRuntime, type Program } from '../src/plc';
import { EXAMPLES, MEMORY_BITS } from '../src/examples';
import { Station, STATION_IO } from '../src/scene/station';
import { highlightSt } from '../src/ui/stEditor';

const compile = (e: (typeof EXAMPLES)[number]): Program =>
  e.lang === 'ladder' ? compileLadder(e.ladder!, STATION_IO, MEMORY_BITS) : compileSt(e.st!, STATION_IO);

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

describe('Examples', () => {
  it.each(EXAMPLES.map((e) => [e.name, e] as const))('%s compiles', (_, e) => {
    expect(() => compile(e)).not.toThrow();
  });

  it.each(['Sorter (ladder)', 'Sorter (Structured Text)'])('%s sorts with zero mistakes', (name) => {
    const rt = new PlcRuntime({ scanTimeMs: 10 });
    rt.load(compile(EXAMPLES.find((e) => e.name === name)!));
    rt.run();
    const st = new Station(rng(7));
    for (let t = 0; t < 60; t += 0.01) {
      st.startPressed = t < 0.1;
      for (const [k, v] of Object.entries(st.readInputs())) rt.setInput(k, v);
      rt.scan();
      st.writeOutputs((n) => rt.getOutput(n));
      st.step(0.01);
    }
    expect(st.counts.reject).toBeGreaterThan(0);
    expect(st.counts.mistakes).toBe(0);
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
