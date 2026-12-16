/** Drives one challenge attempt: keeps time and memo, stops at the first pass/fail. */
import type { Challenge, ChallengeStatus, Machine } from './machine';

export class ChallengeRun {
  t = 0;
  status: ChallengeStatus = { state: 'running' };
  private readonly memo: Record<string, number | boolean> = {};

  constructor(readonly machine: Machine, readonly challenge: Challenge) {
    machine.reset();
  }

  get done(): boolean {
    return this.status.state !== 'running';
  }

  /** Call once per simulation step, before reading the machine's inputs. */
  step(dt: number): ChallengeStatus {
    if (this.done) return this.status;
    this.t += dt;
    this.status = this.challenge.check(this.machine, this.t, this.memo);
    if (this.done) {
      this.machine.press('Start', false);
      this.machine.press('Stop', false);
    }
    return this.status;
  }
}
