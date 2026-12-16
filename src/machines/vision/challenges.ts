/** Vision inspection challenges. */
import { fail, pass, pressBetween, running } from '../challengeKit';
import type { Challenge } from '../machine';
import type { VisionModel } from './model';

export const VISION_CHALLENGES: Challenge<VisionModel>[] = [
  {
    id: 'vision-inspect',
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
];
