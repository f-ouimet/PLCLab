/** Small helpers shared by the challenge definitions. */
import type { ChallengeStatus, Machine } from './machine';

/** Hold a panel button down between `from` and `to` seconds. */
export function pressBetween(m: Machine, t: number, input: 'Start' | 'Stop', from: number, to: number): void {
  m.press(input, t >= from && t < to);
}

export const running = (message?: string): ChallengeStatus => ({ state: 'running', message });
export const pass = (message: string): ChallengeStatus => ({ state: 'pass', message });
export const fail = (message: string): ChallengeStatus => ({ state: 'fail', message });
