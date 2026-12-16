/** What every simulated machine provides to the app. */
import type { LadderProgram, Value, VarDecl } from '../plc';

export interface Example {
  name: string;
  description: string;
  lang: 'ladder' | 'st';
  ladder?: LadderProgram;
  st?: string;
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
