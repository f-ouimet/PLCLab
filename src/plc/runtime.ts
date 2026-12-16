/**
 * The PLC: runs a compiled program in a classic scan cycle.
 *
 *   1. copy the input image (set by the 3D machine) into memory
 *   2. execute the program once, top to bottom
 *   3. copy outputs into the output image (read by the 3D machine)
 *
 * Time is virtual: each scan advances the PLC clock by exactly `scanTimeMs`,
 * so timers behave the same on a fast or slow computer, and in tests.
 */
import { execute, Memory, PlcRuntimeError } from './interpreter';
import type { Program, Value } from './ir';

export type RunState = 'STOPPED' | 'RUNNING' | 'FAULT';

const EMPTY: Program = { vars: [], fbs: [], body: [] };
/** Don't try to catch up more than this many scans after the tab was in the background. */
const MAX_SCANS_PER_TICK = 100;

export class PlcRuntime {
  readonly scanTimeMs: number;
  private state: RunState = 'STOPPED';
  private listeners: Array<(s: RunState) => void> = [];
  private program: Program = EMPTY;
  private mem = new Memory(EMPTY);
  private readonly inputImage = new Map<string, Value>();
  private readonly outputImage = new Map<string, Value>();
  private clockMs = 0;
  private pendingMs = 0;
  private error: string | null = null;
  private scans = 0;

  constructor(opts: { scanTimeMs?: number } = {}) {
    this.scanTimeMs = opts.scanTimeMs ?? 10;
  }

  get runState(): RunState { return this.state; }
  get lastError(): string | null { return this.error; }
  get scanCount(): number { return this.scans; }
  /** PLC clock in ms since the last Run. */
  get timeMs(): number { return this.clockMs; }

  /** Load a compiled program. Stops the PLC if it is running. */
  load(program: Program): void {
    this.stop();
    this.program = program;
    this.reset();
  }

  run(): void {
    if (this.state === 'RUNNING') return;
    this.reset();
    this.setState('RUNNING');
  }

  stop(): void {
    if (this.state === 'STOPPED') return;
    this.setState('STOPPED');
    this.clearOutputs();
  }

  onStateChange(fn: (s: RunState) => void): void {
    this.listeners.push(fn);
  }

  /** Set a physical input (sensor, button). Read by the next scan. */
  setInput(name: string, v: Value): void {
    this.inputImage.set(name.toUpperCase(), v);
  }

  /** Read a physical output (motor, valve, lamp) as of the last scan. */
  getOutput(name: string): Value {
    return this.outputImage.get(name.toUpperCase()) ?? false;
  }

  /** Read any variable, including internal ones (for watch tables and ladder power flow). */
  peek(name: string): Value | undefined {
    return this.mem.has(name) ? this.mem.get(name) : undefined;
  }

  /** Read a function block pin, e.g. peekFb('T1', 'ET'). */
  peekFb(instance: string, pin: string): Value | undefined {
    const fb = this.mem.fbs.get(instance.toUpperCase());
    return fb?.pins[pin.toUpperCase()];
  }

  /** Advance real time; runs as many fixed-length scans as fit. Returns scans executed. */
  tick(elapsedMs: number): number {
    if (this.state !== 'RUNNING') return 0;
    this.pendingMs = Math.min(this.pendingMs + elapsedMs, MAX_SCANS_PER_TICK * this.scanTimeMs);
    let n = 0;
    while (this.pendingMs >= this.scanTimeMs && this.state === 'RUNNING') {
      this.pendingMs -= this.scanTimeMs;
      this.scan();
      n++;
    }
    return n;
  }

  /** Run exactly one scan (used by tick and by tests). */
  scan(): void {
    if (this.state !== 'RUNNING') return;
    this.clockMs += this.scanTimeMs;
    try {
      for (const v of this.program.vars) {
        if (v.scope === 'input') this.mem.set(v.name, this.inputImage.get(v.name.toUpperCase()) ?? false);
      }
      execute(this.program.body, this.mem, this.clockMs);
      for (const v of this.program.vars) {
        if (v.scope === 'output') this.outputImage.set(v.name.toUpperCase(), this.mem.get(v.name));
      }
      this.scans++;
    } catch (e) {
      if (!(e instanceof PlcRuntimeError)) throw e;
      this.error = e.message;
      this.setState('FAULT');
      this.clearOutputs();
    }
  }

  private reset(): void {
    this.mem = new Memory(this.program);
    this.clockMs = 0;
    this.pendingMs = 0;
    this.scans = 0;
    this.error = null;
    this.clearOutputs();
  }

  /** Safe state: every output off. */
  private clearOutputs(): void {
    this.outputImage.clear();
    for (const v of this.program.vars) {
      if (v.scope === 'output') this.outputImage.set(v.name.toUpperCase(), v.type === 'BOOL' ? false : 0);
    }
  }

  private setState(s: RunState): void {
    if (s === this.state) return;
    this.state = s;
    for (const fn of this.listeners) fn(s);
  }
}
