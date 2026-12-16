/** All machines the app offers, in menu order. */
import type { Machine } from './machine';
import { SorterModel } from './sorter/model';
import { TankModel } from './tank/model';
import { VisionModel } from './vision/model';

export const MACHINES: { id: string; name: string; create: () => Machine }[] = [
  { id: 'sorter', name: 'Box sorter', create: () => new SorterModel() },
  { id: 'tank', name: 'Water tank', create: () => new TankModel() },
  { id: 'vision', name: 'Vision inspection', create: () => new VisionModel() },
];

export { MEMORY_BITS, type Example, type Machine } from './machine';
