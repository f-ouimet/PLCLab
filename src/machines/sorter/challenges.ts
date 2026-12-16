/** Sorter challenges: each one presses buttons, may inject a fault, and judges the result. */
import { fail, pass, pressBetween, running } from '../challengeKit';
import type { Challenge } from '../machine';
import type { SorterModel } from './model';

export const SORTER_CHALLENGES: Challenge<SorterModel>[] = [
  {
    id: 'sorter-run',
    level: 'beginner',
    title: '1. Start and stop the belt',
    task: 'Start must run the conveyor and keep it running after the button is released. Stop must halt it.',
    hint: 'A seal-in: Conveyor := (Start OR Conveyor) AND NOT Stop. In ladder, put a Conveyor contact in parallel with Start.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (t < 6 || t >= 6.2) m.press('Stop', false);
      else m.press('Stop', true);
      if (t < 0.5 && m.conveyorOn) return fail('The conveyor ran before Start was pressed.');
      if (t > 1.5 && t < 6 && !m.conveyorOn) return fail('The conveyor stopped after Start was released. It needs to latch (seal-in).');
      if (t > 7 && m.conveyorOn) return fail('Stop was pressed but the conveyor kept running.');
      if (t > 8) return pass('Start latches the conveyor on and Stop turns it off.');
      return running(t < 0.5 ? 'Waiting…' : t < 6 ? 'Start pressed, checking that the belt keeps running…' : 'Stop pressed…');
    },
  },
  {
    id: 'sorter-lights',
    level: 'beginner',
    title: '2. Stack light',
    task: 'Green lamp on while the conveyor runs, red lamp on while it is stopped.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 1, 1.2);
      m.press('Stop', t >= 5 && t < 5.2);
      if (memo.was !== m.conveyorOn) {
        memo.was = m.conveyorOn;
        memo.changedAt = t;
      }
      const settled = t - Number(memo.changedAt ?? 0) > 0.3;
      if (settled && m.lampGreen !== m.conveyorOn) return fail(`Green lamp is ${m.lampGreen ? 'on' : 'off'} while the conveyor is ${m.conveyorOn ? 'running' : 'stopped'}.`);
      if (settled && m.lampRed === m.conveyorOn) return fail(`Red lamp is ${m.lampRed ? 'on' : 'off'} while the conveyor is ${m.conveyorOn ? 'running' : 'stopped'}.`);
      if (t > 4 && t < 5 && !m.conveyorOn) return fail('Start did not run the conveyor.');
      if (t > 7) return pass('The stack light follows the conveyor.');
      return running('Watching the lamps…');
    },
  },
  {
    id: 'sorter-sort',
    level: 'intermediate',
    title: '3. Sort 10 boxes',
    task: 'Push every red box into the reject bin and let good boxes through. 10 boxes, no mistakes, within 2 minutes.',
    hint: 'Fire the pusher while Sensor AND RedBox; a TP pulse timer of about 600 ms gives a full stroke.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      const done = m.counts.good + m.counts.reject;
      if (m.counts.mistakes > 0) return fail(`A box went to the wrong bin (${m.counts.mistakes} mistake${m.counts.mistakes > 1 ? 's' : ''}).`);
      if (done >= 10) return pass(`10 boxes sorted, ${m.counts.reject} rejected, no mistakes.`);
      if (t > 120) return fail(`Only ${done} boxes sorted in 2 minutes.`);
      return running(`${done} / 10 boxes sorted`);
    },
  },
  {
    id: 'sorter-jam',
    level: 'advanced',
    title: '4. Detect a jammed belt',
    task: 'At some point the belt will jam with a box under the sensor. If Sensor stays TRUE for more than 3 s, stop the conveyor and turn on the red lamp. Normal boxes must not trip it.',
    hint: 'A TON on Sensor with PT := T#3s. Use its Q to drop the seal-in and light LampRed.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      const jamAt = memo.jamAt as number | undefined;
      if (jamAt === undefined) {
        if (t > 1.5 && !m.conveyorOn) return fail('The line stopped before anything jammed.');
        const at = m.boxAtSensor();
        if (t > 15 && at && !at.red && Math.abs(at.x - 1.0) < 0.05) {
          m.activeFaults.add('jam');
          memo.jamAt = t;
        }
        return running('Running normally… (a jam is coming)');
      }
      if (t < jamAt + 2 && !m.conveyorOn) return fail('The line stopped too fast; a normal box would trip this too.');
      if (!m.conveyorOn && m.lampRed) return pass(`Jam detected after ${(t - jamAt).toFixed(1)} s, conveyor stopped, red lamp on.`);
      if (t > jamAt + 6) return fail('The belt jammed 6 s ago and the program did not react.');
      return running(`Jammed for ${(t - jamAt).toFixed(1)} s…`);
    },
  },
  {
    id: 'sorter-pusher-fault',
    level: 'advanced',
    title: '5. Seized pusher',
    task: 'Sort as usual, but the pusher will seize. If the pusher is commanded out and PusherOut does not arrive within 0.5 s, stop the conveyor before the red box escapes and turn on the red lamp.',
    hint: 'A full stroke takes 0.4 s. TON on (Pusher AND NOT PusherOut) with PT := T#500ms, latch an alarm, and drop the seal-in with it.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (memo.faultAt === undefined && t > 8) {
        m.activeFaults.add('pusher-stuck');
        memo.faultAt = t;
      }
      if (memo.faultAt !== undefined && m.pusherCmd) memo.kicked = true;
      if (m.counts.mistakes > 0) return fail('A box went to the wrong bin.');
      if (!memo.kicked) {
        if (t > 1.5 && !m.conveyorOn) return fail('The line stopped before the pusher failed.');
        return running(memo.faultAt === undefined ? 'Sorting…' : 'Waiting for the next red box…');
      }
      if (!m.conveyorOn && m.lampRed) return pass('Seized pusher detected, line stopped before the red box escaped.');
      if (t > 120) return fail('The pusher failed and nothing happened.');
      return running('Pusher commanded…');
    },
  },
];
