/**
 * FPGA boards PLCLab can export to.
 *
 * Pin sources (checked December 2026):
 *  - Tang Nano 9K: LiteX board file
 *    https://github.com/litex-hub/litex-boards/blob/master/litex_boards/platforms/sipeed_tang_nano_9k.py
 *    and Apicula's example constraints
 *    https://github.com/YosysHQ/apicula/blob/master/examples/tangnano9k.cst
 *  - iCE40-HX8K Breakout: Project IceStorm's example
 *    https://github.com/YosysHQ/icestorm/blob/master/examples/hx8kboard/hx8kboard.pcf
 *    and nextpnr-bench (LED reference designators)
 *    https://github.com/YosysHQ/nextpnr-bench/blob/master/ice40/design01-hx8k.pcf
 *    The list of usable CT256 balls comes from IceStorm's chip database (icebox.pinloc_db['8k-ct256']).
 */

export type PinKind = 'led' | 'button' | 'gpio';

export interface BoardPin {
  /** Package pin: a number on the Tang Nano, a ball like "B5" on the iCE40. */
  loc: string;
  /** Short label shown on the board drawing. */
  label: string;
  kind: PinKind;
  /** LED lights / button reads pressed when the pin is LOW. */
  activeLow?: boolean;
  /** Gowin IO standard; the bank voltage decides it. */
  ioType?: string;
  /** Position in the drawing, in board units (see Board.size). */
  x: number;
  y: number;
}

export interface Board {
  id: 'tangnano9k' | 'ice40hx8k';
  name: string;
  fpga: string;
  /** Board outline in drawing units. */
  size: { w: number; h: number };
  clock: { loc: string; hz: number; ioType?: string };
  pins: BoardPin[];
  constraintFile: string;
  /** Where a pin may be used but is not drawn as LED/button/header. */
  note: string;
  /** Extra clickable pins shown in a ball-grid view (iCE40 only). */
  ballGrid?: { rows: string[]; cols: number; usable: string[]; reserved: Record<string, string> };
}

// ---------- Sipeed Tang Nano 9K ----------
// Header pin order from LiteX's _connectors (J6 and J7). "-" are power/ground and are skipped.
const J6 = '38 37 36 39 25 26 27 28 29 30 33 34 40 35 41 42 51 53 54 55 56 57 68 69'.split(' ');
const J7 = '63 86 85 84 83 82 81 80 79 77 76 75 74 73 72 71 70 - 48 49 31 32 - -'.split(' ');

const tangHeader = (pins: string[], y: number): BoardPin[] =>
  pins.flatMap((loc, i) => (loc === '-' ? [] : [{ loc, label: loc, kind: 'gpio' as const, ioType: 'LVCMOS33', x: 40 + i * 25, y }]));

export const TANG_NANO_9K: Board = {
  id: 'tangnano9k',
  name: 'Sipeed Tang Nano 9K',
  fpga: 'Gowin GW1NR-LV9QN88PC6/I5',
  size: { w: 680, h: 300 },
  clock: { loc: '52', hz: 27_000_000, ioType: 'LVCMOS33' },
  pins: [
    ...tangHeader(J6, 20),
    ...tangHeader(J7, 280),
    ...['10', '11', '13', '14', '15', '16'].map((loc, i): BoardPin => ({
      loc, label: `LED${i}`, kind: 'led', activeLow: true, ioType: 'LVCMOS18', x: 400 + i * 32, y: 165,
    })),
    { loc: '4', label: 'S1', kind: 'button', activeLow: true, ioType: 'LVCMOS18', x: 120, y: 195 },
    { loc: '3', label: 'S2', kind: 'button', activeLow: true, ioType: 'LVCMOS18', x: 120, y: 105 },
  ],
  constraintFile: 'tangnano9k.cst',
  note: 'Header pins are labelled with their FPGA pin number, as printed next to the header on the board. They are 3.3 V.',
};

// ---------- Lattice iCE40-HX8K Breakout Board ----------
const CT256_ROWS = 'ABCDEFGHJKLMNPRT'.split('');
/** User I/O balls of the iCE40HX8K in the CT256 package (IceStorm chip database). */
const CT256_IO = (
  'A1 A10 A11 A15 A16 A2 A5 A6 A7 A9 B1 B10 B11 B12 B13 B14 B15 B16 B2 B3 B4 B5 B6 B7 B8 B9 C1 C10 C11 C12 C13 C14 ' +
  'C16 C2 C3 C4 C5 C6 C7 C8 C9 D1 D10 D11 D13 D14 D15 D16 D2 D3 D4 D5 D6 D7 D8 D9 E10 E11 E13 E14 E16 E2 E3 E4 E5 E6 ' +
  'E9 F1 F11 F12 F13 F14 F15 F16 F2 F3 F4 F5 F7 F9 G1 G10 G11 G12 G13 G14 G15 G16 G2 G3 G4 G5 H1 H11 H12 H13 H14 H16 ' +
  'H2 H3 H4 H5 H6 J1 J10 J11 J12 J13 J14 J15 J16 J2 J3 J4 J5 K1 K11 K12 K13 K14 K15 K16 K3 K4 K5 K9 L1 L10 L11 L12 ' +
  'L13 L14 L16 L3 L4 L5 L6 L7 L9 M1 M11 M12 M13 M14 M15 M16 M2 M3 M4 M5 M6 M7 M8 M9 N10 N12 N16 N2 N3 N4 N5 N6 N7 ' +
  'N9 P1 P10 P11 P12 P13 P14 P15 P16 P2 P4 P5 P6 P7 P8 P9 R1 R10 R11 R12 R14 R15 R16 R2 R3 R4 R5 R6 R9 T1 T10 T11 ' +
  'T13 T14 T15 T16 T2 T3 T5 T6 T7 T8 T9'
).split(' ');

/** Balls the board already uses for something else. */
const HX8K_RESERVED: Record<string, string> = {
  J3: '12 MHz clock',
  R12: 'SPI flash CS', R11: 'SPI flash clock', P12: 'SPI flash MOSI', P11: 'SPI flash MISO',
  B10: 'USB serial RX', B12: 'USB serial TX', B13: 'USB serial RTS', A15: 'USB serial CTS',
  A16: 'USB serial DTR', B14: 'USB serial DSR', B15: 'USB serial DCD',
};

// LED balls, D2 (right) .. D9 (left), active high.
const HX8K_LEDS: [string, string][] = [['C3', 'D2'], ['B3', 'D3'], ['C4', 'D4'], ['C5', 'D5'], ['A1', 'D6'], ['A2', 'D7'], ['B4', 'D8'], ['B5', 'D9']];

export const ICE40_HX8K: Board = {
  id: 'ice40hx8k',
  name: 'Lattice iCE40-HX8K Breakout',
  fpga: 'Lattice iCE40HX8K-CT256',
  size: { w: 420, h: 300 },
  clock: { loc: 'J3', hz: 12_000_000 },
  pins: HX8K_LEDS.map(([loc, label], i): BoardPin => ({ loc, label, kind: 'led', x: 360 - i * 32, y: 200 })),
  constraintFile: 'ice40hx8k.pcf',
  note: 'This board has no user buttons: wire inputs to header pins. Pick a ball in the grid, then find it on the header with the board\'s user guide (Lattice EB85).',
  ballGrid: {
    rows: CT256_ROWS,
    cols: 16,
    usable: CT256_IO.filter((b) => !HX8K_RESERVED[b] && !HX8K_LEDS.some(([l]) => l === b)),
    reserved: { ...HX8K_RESERVED, ...Object.fromEntries(HX8K_LEDS.map(([l, d]) => [l, `LED ${d}`])) },
  },
};

export const BOARDS: Board[] = [TANG_NANO_9K, ICE40_HX8K];

/** All pins a signal can be assigned to on this board, including ball-grid pins. */
export function allPins(board: Board): BoardPin[] {
  const drawn = board.pins;
  const extra = (board.ballGrid?.usable ?? [])
    .filter((b) => !drawn.some((p) => p.loc === b))
    .map((loc): BoardPin => ({ loc, label: loc, kind: 'gpio', x: 0, y: 0 }));
  return [...drawn, ...extra];
}
