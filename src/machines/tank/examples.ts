/** Example programs for the water tank. */
import type { LadderProgram } from '../../plc';
import type { Example } from '../machine';

const LEVEL_LADDER: LadderProgram = {
  rungs: [
    {
      id: 'r1',
      comment: 'Start/Stop: M1 remembers that the system is running',
      network: [
        { kind: 'parallel', id: 'p1', branches: [
          [{ kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' }],
          [{ kind: 'contact', id: 'c2', contact: 'NO', tag: 'M1' }],
        ] },
        { kind: 'contact', id: 'c3', contact: 'NC', tag: 'Stop' },
      ],
      coils: [
        { id: 'o1', coil: 'OUT', tag: 'M1' },
        { id: 'o2', coil: 'OUT', tag: 'LampGreen' },
        { id: 'o3', coil: 'NEG', tag: 'LampRed' },
      ],
    },
    {
      id: 'r2',
      comment: 'Fill when the level drops below the low switch, keep filling until the high switch',
      network: [
        { kind: 'contact', id: 'c4', contact: 'NO', tag: 'M1' },
        { kind: 'parallel', id: 'p2', branches: [
          [{ kind: 'contact', id: 'c5', contact: 'NC', tag: 'LevelLow' }],
          [{ kind: 'contact', id: 'c6', contact: 'NO', tag: 'FillValve' }],
        ] },
        { kind: 'contact', id: 'c7', contact: 'NC', tag: 'LevelHigh' },
      ],
      coils: [{ id: 'o4', coil: 'OUT', tag: 'FillValve' }],
    },
  ],
};

const LEVEL_ST = `(* Keep the level between 30 % and 90 % using the level transmitter. *)
VAR
  Running : BOOL;
END_VAR

Running := (Start OR Running) AND NOT Stop;
FillValve := Running AND (Level < 30 OR FillValve) AND Level < 90;
LampGreen := Running;
LampRed := NOT Running;
`;

export const BATCH_ST = `(* Batch process: fill to the high switch, mix for 5 s, drain, repeat.
   State: 0 = idle, 1 = filling, 2 = mixing, 3 = draining *)
VAR
  Running : BOOL;
  State : INT;
  MixTimer : TON;
END_VAR

Running := (Start OR Running) AND NOT Stop;

IF NOT Running THEN
  State := 0;
ELSIF State = 0 THEN
  State := 1;
ELSIF State = 1 AND LevelHigh THEN
  State := 2;
ELSIF State = 2 AND MixTimer.Q THEN
  State := 3;
ELSIF State = 3 AND Level <= 2 THEN
  State := 1;
END_IF;

MixTimer(IN := State = 2, PT := T#5s);
FillValve := State = 1;
Mixer := State = 2;
DrainValve := State = 3;
LampGreen := Running;
LampRed := NOT Running;
`;

const OVERFLOW_EXERCISE = `(* Exercise: this program overflows the tank!
   1. Stop filling at the high level switch.
   2. Light the red lamp whenever the level is above 95 %. *)
VAR
  Running : BOOL;
END_VAR

Running := (Start OR Running) AND NOT Stop;
FillValve := Running;
LampGreen := Running;
`;

export const PID_ST = `(* PID level control: hold the tank at 60 % with the adjustable inlet valve.
   Try other KP / TI values, and switch on the "Extra demand" fault to disturb it. *)
VAR
  Running : BOOL;
  LevelCtrl : PID;
END_VAR

Running := (Start OR Running) AND NOT Stop;
LevelCtrl(EN := Running, SP := 60, PV := Level, KP := 10, TI := T#15s);
FillValvePos := LevelCtrl.OUT;
LampGreen := Running;
LampRed := NOT Running;
`;

const PID_LADDER: LadderProgram = {
  rungs: [
    {
      id: 'r1',
      comment: 'Start/Stop: M1 remembers that the system is running',
      network: [
        { kind: 'parallel', id: 'p1', branches: [
          [{ kind: 'contact', id: 'c1', contact: 'NO', tag: 'Start' }],
          [{ kind: 'contact', id: 'c2', contact: 'NO', tag: 'M1' }],
        ] },
        { kind: 'contact', id: 'c3', contact: 'NC', tag: 'Stop' },
      ],
      coils: [
        { id: 'o1', coil: 'OUT', tag: 'M1' },
        { id: 'o2', coil: 'OUT', tag: 'LampGreen' },
        { id: 'o3', coil: 'NEG', tag: 'LampRed' },
      ],
    },
    {
      id: 'r2',
      comment: 'PID holds Level at the 60 % setpoint by moving the inlet valve (OUT → FillValvePos)',
      network: [
        { kind: 'contact', id: 'c4', contact: 'NO', tag: 'M1' },
        { kind: 'box', id: 'b1', fb: 'PID', instance: 'LevelCtrl',
          params: { SP: { value: 60 }, PV: { tag: 'Level' }, KP: { value: 10 }, TI: { value: 15000 } },
          outputs: { OUT: 'FillValvePos' } },
      ],
      coils: [],
    },
  ],
};

export const TANK_EXAMPLES: Example[] = [
  { name: 'Level control (ladder)', description: 'Fill between the low and high switches', lang: 'ladder', ladder: LEVEL_LADDER },
  { name: 'Level control (Structured Text)', description: 'Use the 0–100 % level reading', lang: 'st', st: LEVEL_ST },
  { name: 'PID level control (ladder)', description: 'PID box drives the valve position', lang: 'ladder', ladder: PID_LADDER },
  { name: 'PID level control (Structured Text)', description: 'Tune KP and TI', lang: 'st', st: PID_ST },
  { name: 'Batch mixer (Structured Text)', description: 'Fill, mix 5 s, drain, repeat', lang: 'st', st: BATCH_ST },
  { name: 'Overflow exercise (Structured Text)', description: 'Fix a program that spills', lang: 'st', st: OVERFLOW_EXERCISE },
  { name: 'Blank ladder', description: '', lang: 'ladder', ladder: { rungs: [{ id: 'r1', network: [], coils: [] }] } },
  { name: 'Blank Structured Text', description: '', lang: 'st', st: '(* Your program here *)\n' },
];
