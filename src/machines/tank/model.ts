/**
 * Water tank with a fill valve, a drain valve, a mixer and level sensors.
 * A small tap at the bottom is always slightly open, so the level slowly drops by itself.
 */
import type { Value, VarDecl } from '../../plc';
import type { FaultDef, Machine } from '../machine';
import { TANK_CHALLENGES } from './challenges';
import { TANK_EXAMPLES } from './examples';
import { createTankView } from './view';

export const CAPACITY = 1000; // litres
export const FILL_RATE = 50; // L/s with the fill valve open
export const DRAIN_RATE = 60; // L/s at full tank (falls with sqrt of level)
export const TAP_RATE = 4; // L/s, always flowing while there's water
export const DEMAND_RATE = 15; // L/s extra when the 'demand' fault is on
export const LOW_SWITCH = 0.2; // fraction of height
export const HIGH_SWITCH = 0.8;

export const TANK_IO: VarDecl[] = [
  { name: 'Start', type: 'BOOL', scope: 'input' },
  { name: 'Stop', type: 'BOOL', scope: 'input' },
  { name: 'LevelLow', type: 'BOOL', scope: 'input' },
  { name: 'LevelHigh', type: 'BOOL', scope: 'input' },
  { name: 'Level', type: 'INT', scope: 'input' },
  { name: 'FillValve', type: 'BOOL', scope: 'output' },
  { name: 'DrainValve', type: 'BOOL', scope: 'output' },
  { name: 'Mixer', type: 'BOOL', scope: 'output' },
  { name: 'FillValvePos', type: 'INT', scope: 'output' },
  { name: 'LampGreen', type: 'BOOL', scope: 'output' },
  { name: 'LampRed', type: 'BOOL', scope: 'output' },
];

export const TANK_DESCRIPTIONS: Record<string, string> = {
  Start: 'Start button (TRUE while pressed)',
  Stop: 'Stop button (TRUE while pressed)',
  LevelLow: 'Low level switch: water is above 20 %',
  LevelHigh: 'High level switch: water is above 80 %',
  Level: 'Level transmitter: 0–100 %',
  FillValve: 'Inlet valve, fully open (50 L/s)',
  FillValvePos: 'Inlet valve position 0–100 % (for PID control)',
  DrainValve: 'Drain valve',
  Mixer: 'Mixer motor (must not run dry, below 20 %)',
  LampGreen: 'Green stack light',
  LampRed: 'Red stack light',
};

export class TankModel implements Machine {
  readonly id = 'tank';
  readonly name = 'Water tank';
  readonly io = TANK_IO;
  readonly descriptions = TANK_DESCRIPTIONS;
  readonly examples = TANK_EXAMPLES;
  readonly challenges = TANK_CHALLENGES;
  readonly faults: FaultDef[] = [
    { id: 'fill-stuck', label: 'Fill valve stuck closed', description: 'The valve is commanded open but no water flows' },
    { id: 'drain-stuck', label: 'Drain valve stuck open', description: 'Water drains even when the valve is commanded closed' },
    { id: 'low-dead', label: 'Low level switch dead', description: 'LevelLow always reads FALSE' },
    { id: 'demand', label: 'Extra demand', description: 'Downstream draws an extra 15 L/s (a disturbance for PID)' },
    { id: 'level-frozen', label: 'Level transmitter frozen', description: 'Level keeps reporting the value it had when the fault started' },
  ];
  readonly activeFaults = new Set<string>();
  private frozenLevel: number | null = null;

  /** Litres in the tank. */
  volume = 0;
  fillOn = false;
  /** Commanded inlet position, 0..100 %. */
  fillPos = 0;
  drainOn = false;
  mixerOn = false;
  lampGreen = false;
  lampRed = false;
  startPressed = false;
  stopPressed = false;
  /** Mixer blade angle, for the view. */
  mixerAngle = 0;
  stats = { batches: 0, spilled: 0, dryMixSeconds: 0 };
  private wasFull = false;

  get level(): number {
    return this.volume / CAPACITY;
  }

  /** Inlet opening actually achieved, 0..1 (FillValve = fully open, else FillValvePos). */
  get inletFraction(): number {
    if (this.activeFaults.has('fill-stuck')) return 0;
    return this.fillOn ? 1 : Math.min(1, Math.max(0, this.fillPos / 100));
  }

  /** Water actually flowing in (after faults). */
  get inflowing(): boolean {
    return this.inletFraction > 0;
  }

  get draining(): boolean {
    return this.drainOn || this.activeFaults.has('drain-stuck');
  }

  reset(): void {
    this.activeFaults.clear();
    this.frozenLevel = null;
    this.volume = 0;
    this.mixerAngle = 0;
    this.stats = { batches: 0, spilled: 0, dryMixSeconds: 0 };
    this.wasFull = false;
  }

  readInputs(): Record<string, Value> {
    return {
      Start: this.startPressed,
      Stop: this.stopPressed,
      LevelLow: this.level >= LOW_SWITCH && !this.activeFaults.has('low-dead'),
      LevelHigh: this.level >= HIGH_SWITCH,
      Level: this.levelReading(),
    };
  }

  writeOutputs(get: (name: string) => Value): void {
    this.fillOn = Boolean(get('FillValve'));
    this.fillPos = Number(get('FillValvePos'));
    this.drainOn = Boolean(get('DrainValve'));
    this.mixerOn = Boolean(get('Mixer'));
    this.lampGreen = Boolean(get('LampGreen'));
    this.lampRed = Boolean(get('LampRed'));
  }

  private levelReading(): number {
    const now = Math.round(this.level * 100);
    if (!this.activeFaults.has('level-frozen')) {
      this.frozenLevel = null;
      return now;
    }
    this.frozenLevel ??= now;
    return this.frozenLevel;
  }

  /** Current outflow through the drain valve, L/s (for the view's water stream). */
  get drainFlow(): number {
    return this.draining ? DRAIN_RATE * Math.sqrt(Math.max(this.level, 0)) : 0;
  }

  step(dt: number): void {
    let v = this.volume;
    v += FILL_RATE * this.inletFraction * dt;
    if (this.activeFaults.has('demand') && v > 0) v -= DEMAND_RATE * dt;
    v -= (this.drainFlow + (v > 0 ? TAP_RATE : 0)) * dt;
    if (v > CAPACITY) {
      this.stats.spilled += v - CAPACITY;
      v = CAPACITY;
    }
    this.volume = Math.max(0, v);

    if (this.mixerOn) {
      this.mixerAngle += dt * 8;
      if (this.level < LOW_SWITCH) this.stats.dryMixSeconds += dt;
    }

    if (this.level >= HIGH_SWITCH) this.wasFull = true;
    if (this.wasFull && this.level < 0.05) {
      this.wasFull = false;
      this.stats.batches++;
    }
  }

  press(input: string, pressed: boolean): void {
    if (input === 'Start') this.startPressed = pressed;
    if (input === 'Stop') this.stopPressed = pressed;
  }

  summary(): string {
    const s = this.stats;
    return `Level ${Math.round(this.level * 100)}%   Batches ${s.batches}   Spilled ${Math.round(s.spilled)} L   Dry mixing ${s.dryMixSeconds.toFixed(1)} s`;
  }

  createView(container: HTMLElement) {
    return createTankView(container, this);
  }
}
