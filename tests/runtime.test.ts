import { describe, expect, it } from 'vitest';
import { PlcRuntime } from '../src/plc/runtime';

describe('PlcRuntime run/stop', () => {
  it('starts stopped', () => {
    expect(new PlcRuntime().runState).toBe('STOPPED');
  });

  it('switches state and notifies listeners once per change', () => {
    const rt = new PlcRuntime();
    const seen: string[] = [];
    rt.onStateChange((s) => seen.push(s));
    rt.run();
    rt.run();
    rt.stop();
    expect(seen).toEqual(['RUNNING', 'STOPPED']);
  });
});
