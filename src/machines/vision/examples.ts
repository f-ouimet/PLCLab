/** Example programs for the vision inspection line. */
import type { LadderProgram } from '../../plc';
import type { Example } from '../machine';

export const VISION_ST = `(* Label inspection with a smart camera.
   1. A box reaches the camera photo-eye  -> send a short trigger pulse
   2. The camera answers with CamDone + CamPass -> remember failed boxes
   3. The box reaches the pusher photo-eye -> kick it out if it failed
   The camera is closer to the pusher than the gap between boxes, so one
   "RejectNext" bit is enough. Longer lines need a shift register / FIFO. *)
VAR
  Running : BOOL;
  Trig : TP;
  ResultEdge : R_TRIG;
  AtPusher : R_TRIG;
  Kick : TP;
  RejectNext : BOOL;
END_VAR

Running := (Start OR Running) AND NOT Stop;
Conveyor := Running;

Trig(IN := Running AND CamPE, PT := T#50ms);
CamTrigger := Trig.Q;

ResultEdge(CLK := CamDone);
IF ResultEdge.Q AND NOT CamPass THEN
  RejectNext := TRUE;
END_IF;

AtPusher(CLK := Sensor);
Kick(IN := AtPusher.Q AND RejectNext, PT := T#600ms);
IF AtPusher.Q THEN
  RejectNext := FALSE;  (* this box is handled; the bit is free for the next one *)
END_IF;
Pusher := Kick.Q;

LampGreen := Running;
LampRed := NOT Running;
`;

const VISION_LADDER: LadderProgram = {
  rungs: [
    { id: 'r1', comment: 'Start/Stop seal-in runs the conveyor',
      network: [
        { kind: 'parallel', id: 'p1', branches: [
          [{ kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' }],
          [{ kind: 'contact', id: 'c2', contact: 'NO', tag: 'Conveyor' }],
        ] },
        { kind: 'contact', id: 'c3', contact: 'NC', tag: 'Stop' },
      ],
      coils: [{ id: 'o1', coil: 'OUT', tag: 'Conveyor' }, { id: 'o2', coil: 'OUT', tag: 'LampGreen' }, { id: 'o3', coil: 'NEG', tag: 'LampRed' }] },
    { id: 'r2', comment: 'Box at the camera: 50 ms trigger pulse',
      network: [
        { kind: 'contact', id: 'c4', contact: 'NO', tag: 'Conveyor' },
        { kind: 'contact', id: 'c5', contact: 'NO', tag: 'CamPE' },
        { kind: 'box', id: 'b1', fb: 'TP', instance: 'Trig', params: { PT: { value: 50 } } },
      ],
      coils: [{ id: 'o4', coil: 'OUT', tag: 'CamTrigger' }] },
    { id: 'r3', comment: 'Result arrives and the label failed: remember to reject this box (M1)',
      network: [
        { kind: 'contact', id: 'c6', contact: 'P', tag: 'CamDone' },
        { kind: 'contact', id: 'c7', contact: 'NC', tag: 'CamPass' },
      ],
      coils: [{ id: 'o5', coil: 'SET', tag: 'M1' }] },
    { id: 'r4', comment: 'Box reaches the pusher and M1 is set: 600 ms kick',
      network: [
        { kind: 'contact', id: 'c8', contact: 'P', tag: 'Sensor' },
        { kind: 'contact', id: 'c9', contact: 'NO', tag: 'M1' },
        { kind: 'box', id: 'b2', fb: 'TP', instance: 'Kick', params: { PT: { value: 600 } } },
      ],
      coils: [{ id: 'o6', coil: 'OUT', tag: 'Pusher' }] },
    { id: 'r5', comment: 'The box at the pusher is handled: clear M1 for the next box',
      network: [{ kind: 'contact', id: 'c10', contact: 'P', tag: 'Sensor' }],
      coils: [{ id: 'o7', coil: 'RESET', tag: 'M1' }] },
  ],
};

export const VISION_EXAMPLES: Example[] = [
  { name: 'Label inspection (ladder)', description: 'Trigger, read result, reject', lang: 'ladder', ladder: VISION_LADDER },
  { name: 'Label inspection (Structured Text)', description: 'Same in ST', lang: 'st', st: VISION_ST },
  { name: 'Blank ladder', description: '', lang: 'ladder', ladder: { rungs: [{ id: 'r1', network: [], coils: [] }] } },
  { name: 'Blank Structured Text', description: '', lang: 'st', st: '(* Your program here *)\n' },
];
