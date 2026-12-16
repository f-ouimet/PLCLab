/**
 * How a machine's I/O appears to an external PLC over Modbus TCP.
 *
 *   BOOL inputs  (sensors, buttons) → discrete inputs 0, 1, 2…   (PLC reads)
 *   INT  inputs  (analog values)    → input registers 0, 1, 2…   (PLC reads)
 *   BOOL outputs (motors, valves)   → coils 0, 1, 2…             (PLC writes)
 *   INT  outputs                    → holding registers 0, 1, 2… (PLC writes)
 *   HMI commands                    → coils 100 (Start), 101 (Stop), for Ignition buttons
 */
import type { VarDecl } from '../plc';

export type ModbusTable = 'di' | 'ir' | 'coil' | 'hr';

export interface MapEntry {
  name: string;
  table: ModbusTable;
  /** Zero-based Modbus address, as on the wire. */
  addr: number;
  dir: 'input' | 'output' | 'command';
}

export const REMOTE_COMMAND_BASE = 100;

export function buildIoMap(io: VarDecl[]): MapEntry[] {
  const next: Record<ModbusTable, number> = { di: 0, ir: 0, coil: 0, hr: 0 };
  const out: MapEntry[] = [];
  for (const v of io) {
    if (v.scope === 'memory') continue;
    const table: ModbusTable = v.scope === 'input' ? (v.type === 'BOOL' ? 'di' : 'ir') : v.type === 'BOOL' ? 'coil' : 'hr';
    out.push({ name: v.name, table, addr: next[table]++, dir: v.scope });
  }
  const buttons = io.filter((v) => v.scope === 'input' && (v.name === 'Start' || v.name === 'Stop'));
  buttons.forEach((v, i) => out.push({ name: v.name, table: 'coil', addr: REMOTE_COMMAND_BASE + i, dir: 'command' }));
  return out;
}

/** OpenPLC address when the bridge is added as a "Generic Modbus TCP Device" slave starting at address 0. */
export function openPlcAddress(e: MapEntry): string {
  switch (e.table) {
    case 'di': return `%IX${100 + (e.addr >> 3)}.${e.addr & 7}`;
    case 'coil': return e.dir === 'command' ? '(HMI only)' : `%QX${100 + (e.addr >> 3)}.${e.addr & 7}`;
    case 'ir': return `%IW${100 + e.addr}`;
    case 'hr': return `%QW${100 + e.addr}`;
  }
}

/** Ignition OPC item path, with the device's default one-based addressing. */
export function ignitionPath(e: MapEntry, device = 'PLCLab'): string {
  const prefix = { di: 'DI', ir: 'IR', coil: 'C', hr: 'HR' }[e.table];
  return `[${device}]${prefix}${e.addr + 1}`;
}

/** Classic 5-digit Modbus reference (00001 coils, 10001 DI, 30001 IR, 40001 HR). */
export function modbusRef(e: MapEntry): string {
  const base = { coil: 0, di: 10000, ir: 30000, hr: 40000 }[e.table];
  return String(base + e.addr + 1).padStart(5, '0');
}
