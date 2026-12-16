/** Example programs shown in the Examples menu. */
import type { LadderProgram } from '../../plc';
import type { Example } from '../machine';

/** Run the belt and kick out red boxes. */
export const DEMO_ST = `(* Sorting station demo:
   Start/Stop run the conveyor, red boxes get pushed into the reject bin. *)
VAR
  Kick : TP;
END_VAR

Conveyor := (Start OR Conveyor) AND NOT Stop;
Kick(IN := Conveyor AND Sensor AND RedBox, PT := T#600ms);
Pusher := Kick.Q;
LampGreen := Conveyor;
LampRed := NOT Conveyor;
`;

const SORTER_LADDER: LadderProgram = {
  rungs: [
    {
      id: 'r1',
      comment: 'Start/Stop seal-in: the conveyor keeps running after Start is released',
      network: [
        { kind: 'parallel', id: 'p1', branches: [
          [{ kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' }],
          [{ kind: 'contact', id: 'c2', contact: 'NO', tag: 'Conveyor' }],
        ] },
        { kind: 'contact', id: 'c3', contact: 'NC', tag: 'Stop' },
      ],
      coils: [
        { id: 'o1', coil: 'OUT', tag: 'Conveyor' },
        { id: 'o2', coil: 'OUT', tag: 'LampGreen' },
        { id: 'o3', coil: 'NEG', tag: 'LampRed' },
      ],
    },
    {
      id: 'r2',
      comment: 'A red box under the sensor fires a 600 ms pusher stroke',
      network: [
        { kind: 'contact', id: 'c4', contact: 'NO', tag: 'Conveyor' },
        { kind: 'contact', id: 'c5', contact: 'NO', tag: 'Sensor' },
        { kind: 'contact', id: 'c6', contact: 'NO', tag: 'RedBox' },
        { kind: 'box', id: 'b1', fb: 'TP', instance: 'Kick', params: { PT: { value: 600 } } },
      ],
      coils: [{ id: 'o4', coil: 'OUT', tag: 'Pusher' }],
    },
  ],
};

const START_STOP_LADDER: LadderProgram = {
  rungs: [
    {
      id: 'r1',
      comment: 'Exercise: make the conveyor keep running after you let go of Start (hint: a parallel branch)',
      network: [
        { kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' },
        { kind: 'contact', id: 'c2', contact: 'NC', tag: 'Stop' },
      ],
      coils: [{ id: 'o1', coil: 'OUT', tag: 'Conveyor' }],
    },
  ],
};

const COUNTER_ST = `(* Count rejected boxes: after 3 rejects, stop the line and light red.
   Press Stop to reset the counter. *)
VAR
  Kick : TP;
  Rejects : CTU;
END_VAR

Rejects(CU := PusherOut, R := Stop, PV := 3);

Conveyor := (Start OR Conveyor) AND NOT Stop AND NOT Rejects.Q;
Kick(IN := Conveyor AND Sensor AND RedBox, PT := T#600ms);
Pusher := Kick.Q;
LampGreen := Conveyor;
LampRed := Rejects.Q;
`;

export const SORTER_EXAMPLES: Example[] = [
  { name: 'Sorter (ladder)', description: 'Run the belt, push red boxes off', lang: 'ladder', ladder: SORTER_LADDER },
  { name: 'Sorter (Structured Text)', description: 'Same sorter in ST', lang: 'st', st: DEMO_ST },
  { name: 'Start/Stop exercise (ladder)', description: 'Add a seal-in branch', lang: 'ladder', ladder: START_STOP_LADDER },
  { name: 'Reject counter (Structured Text)', description: 'CTU stops the line after 3 rejects', lang: 'st', st: COUNTER_ST },
  { name: 'Blank ladder', description: '', lang: 'ladder', ladder: { rungs: [{ id: 'r1', network: [], coils: [] }] } },
  { name: 'Blank Structured Text', description: '', lang: 'st', st: '(* Your program here *)\n' },
];
