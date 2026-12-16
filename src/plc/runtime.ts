/** PLC run state. The real scan-cycle engine arrives in step 2. */
export type RunState = 'STOPPED' | 'RUNNING';

export class PlcRuntime {
  private state: RunState = 'STOPPED';
  private listeners: Array<(s: RunState) => void> = [];

  get runState(): RunState {
    return this.state;
  }

  run(): void {
    this.setState('RUNNING');
  }

  stop(): void {
    this.setState('STOPPED');
  }

  onStateChange(fn: (s: RunState) => void): void {
    this.listeners.push(fn);
  }

  private setState(s: RunState): void {
    if (s === this.state) return;
    this.state = s;
    for (const fn of this.listeners) fn(s);
  }
}
