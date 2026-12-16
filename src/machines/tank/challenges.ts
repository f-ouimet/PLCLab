/** Water tank challenges. */
import { fail, pass, pressBetween, running } from '../challengeKit';
import type { Challenge } from '../machine';
import type { TankModel } from './model';

export const TANK_CHALLENGES: Challenge<TankModel>[] = [
  {
    id: 'tank-level',
    title: '1. Keep the level in band',
    task: 'After Start, fill the tank and then keep the level between 15 % and 95 % for 2 minutes. Never spill.',
    hint: 'Open FillValve below the low switch and keep it open until the high switch (hysteresis).',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (m.stats.spilled > 0) return fail('The tank overflowed.');
      if (t > 40 && m.level < 0.15) return fail(`Level dropped to ${Math.round(m.level * 100)} %.`);
      if (m.level > 0.95) return fail(`Level rose to ${Math.round(m.level * 100)} %, too close to overflowing.`);
      if (t > 120) return pass('Level held in band for 2 minutes without spilling.');
      return running(`Level ${Math.round(m.level * 100)} %, ${Math.max(0, Math.ceil(120 - t))} s to go`);
    },
  },
  {
    id: 'tank-batch',
    title: '2. Three batches',
    task: 'Fill to the high switch, mix for at least 5 s, drain to empty. Do 3 batches in 4 minutes, no spills, never run the mixer below 20 %.',
    hint: 'Use a state number: 1 = fill, 2 = mix, 3 = drain. The Batch mixer example shows the pattern.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (m.stats.spilled > 0) return fail('The tank overflowed.');
      if (m.stats.dryMixSeconds > 0.2) return fail('The mixer ran below 20 % (dry).');
      if (m.stats.batches >= 3) return pass(`3 batches done in ${Math.round(t)} s.`);
      if (t > 240) return fail(`Only ${m.stats.batches} batches in 4 minutes.`);
      return running(`${m.stats.batches} / 3 batches`);
    },
  },
  {
    id: 'tank-stuck',
    title: '3. Stuck fill valve',
    task: 'The fill valve will be stuck closed. If filling takes more than 25 s without reaching the high switch, close FillValve and turn on the red lamp.',
    hint: 'Run a TON while FillValve is on and LevelHigh is off; when it finishes, latch an alarm.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      m.activeFaults.add('fill-stuck');
      if (t > 2 && t < 20 && !m.fillOn) return fail('The program should try to fill the tank first.');
      if (t > 20 && !m.fillOn && m.lampRed) return pass(`Fault detected at ${Math.round(t)} s: fill valve closed, red lamp on.`);
      if (t > 35) return fail('Filling has failed for 35 s and no alarm was raised.');
      return running(t < 20 ? 'Filling… (nothing is coming in)' : 'Waiting for the alarm…');
    },
  },
  {
    id: 'tank-pid',
    title: '4. PID: hold 60 %',
    task: 'Use the adjustable valve FillValvePos (not FillValve) to hold the level at 60 %. From 40 s on it must stay between 57 % and 63 %, even when extra demand kicks in at 60 s. Startup overshoot must stay under 75 %.',
    hint: 'A PID block: SP := 60, PV := Level, OUT → FillValvePos. Start with KP = 10 and TI = 15 s, then tune.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (t > 60) m.activeFaults.add('demand');
      const lvl = m.level * 100;
      memo.max = Math.max(Number(memo.max ?? 0), lvl);
      if (m.fillOn) return fail('FillValve was used. This one is about the proportional valve, FillValvePos.');
      if (m.stats.spilled > 0) return fail('The tank overflowed.');
      if (lvl > 75) return fail(`Overshoot to ${lvl.toFixed(1)} %. Lower KP or lengthen TI.`);
      if (t > 40 && (lvl < 57 || lvl > 63)) return fail(`Level drifted to ${lvl.toFixed(1)} % at ${Math.round(t)} s (band is 57–63 %).`);
      if (t > 120) return pass(`Held 60 % within ±3 %, peak ${Number(memo.max).toFixed(1)} %.`);
      return running(`Level ${lvl.toFixed(1)} %${t > 60 ? ' · extra demand on' : ''}`);
    },
  },
];
