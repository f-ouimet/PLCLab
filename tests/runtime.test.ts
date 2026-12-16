import { describe, expect, it } from 'vitest';
import { compileSt, PlcRuntime } from '../src/plc';
import { IO } from './helpers';

describe('PlcRuntime', () => {
  it('starts stopped and notifies listeners once per change', () => {
    const rt = new PlcRuntime();
    expect(rt.runState).toBe('STOPPED');
    const seen: string[] = [];
    rt.onStateChange((s) => seen.push(s));
    rt.run();
    rt.run();
    rt.stop();
    expect(seen).toEqual(['RUNNING', 'STOPPED']);
  });

  it('reads inputs only at the start of a scan (process image)', () => {
    const rt = new PlcRuntime();
    rt.load(compileSt('Motor := Start;', IO));
    rt.run();
    rt.setInput('Start', true);
    expect(rt.getOutput('Motor')).toBe(false);
    rt.scan();
    expect(rt.getOutput('Motor')).toBe(true);
  });

  it('tick() runs fixed-length scans and carries over leftover time', () => {
    const rt = new PlcRuntime({ scanTimeMs: 10 });
    rt.load(compileSt('', IO));
    rt.run();
    expect(rt.tick(25)).toBe(2);
    expect(rt.tick(5)).toBe(1);
    expect(rt.timeMs).toBe(30);
    expect(rt.tick(1_000_000)).toBe(100); // capped catch-up
  });

  it('turns outputs off on Stop', () => {
    const rt = new PlcRuntime();
    rt.load(compileSt('Motor := TRUE;', IO));
    rt.run();
    rt.scan();
    expect(rt.getOutput('Motor')).toBe(true);
    rt.stop();
    expect(rt.getOutput('Motor')).toBe(false);
    expect(rt.tick(100)).toBe(0);
  });

  it('faults with a message on a runtime error and makes outputs safe', () => {
    const rt = new PlcRuntime();
    rt.load(compileSt('VAR x : INT; END_VAR Motor := TRUE; x := 1 / 0;', IO));
    rt.run();
    rt.scan();
    expect(rt.runState).toBe('FAULT');
    expect(rt.lastError).toMatch(/Division by zero/);
    expect(rt.getOutput('Motor')).toBe(false);
  });

  it('cold-starts on Run: memory and timers reset', () => {
    const rt = new PlcRuntime();
    rt.load(compileSt('VAR n : INT; END_VAR n := n + 1; Count := n;', IO));
    rt.run(); rt.scan(); rt.scan();
    expect(rt.getOutput('Count')).toBe(2);
    rt.stop(); rt.run(); rt.scan();
    expect(rt.getOutput('Count')).toBe(1);
  });
});
