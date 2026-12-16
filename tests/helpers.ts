import type { VarDecl } from '../src/plc';

/** A tiny machine: two buttons, a sensor, a motor and a lamp. */
export const IO: VarDecl[] = [
  { name: 'Start', type: 'BOOL', scope: 'input' },
  { name: 'Stop', type: 'BOOL', scope: 'input' },
  { name: 'Sensor', type: 'BOOL', scope: 'input' },
  { name: 'Motor', type: 'BOOL', scope: 'output' },
  { name: 'Lamp', type: 'BOOL', scope: 'output' },
  { name: 'Count', type: 'INT', scope: 'output' },
];
