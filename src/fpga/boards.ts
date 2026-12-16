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
 *    and Amaranth's board file for the J1-J4 headers
 *    https://github.com/amaranth-lang/amaranth-boards/blob/main/amaranth_boards/ice40_hx8k_b_evn.py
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
  /** Where to find it, e.g. "J3 pin 33". */
  header?: string;
  /** Already used on the board (clock, USB serial, an LED): shown but not selectable. */
  reserved?: string;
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
  /** Power and ground pins on the headers, drawn for orientation only. */
  powerPins?: { x: number; y: number }[];
  /** Header outlines to draw, by name. */
  headers?: Record<string, { x: number; y: number; w: number; h: number }>;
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
// Header contents (J1..J4, 2x20, pin 1 first) from Amaranth's board file:
// https://github.com/amaranth-lang/amaranth-boards/blob/main/amaranth_boards/ice40_hx8k_b_evn.py
// "-" are power or ground. The board prints the FPGA ball name next to every header pin.
const HX8K_HEADERS: Record<string, string> = {
  J1: 'A16 - A15 B15 B13 B14 - - B12 B11 A11 B10 A10 C9 - - A9 B9 B8 A7 B7 C7 - - A6 C6 B6 C5 A5 C4 - - B5 C3 B4 B3 A2 A1 - -',
  J2: '- - - R15 P16 P15 - - N16 M15 M16 L16 K15 K16 - - K14 J14 G14 F14 J15 H14 - - H16 G15 G16 F15 F16 E14 - - E16 D15 D16 D14 C16 B16 - -',
  J3: 'R16 - T15 T16 T13 T14 - - N12 P13 N10 M11 T11 P10 - - T10 R10 P8 P9 T9 R9 - - T7 T8 T6 R6 T5 R5 - - R3 R4 R2 T3 T1 T2 - -',
  J4: '- - - R1 P1 P2 - - N3 N2 M2 M1 L3 L1 - - K3 K1 J2 J1 H2 J3 - - G2 H1 F2 G1 E2 F1 - - D1 D2 C1 C2 B1 B2 - -',
};

// LED balls, D2 .. D9, active high (IceStorm example, nextpnr-bench).
const HX8K_LEDS: [string, string][] = [['C3', 'D2'], ['B3', 'D3'], ['C4', 'D4'], ['C5', 'D5'], ['A1', 'D6'], ['A2', 'D7'], ['B4', 'D8'], ['B5', 'D9']];

/** Balls the board already uses for something else. */
const HX8K_RESERVED: Record<string, string> = {
  J3: '12 MHz clock',
  B10: 'USB serial RX', B12: 'USB serial TX', B13: 'USB serial RTS', A15: 'USB serial CTS',
  A16: 'USB serial DTR', B14: 'USB serial DSR', B15: 'USB serial DCD',
  ...Object.fromEntries(HX8K_LEDS.map(([b, d]) => [b, `drives LED ${d}`])),
};

/** Two headers side by side on each edge, like the real board: J1 J2 on the left, J3 J4 on the right. */
const HX8K_HEADER_X: Record<string, number> = { J1: 30, J2: 90, J3: 560, J4: 620 };
const HX8K_PITCH = 23;
const HX8K_TOP = 90;

const hx8kHeaderPins = (): BoardPin[] =>
  Object.entries(HX8K_HEADERS).flatMap(([hdr, list]) =>
    list.split(' ').flatMap((ball, i): BoardPin[] => {
      if (ball === '-') return [];
      return [{
        loc: ball, label: ball, kind: 'gpio', header: `${hdr} pin ${i + 1}`, reserved: HX8K_RESERVED[ball],
        x: HX8K_HEADER_X[hdr] + (i % 2) * HX8K_PITCH, y: HX8K_TOP + Math.floor(i / 2) * HX8K_PITCH,
      }];
    }),
  );

export const ICE40_HX8K: Board = {
  id: 'ice40hx8k',
  name: 'Lattice iCE40-HX8K Breakout',
  fpga: 'Lattice iCE40HX8K-CT256',
  size: { w: 680, h: 580 },
  clock: { loc: 'J3', hz: 12_000_000 },
  pins: [
    ...HX8K_LEDS.map(([loc, label], i): BoardPin => ({ loc, label, kind: 'led', x: 445 - i * 30, y: 40 })),
    ...hx8kHeaderPins(),
  ],
  headers: Object.fromEntries(Object.entries(HX8K_HEADER_X).map(([h, x]) => [h, { x: x - 13, y: HX8K_TOP - 13, w: HX8K_PITCH + 26, h: 19 * HX8K_PITCH + 26 }])),
  powerPins: Object.entries(HX8K_HEADERS).flatMap(([hdr, list]) =>
    list.split(' ').flatMap((ball, i) => (ball === '-'
      ? [{ x: HX8K_HEADER_X[hdr] + (i % 2) * HX8K_PITCH, y: HX8K_TOP + Math.floor(i / 2) * HX8K_PITCH }]
      : []))),
  constraintFile: 'ice40hx8k.pcf',
  note: 'No user buttons on this board: wire inputs to header pins. Each pin shows its FPGA ball name, which the board prints next to the header. Red pins are already used by the board (hover for details).',
};

export const BOARDS: Board[] = [TANG_NANO_9K, ICE40_HX8K];

/** All pins a signal can be assigned to on this board. */
export function allPins(board: Board): BoardPin[] {
  return board.pins.filter((p) => !p.reserved);
}
