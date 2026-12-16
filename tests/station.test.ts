import { describe, expect, it } from 'vitest';
import { compileSt, PlcRuntime } from '../src/plc';
import { SorterModel as Station, STATION_IO } from '../src/machines/sorter/model';
import { DEMO_ST } from '../src/machines/sorter/examples';

/** Seeded PRNG so box colours are repeatable. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

function simulate(src: string, seconds: number, seed = 1) {
  const rt = new PlcRuntime({ scanTimeMs: 10 });
  rt.load(compileSt(src, STATION_IO));
  rt.run();
  const st = new Station(rng(seed));
  const dt = 0.01;
  for (let t = 0; t < seconds; t += dt) {
    st.startPressed = t < 0.1; // press Start briefly
    for (const [k, v] of Object.entries(st.readInputs())) rt.setInput(k, v);
    rt.scan();
    st.writeOutputs((n) => rt.getOutput(n));
    st.step(dt);
  }
  return st;
}

describe('Sorting station', () => {
  it('the demo program sorts every box correctly', () => {
    const st = simulate(DEMO_ST, 60);
    expect(st.counts.good + st.counts.reject).toBeGreaterThan(10);
    expect(st.counts.reject).toBeGreaterThan(0);
    expect(st.counts.mistakes).toBe(0);
  });

  it('without the pusher, red boxes end up in the good bin', () => {
    const st = simulate('Conveyor := TRUE;', 60);
    expect(st.counts.reject).toBe(0);
    expect(st.counts.mistakes).toBeGreaterThan(0);
  });

  it('boxes queue up instead of overlapping when the belt is stopped', () => {
    const st = new Station(() => 0.9);
    for (let i = 0; i < 2000; i++) st.step(0.01);
    expect(st.boxes.length).toBe(1);
  });

  it('reports pusher limit switches', () => {
    const st = new Station();
    expect(st.readInputs().PusherIn).toBe(true);
    st.pusherCmd = true;
    for (let i = 0; i < 50; i++) st.step(0.01, false);
    expect(st.readInputs()).toMatchObject({ PusherOut: true, PusherIn: false });
  });
});
