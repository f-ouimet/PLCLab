/**
 * Label-inspection line with a smart camera, like a packaging line in a real plant.
 *
 * The camera talks to the PLC over discrete I/O with the usual handshake:
 *   PLC  → CamTrigger (rising edge: take a picture)
 *   cam  → CamBusy while processing (~120 ms), then CamDone with the result
 *          CamPass (label OK) and CamCode (0 OK, 1 missing, 2 skewed, 3 damaged, 9 no part)
 * The result stays valid until the next trigger.
 */
import type { Value, VarDecl } from '../../plc';
import type { Challenge, Example, FaultDef } from '../machine';
import { BOX, SorterModel } from '../sorter/model';
import { VISION_CHALLENGES } from './challenges';
import { VISION_EXAMPLES } from './examples';
import { createVisionView } from './view';

export const CAM_X = -0.3; // camera and its trigger photo-eye, upstream of the pusher (x = 1.0)
export const CAM_FOV = 0.3; // box centre must be within ±0.3 m of CAM_X when triggered
export const CAM_PROCESS_TIME = 0.12; // s
export const DEFECT_RATIO = 0.35;
export const DEFECT_NAMES = ['OK', 'label missing', 'label skewed', 'label damaged'];

export const VISION_IO: VarDecl[] = [
  { name: 'Start', type: 'BOOL', scope: 'input' },
  { name: 'Stop', type: 'BOOL', scope: 'input' },
  { name: 'CamPE', type: 'BOOL', scope: 'input' },
  { name: 'CamBusy', type: 'BOOL', scope: 'input' },
  { name: 'CamDone', type: 'BOOL', scope: 'input' },
  { name: 'CamPass', type: 'BOOL', scope: 'input' },
  { name: 'Sensor', type: 'BOOL', scope: 'input' },
  { name: 'PusherOut', type: 'BOOL', scope: 'input' },
  { name: 'PusherIn', type: 'BOOL', scope: 'input' },
  { name: 'CamCode', type: 'INT', scope: 'input' },
  { name: 'Conveyor', type: 'BOOL', scope: 'output' },
  { name: 'CamTrigger', type: 'BOOL', scope: 'output' },
  { name: 'Pusher', type: 'BOOL', scope: 'output' },
  { name: 'LampGreen', type: 'BOOL', scope: 'output' },
  { name: 'LampRed', type: 'BOOL', scope: 'output' },
];

export const VISION_DESCRIPTIONS: Record<string, string> = {
  Start: 'Start button (TRUE while pressed)',
  Stop: 'Stop button (TRUE while pressed)',
  CamPE: 'Photo-eye at the camera: a box is in the camera view',
  CamBusy: 'Camera is processing a picture',
  CamDone: 'Camera result is valid (until the next trigger)',
  CamPass: 'Camera result: label OK (only valid with CamDone)',
  Sensor: 'Photo-eye at the pusher',
  PusherOut: 'Pusher fully extended',
  PusherIn: 'Pusher fully retracted',
  CamCode: 'Result code: 0 OK, 1 missing, 2 skewed, 3 damaged, 9 no part',
  Conveyor: 'Conveyor motor',
  CamTrigger: 'Camera trigger (rising edge takes a picture)',
  Pusher: 'Pusher valve (extends while TRUE)',
  LampGreen: 'Green stack light',
  LampRed: 'Red stack light',
};

export class VisionModel extends SorterModel {
  readonly id: string = 'vision';
  readonly name: string = 'Vision inspection';
  readonly io: VarDecl[] = VISION_IO;
  readonly descriptions: Record<string, string> = VISION_DESCRIPTIONS;
  readonly examples: Example[] = VISION_EXAMPLES;
  readonly challenges: Challenge[] = VISION_CHALLENGES as Challenge[];
  readonly faults: FaultDef[] = [
    { id: 'jam', label: 'Conveyor jammed', description: 'The motor is commanded but the belt does not move' },
    { id: 'cam-offline', label: 'Camera offline', description: 'The camera ignores triggers: no Busy, no Done' },
    { id: 'cam-dirty', label: 'Dirty lens', description: 'Every picture fails as "label damaged"' },
    { id: 'pusher-stuck', label: 'Pusher seized', description: 'The pusher valve opens but the pusher does not move' },
  ];

  camTrigger = false;
  camBusy = false;
  camDone = false;
  camPass = false;
  camCode = 0;
  /** Box id in the last picture, for the view's flash and the HUD. */
  lastInspected: number | null = null;
  inspections = 0;
  private prevTrigger = false;
  private busyLeft = 0;
  private pending: { pass: boolean; code: number } | null = null;
  flash = 0;

  reset(): void {
    super.reset();
    this.camBusy = this.camDone = this.camPass = false;
    this.camCode = 0;
    this.prevTrigger = false;
    this.pending = null;
    this.lastInspected = null;
    this.inspections = 0;
  }

  protected newBoxKind(): { red: boolean; defect: number } {
    const defect = this.random() < DEFECT_RATIO ? 1 + Math.floor(this.random() * 3) : 0;
    return { red: defect > 0, defect };
  }

  boxAtCamera() {
    return this.boxes.find((b) => b.state === 'belt' && Math.abs(b.x - CAM_X) < BOX / 2);
  }

  readInputs(): Record<string, Value> {
    const base = super.readInputs();
    delete base.RedBox;
    return {
      ...base,
      CamPE: !!this.boxAtCamera(),
      CamBusy: this.camBusy,
      CamDone: this.camDone,
      CamPass: this.camDone && this.camPass,
      CamCode: this.camDone ? this.camCode : 0,
    };
  }

  writeOutputs(get: (name: string) => Value): void {
    super.writeOutputs(get);
    this.camTrigger = Boolean(get('CamTrigger'));
  }

  step(dt: number): void {
    super.step(dt);
    this.flash = Math.max(0, this.flash - dt);
    const rising = this.camTrigger && !this.prevTrigger;
    this.prevTrigger = this.camTrigger;
    if (rising && !this.camBusy && !this.activeFaults.has('cam-offline')) {
      const box = this.boxes.find((b) => b.state === 'belt' && Math.abs(b.x - CAM_X) < CAM_FOV);
      let code = box ? box.defect ?? 0 : 9;
      if (box && this.activeFaults.has('cam-dirty')) code = 3;
      this.pending = { pass: code === 0, code };
      this.lastInspected = box?.id ?? null;
      this.camBusy = true;
      this.camDone = false;
      this.busyLeft = CAM_PROCESS_TIME;
      this.flash = 0.15;
    }
    if (this.camBusy) {
      this.busyLeft -= dt;
      if (this.busyLeft <= 0 && this.pending) {
        this.camBusy = false;
        this.camDone = true;
        this.camPass = this.pending.pass;
        this.camCode = this.pending.code;
        this.pending = null;
        this.inspections++;
      }
    }
  }

  summary(): string {
    const c = this.counts;
    const last = this.camDone ? (this.camPass ? 'PASS' : `FAIL (${this.camCode === 9 ? 'no part' : DEFECT_NAMES[this.camCode]})`) : this.camBusy ? 'busy…' : '-';
    return `Good ${c.good}   Rejected ${c.reject}   Mistakes ${c.mistakes}   Camera: ${last}`;
  }

  createView(container: HTMLElement) {
    return createVisionView(container, this);
  }
}
