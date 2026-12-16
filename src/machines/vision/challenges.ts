/** Vision inspection challenges. */
import { fail, pass, pressBetween, running } from '../challengeKit';
import type { Challenge } from '../machine';
import type { VisionModel } from './model';

export const VISION_CHALLENGES: Challenge<VisionModel>[] = [
  {
    id: 'vision-inspect',
    level: 'intermediate',
    title: '1. Inspect 10 boxes',
    task: 'Trigger the camera for every box, and push out every box whose label fails. 10 boxes, no mistakes, within 2 minutes.',
    hint: 'Pulse CamTrigger when CamPE turns on. On the rising edge of CamDone, remember NOT CamPass; use it when the box reaches Sensor.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      const done = m.counts.good + m.counts.reject;
      if (m.counts.mistakes > 0) return fail(`A box went to the wrong bin (${m.counts.mistakes} mistake${m.counts.mistakes > 1 ? 's' : ''}).`);
      if (done >= 10) return pass(`10 boxes inspected, ${m.counts.reject} bad labels rejected, no mistakes.`);
      if (t > 120) return fail(`Only ${done} boxes handled in 2 minutes.`);
      return running(`${done} / 10 boxes · ${m.inspections} pictures taken`);
    },
  },
  {
    id: 'vision-watchdog',
    level: 'advanced',
    title: '2. Camera watchdog',
    task: 'At some point the camera goes offline. If CamDone does not come within 500 ms of a trigger, stop the conveyor and turn on the red lamp, so no box passes uninspected.',
    hint: 'A TON timing (CamTrigger pulse remembered) AND NOT CamDone. Latch an alarm bit that drops the seal-in.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (memo.offAt === undefined && t > 12 && !m.boxAtCamera() && m.camDone) {
        m.activeFaults.add('cam-offline');
        memo.offAt = t;
      }
      if (m.counts.mistakes > 0) return fail('A box went to the wrong bin.');
      const offAt = memo.offAt as number | undefined;
      if (offAt === undefined) {
        if (t > 1.5 && !m.conveyorOn) return fail('The line stopped while the camera was still working.');
        return running('Running normally… (the camera will fail soon)');
      }
      if (!m.conveyorOn && m.lampRed) return pass(`Camera failure caught ${(t - offAt).toFixed(1)} s after it went offline. Line stopped, red lamp on.`);
      if (t > offAt + 10) return fail('The camera has been offline for 10 s and the line is still running.');
      return running('Camera offline…');
    },
  },
  {
    id: 'vision-grade',
    level: 'advanced',
    title: '3. Grade the labels',
    task: 'The customer accepts skewed labels. Reject only missing (CamCode 1) and damaged (CamCode 3) labels; skewed (2) and good (0) boxes go through. 12 boxes, all graded correctly.',
    hint: 'On the CamDone edge, set RejectNext := CamCode = 1 OR CamCode = 3.',
    check(m, t) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      const names = ['good', 'missing', 'skewed', 'damaged'];
      for (const b of m.log) {
        const shouldReject = b.defect === 1 || b.defect === 3;
        if ((b.bin === 'reject') !== shouldReject) {
          return fail(`A box with a ${names[b.defect ?? 0]} label was ${b.bin === 'reject' ? 'rejected' : 'let through'}.`);
        }
      }
      if (m.log.length >= 12) return pass('12 boxes graded correctly.');
      if (t > 150) return fail(`Only ${m.log.length} boxes graded in 2.5 minutes.`);
      return running(`${m.log.length} / 12 boxes graded`);
    },
  },
  {
    id: 'vision-dirty',
    level: 'advanced',
    title: '4. Dirty lens',
    task: 'Sooner or later the lens gets dirty and every picture fails. When 4 inspections in a row fail, stop the line and turn on the red lamp. Never stop after fewer than 4 fails in a row.',
    hint: 'A CTU counts failed results (CU on the CamDone edge AND NOT CamPass) and resets on a pass (R). Its Q is the alarm.',
    check(m, t, memo) {
      pressBetween(m, t, 'Start', 0.5, 0.7);
      if (memo.dirtyAt === undefined && t > 15) {
        m.activeFaults.add('cam-dirty');
        memo.dirtyAt = t;
      }
      if (m.camDone && !memo.done) {
        memo.streak = m.camPass ? 0 : Number(memo.streak ?? 0) + 1;
      }
      memo.done = m.camDone;
      const streak = Number(memo.streak ?? 0);
      // Once the lens is dirty, good boxes get rejected too; that's expected until the alarm.
      if (memo.dirtyAt === undefined && m.counts.mistakes > 0) return fail('A box went to the wrong bin.');
      if (t > 1.5 && !m.conveyorOn) {
        if (streak < 4) return fail(`The line stopped after only ${streak} failed inspection${streak === 1 ? '' : 's'} in a row.`);
        if (m.lampRed) return pass(`Stopped after ${streak} failed inspections in a row. Time to clean the lens!`);
      }
      if (streak >= 6) return fail(`${streak} inspections in a row failed and the line kept running.`);
      if (t > 120) return fail('Timed out.');
      return running(`${streak} failed in a row${memo.dirtyAt !== undefined ? ' · lens is dirty' : ''}`);
    },
  },
];
