/** What every simulated machine provides to the app. */
import type { LadderProgram, Value, VarDecl } from '../plc';

export interface Example {
  name: string;
  description: string;
  lang: 'ladder' | 'st';
  ladder?: LadderProgram;
  st?: string;
}

export interface FaultDef {
  id: string;
  label: string;
  description: string;
}

export type ChallengeStatus = { state: 'running'; message?: string } | { state: 'pass' | 'fail'; message: string };

/**
 * A task with an automatic check. The harness resets the machine, runs the user's
 * program, and calls `check` every frame with the simulated time since the start.
 */
export type Difficulty = 'beginner' | 'intermediate' | 'advanced';
export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  beginner: '★ Beginner',
  intermediate: '★★ Intermediate',
  advanced: '★★★ Advanced',
};

export interface Challenge<M extends Machine = Machine> {
  id: string;
  title: string;
  level: Difficulty;
  /** What the student has to make the program do. */
  task: string;
  hint?: string;
  /** Called every frame: press buttons, inject faults, then judge. */
  check(machine: M, t: number, memo: Record<string, number | boolean>): ChallengeStatus;
}

export interface MachineView {
  /** Sync meshes with the machine state and render; once per frame. */
  update(dt: number): void;
  dispose(): void;
}

export interface Machine {
  readonly id: string;
  readonly name: string;
  /** The machine's I/O list: what a PLC program can read and write. */
  readonly io: VarDecl[];
  readonly descriptions: Record<string, string>;
  readonly examples: Example[];
  readonly faults: FaultDef[];
  readonly challenges: Challenge[];
  /** Fault ids that are currently injected. */
  readonly activeFaults: Set<string>;
  readInputs(): Record<string, Value>;
  writeOutputs(get: (name: string) => Value): void;
  step(dt: number): void;
  reset(): void;
  /** Press or release a panel button by input name (used by the 3D view and ?autostart). */
  press(input: string, pressed: boolean): void;
  /** One-line status for the HUD. */
  summary(): string;
  createView(container: HTMLElement): MachineView;
}

/** Internal memory bits available to ladder programs (ST programs declare their own in VAR). */
export const MEMORY_BITS: VarDecl[] = Array.from({ length: 8 }, (_, i) => ({
  name: `M${i + 1}`, type: 'BOOL', scope: 'memory',
}));
