/**
 * Ladder diagram data model.
 *
 * A rung is power flowing left to right through a network of elements, ending in one
 * or more outputs (coils) wired in parallel on the right rail.
 *
 *   |--[ Start ]--+--[/ Stop ]----------( Motor )--|
 *   |--[ Motor ]--+
 *
 * The left part is a `Network`: elements in series, where any element may itself be a
 * parallel branch of sub-networks.
 */
import type { FbType, Value } from '../ir';

export type ContactKind = 'NO' | 'NC' | 'P' | 'N';
export type CoilKind = 'OUT' | 'NEG' | 'SET' | 'RESET';

/** A box parameter is either a tag name or a constant (e.g. PT = 2000 ms). */
export type Operand = { tag: string } | { value: Value };

export interface ContactEl {
  kind: 'contact';
  id: string;
  contact: ContactKind;
  tag: string;
}

/** A timer, counter or edge box in series: power in drives IN/CU/CD/CLK, power out is Q. */
export interface BoxEl {
  kind: 'box';
  id: string;
  fb: FbType;
  instance: string;
  params: Record<string, Operand>;
  /** Box output pins copied to tags after the call, e.g. { OUT: 'FillValvePos' }. */
  outputs?: Record<string, string>;
}

export interface ParallelEl {
  kind: 'parallel';
  id: string;
  branches: Network[];
}

export type Element = ContactEl | BoxEl | ParallelEl;
export type Network = Element[];

export interface Coil {
  id: string;
  coil: CoilKind;
  tag: string;
}

export interface Rung {
  id: string;
  comment?: string;
  network: Network;
  coils: Coil[];
}

export interface LadderProgram {
  rungs: Rung[];
}

/** Which box pin is driven by rung power. */
export const BOX_POWER_PIN: Record<FbType, string> = {
  TON: 'IN', TOF: 'IN', TP: 'IN', CTU: 'CU', CTD: 'CD', R_TRIG: 'CLK', F_TRIG: 'CLK', PID: 'EN',
};
