/**
 * Physics-lite model of the sorting station, with no rendering.
 *
 * Boxes appear at the left end of a conveyor. A photo-eye and a colour sensor sit
 * above the belt at SENSOR_X; a pneumatic pusher next to them can shove a box off
 * the side into the reject bin. Boxes that reach the right end drop into the
 * "good" bin. About a third of the boxes are red (defective).
 *
 * Coordinates: metres; x runs along the belt, z across it (pusher on the -z side).
 */
import type { Value, VarDecl } from '../../plc';
import type { Challenge, Example, FaultDef, Machine } from '../machine';
import { SORTER_CHALLENGES } from './challenges';
import { SORTER_EXAMPLES } from './examples';
import { createSorterView } from './view';

export const BELT_START = -2.5;
export const BELT_END = 2.5;
export const BELT_HALF_WIDTH = 0.5;
export const BOX = 0.4;
export const BELT_SPEED = 0.5; // m/s
export const SENSOR_X = 1.0;
export const PUSHER_X = 1.0;
export const PUSHER_HALF_WIDTH = 0.25;
export const PUSHER_STROKE = 1.25; // retracted face sits at the belt edge
export const PUSHER_TIME = 0.4; // s for a full stroke
export const SPAWN_X = BELT_START + BOX / 2 + 0.05;
export const SPAWN_INTERVAL = 3; // s
export const RED_RATIO = 1 / 3;

/** The station's I/O list: what a PLC program can read and write. */
export const STATION_IO: VarDecl[] = [
  { name: 'Start', type: 'BOOL', scope: 'input' },
  { name: 'Stop', type: 'BOOL', scope: 'input' },
  { name: 'Sensor', type: 'BOOL', scope: 'input' },
  { name: 'RedBox', type: 'BOOL', scope: 'input' },
  { name: 'PusherOut', type: 'BOOL', scope: 'input' },
  { name: 'PusherIn', type: 'BOOL', scope: 'input' },
  { name: 'Conveyor', type: 'BOOL', scope: 'output' },
  { name: 'Pusher', type: 'BOOL', scope: 'output' },
  { name: 'LampGreen', type: 'BOOL', scope: 'output' },
  { name: 'LampRed', type: 'BOOL', scope: 'output' },
];

export const IO_DESCRIPTIONS: Record<string, string> = {
  Start: 'Start button (TRUE while pressed)',
  Stop: 'Stop button (TRUE while pressed)',
  Sensor: 'Photo-eye: a box is under the sensor',
  RedBox: 'Colour sensor: the box under the sensor is red',
  PusherOut: 'Pusher fully extended',
  PusherIn: 'Pusher fully retracted',
  Conveyor: 'Conveyor motor',
  Pusher: 'Pusher valve (extends while TRUE)',
  LampGreen: 'Green stack light',
  LampRed: 'Red stack light',
};

export type BoxState = 'belt' | 'pushed' | 'falling';

export interface Box {
  id: number;
  /** Must be rejected: a red box, or (vision line) a box with a label defect. */
  red: boolean;
  /** Vision line only: 0 = good label, 1 = missing, 2 = skewed, 3 = damaged. */
  defect?: number;
  x: number;
  z: number;
  /** Height above the belt surface; drops below 0 once off the belt. */
  y: number;
  vy: number;
  state: BoxState;
  /** Which bin it ends up in once it falls. */
  bin: 'good' | 'reject' | null;
}

export interface StationCounts {
  spawned: number;
  good: number;
  reject: number;
  /** Red boxes that reached the good bin, or green boxes rejected. */
  mistakes: number;
}

export class SorterModel implements Machine {
  readonly id: string = 'sorter';
  readonly name: string = 'Box sorter';
  readonly io: VarDecl[] = STATION_IO;
  readonly descriptions: Record<string, string> = IO_DESCRIPTIONS;
  readonly examples: Example[] = SORTER_EXAMPLES;
  readonly challenges: Challenge[] = SORTER_CHALLENGES as Challenge[];
  readonly faults: FaultDef[] = [
    { id: 'jam', label: 'Conveyor jammed', description: 'The motor is commanded but the belt does not move' },
    { id: 'eye-on', label: 'Photo-eye stuck ON', description: 'Sensor reads TRUE even with no box' },
    { id: 'eye-dead', label: 'Photo-eye dead', description: 'Sensor and RedBox always read FALSE' },
    { id: 'pusher-stuck', label: 'Pusher seized', description: 'The pusher valve opens but the pusher does not move' },
  ];
  readonly activeFaults = new Set<string>();
  boxes: Box[] = [];
  /** 0 = retracted, 1 = extended. */
  pusher = 0;
  conveyorOn = false;
  pusherCmd = false;
  lampGreen = false;
  lampRed = false;
  startPressed = false;
  stopPressed = false;
  counts: StationCounts = { spawned: 0, good: 0, reject: 0, mistakes: 0 };
  /** Every box that has landed in a bin, oldest first. */
  log: { id: number; red: boolean; defect?: number; bin: 'good' | 'reject' }[] = [];
  private nextId = 1;
  private spawnTimer = 0;

  constructor(protected readonly random: () => number = Math.random) {}

  /** True when the belt is actually moving (motor on and not jammed). */
  get beltMoving(): boolean {
    return this.conveyorOn && !this.activeFaults.has('jam');
  }

  reset(): void {
    this.activeFaults.clear();
    this.log = [];
    this.boxes = [];
    this.pusher = 0;
    this.counts = { spawned: 0, good: 0, reject: 0, mistakes: 0 };
    this.spawnTimer = 0;
  }

  /** Face of the pusher plate (z coordinate). */
  get pusherFace(): number {
    return -BELT_HALF_WIDTH - 0.02 + this.pusher * PUSHER_STROKE;
  }

  /** The box currently under the sensors, if any. */
  boxAtSensor(): Box | undefined {
    return this.boxes.find(
      (b) => b.state === 'belt' && Math.abs(b.x - SENSOR_X) < BOX / 2 && Math.abs(b.z) < BELT_HALF_WIDTH,
    );
  }

  /** Sensor values for the PLC's input image. */
  readInputs(): Record<string, Value> {
    const at = this.activeFaults.has('eye-dead') ? undefined : this.boxAtSensor();
    return {
      Start: this.startPressed,
      Stop: this.stopPressed,
      Sensor: !!at || this.activeFaults.has('eye-on'),
      RedBox: !!at && at.red,
      PusherOut: this.pusher >= 0.999,
      PusherIn: this.pusher <= 0.001,
    };
  }

  /** Apply the PLC's output image to the actuators. */
  writeOutputs(get: (name: string) => Value): void {
    this.conveyorOn = Boolean(get('Conveyor'));
    this.pusherCmd = Boolean(get('Pusher'));
    this.lampGreen = Boolean(get('LampGreen'));
    this.lampRed = Boolean(get('LampRed'));
  }

  step(dt: number, feederOn = true): void {
    // Pusher moves at constant speed towards its commanded end.
    const dir = this.pusherCmd ? 1 : -1;
    if (!this.activeFaults.has('pusher-stuck')) this.pusher = Math.min(1, Math.max(0, this.pusher + (dir * dt) / PUSHER_TIME));
    const face = this.pusherFace;

    // Pusher plate shoves any box it overlaps towards +z, holding it against the belt.
    for (const b of this.boxes) {
      if (b.state === 'falling') continue;
      const overlapX = Math.abs(b.x - PUSHER_X) < PUSHER_HALF_WIDTH + BOX / 2;
      if (overlapX && b.z - BOX / 2 < face && face > -BELT_HALF_WIDTH) {
        b.z = face + BOX / 2;
        b.state = 'pushed';
      }
    }

    // Belt carries boxes that are on it, keeping a queue (no overlapping boxes).
    if (this.beltMoving) {
      const onBelt = this.boxes.filter((b) => b.state === 'belt').sort((a, b) => b.x - a.x);
      let aheadX = Infinity;
      for (const b of onBelt) {
        b.x = Math.min(b.x + BELT_SPEED * dt, aheadX - BOX - 0.01);
        aheadX = b.x;
      }
    }

    // Boxes leave the belt: off the end (good bin) or off the side (reject bin).
    for (const b of this.boxes) {
      if (b.state !== 'falling' && b.x - BOX / 2 > BELT_END) this.drop(b, 'good');
      else if (b.state !== 'falling' && b.z - BOX / 2 > BELT_HALF_WIDTH - 0.05) this.drop(b, 'reject');
      // A box pushed only part-way stays where it is; once the pusher retracts it rides on.
      if (b.state === 'pushed' && b.z + BOX / 2 <= BELT_HALF_WIDTH && face < b.z - BOX / 2 - 0.01) b.state = 'belt';
    }

    // Falling boxes drop into their bin and are then counted and removed.
    for (const b of this.boxes) {
      if (b.state !== 'falling') continue;
      b.vy -= 9.81 * dt;
      b.y += b.vy * dt;
      if (b.bin === 'reject') b.z += 0.6 * dt;
      else b.x += BELT_SPEED * dt;
    }
    const landed = this.boxes.filter((b) => b.state === 'falling' && b.y < -0.7);
    for (const b of landed) {
      this.log.push({ id: b.id, red: b.red, defect: b.defect, bin: b.bin! });
      if (b.bin === 'good') this.counts.good++;
      else this.counts.reject++;
      if ((b.bin === 'good') === b.red) this.counts.mistakes++;
    }
    this.boxes = this.boxes.filter((b) => !landed.includes(b));

    // Feeder: a new box every few seconds, if there's room at the start of the belt.
    if (feederOn) {
      this.spawnTimer -= dt;
      const clear = !this.boxes.some((b) => b.state === 'belt' && b.x < SPAWN_X + BOX + 0.05);
      if (this.spawnTimer <= 0 && clear) {
        this.boxes.push({
          id: this.nextId++, ...this.newBoxKind(),
          x: SPAWN_X, z: 0, y: 0, vy: 0, state: 'belt', bin: null,
        });
        this.counts.spawned++;
        this.spawnTimer = SPAWN_INTERVAL;
      }
    }
  }

  press(input: string, pressed: boolean): void {
    if (input === 'Start') this.startPressed = pressed;
    if (input === 'Stop') this.stopPressed = pressed;
  }

  /** What kind of box the feeder makes next. Overridden by the vision line. */
  protected newBoxKind(): { red: boolean; defect?: number } {
    return { red: this.random() < RED_RATIO };
  }

  summary(): string {
    const c = this.counts;
    return `Good ${c.good}   Rejected ${c.reject}   Mistakes ${c.mistakes}`;
  }

  createView(container: HTMLElement) {
    return createSorterView(container, this);
  }

  private drop(b: Box, bin: 'good' | 'reject'): void {
    b.state = 'falling';
    b.bin = bin;
  }
}

