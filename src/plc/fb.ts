/**
 * Standard IEC 61131-3 function blocks.
 * Time is passed in explicitly (milliseconds) so behaviour is deterministic and testable.
 */
import type { FbType, Value } from './ir';

export interface FbInstance {
  readonly type: FbType;
  /** Named inputs and outputs, e.g. IN, PT, Q, ET. */
  readonly pins: Record<string, Value>;
  /** Run one evaluation with the pins already set. */
  execute(nowMs: number): void;
}

function timerBase(type: FbType, defaults: Record<string, Value>) {
  return { type, pins: { ...defaults } as Record<string, Value> };
}

/** On-delay timer: Q goes TRUE after IN has been TRUE for PT ms. */
export function makeTON(): FbInstance {
  let start: number | null = null;
  const b = timerBase('TON', { IN: false, PT: 0, Q: false, ET: 0 });
  return {
    ...b,
    execute(now) {
      const p = b.pins;
      if (!p.IN) {
        start = null;
        p.Q = false;
        p.ET = 0;
        return;
      }
      if (start === null) start = now;
      const et = Math.min(now - start, Number(p.PT));
      p.ET = et;
      p.Q = et >= Number(p.PT);
    },
  };
}

/** Off-delay timer: Q follows IN up immediately, drops PT ms after IN goes FALSE. */
export function makeTOF(): FbInstance {
  let fallAt: number | null = null;
  const b = timerBase('TOF', { IN: false, PT: 0, Q: false, ET: 0 });
  return {
    ...b,
    execute(now) {
      const p = b.pins;
      if (p.IN) {
        fallAt = null;
        p.Q = true;
        p.ET = 0;
        return;
      }
      if (!p.Q) return;
      if (fallAt === null) fallAt = now;
      const et = Math.min(now - fallAt, Number(p.PT));
      p.ET = et;
      if (et >= Number(p.PT)) {
        p.Q = false;
        fallAt = null;
      }
    },
  };
}

/** Pulse timer: a rising edge on IN gives a Q pulse exactly PT ms long. */
export function makeTP(): FbInstance {
  let start: number | null = null;
  let prevIn = false;
  const b = timerBase('TP', { IN: false, PT: 0, Q: false, ET: 0 });
  return {
    ...b,
    execute(now) {
      const p = b.pins;
      const rising = Boolean(p.IN) && !prevIn;
      prevIn = Boolean(p.IN);
      if (start === null && rising) start = now;
      if (start !== null) {
        const et = Math.min(now - start, Number(p.PT));
        p.ET = et;
        p.Q = et < Number(p.PT);
        if (!p.Q && !p.IN) {
          start = null;
          p.ET = 0;
        }
        if (!p.Q && p.IN) p.ET = Number(p.PT);
      } else {
        p.Q = false;
        p.ET = 0;
      }
    },
  };
}

/** Up counter: CV increments on each rising edge of CU; R resets; Q = CV >= PV. */
export function makeCTU(): FbInstance {
  let prev = false;
  const b = timerBase('CTU', { CU: false, R: false, PV: 0, Q: false, CV: 0 });
  return {
    ...b,
    execute() {
      const p = b.pins;
      const cu = Boolean(p.CU);
      if (p.R) p.CV = 0;
      else if (cu && !prev) p.CV = Number(p.CV) + 1;
      prev = cu;
      p.Q = Number(p.CV) >= Number(p.PV);
    },
  };
}

/** Down counter: LD loads PV into CV; CV decrements on rising CD; Q = CV <= 0. */
export function makeCTD(): FbInstance {
  let prev = false;
  const b = timerBase('CTD', { CD: false, LD: false, PV: 0, Q: false, CV: 0 });
  return {
    ...b,
    execute() {
      const p = b.pins;
      const cd = Boolean(p.CD);
      if (p.LD) p.CV = Number(p.PV);
      else if (cd && !prev) p.CV = Number(p.CV) - 1;
      prev = cd;
      p.Q = Number(p.CV) <= 0;
    },
  };
}

function makeEdge(type: 'R_TRIG' | 'F_TRIG'): FbInstance {
  let prev = false;
  const b = timerBase(type, { CLK: false, Q: false });
  return {
    ...b,
    execute() {
      const clk = Boolean(b.pins.CLK);
      b.pins.Q = type === 'R_TRIG' ? clk && !prev : !clk && prev;
      prev = clk;
    },
  };
}

/**
 * PID controller (positional form, PI-D with derivative on the measurement).
 *
 *   EN      run the controller; when FALSE, OUT = 0 and the integral resets
 *   SP, PV  setpoint and process value
 *   KP      proportional gain;  TI integral time (ms, 0 = off);  TD derivative time (ms)
 *   OUT_MIN, OUT_MAX  output limits (default 0..100), also used for anti-windup
 *   OUT     controller output;  ERR = SP - PV;  Q = EN (so ladder power passes through)
 */
export function makePID(): FbInstance {
  let integral = 0;
  let lastT: number | null = null;
  let lastPv = 0;
  const b = timerBase('PID', {
    EN: false, SP: 0, PV: 0, KP: 1, TI: 0, TD: 0, OUT_MIN: 0, OUT_MAX: 100, OUT: 0, ERR: 0, Q: false,
  });
  return {
    ...b,
    execute(now) {
      const p = b.pins;
      const lo = Number(p.OUT_MIN), hi = Number(p.OUT_MAX);
      const pv = Number(p.PV);
      const err = Number(p.SP) - pv;
      p.ERR = err;
      p.Q = Boolean(p.EN);
      if (!p.EN) {
        integral = 0;
        lastT = null;
        p.OUT = 0;
        return;
      }
      const dt = lastT === null ? 0 : (now - lastT) / 1000;
      const kp = Number(p.KP), ti = Number(p.TI) / 1000, td = Number(p.TD) / 1000;
      if (ti > 0 && dt > 0) integral = Math.min(hi, Math.max(lo, integral + (kp * err * dt) / ti));
      const d = dt > 0 && td > 0 ? (-kp * td * (pv - lastPv)) / dt : 0;
      p.OUT = Math.min(hi, Math.max(lo, kp * err + integral + d));
      lastT = now;
      lastPv = pv;
    },
  };
}

export function createFb(type: FbType): FbInstance {
  switch (type) {
    case 'PID': return makePID();
    case 'TON': return makeTON();
    case 'TOF': return makeTOF();
    case 'TP': return makeTP();
    case 'CTU': return makeCTU();
    case 'CTD': return makeCTD();
    case 'R_TRIG': return makeEdge('R_TRIG');
    case 'F_TRIG': return makeEdge('F_TRIG');
  }
}
