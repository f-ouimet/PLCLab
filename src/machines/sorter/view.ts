/** Three.js rendering of the sorting station. All behaviour lives in model.ts. */
import * as THREE from 'three';
import { addControlPanel, block, createStage, frameMat, label, mat, type Stage } from '../common';
import type { MachineView } from '../machine';
import {
  BELT_END, BELT_HALF_WIDTH, BELT_SPEED, BELT_START, BOX, PUSHER_HALF_WIDTH, PUSHER_X, SENSOR_X, type Box, type SorterModel,
} from './model';

export const BELT_Y = 0.84; // top surface of the belt

/** Open-top bin made of a floor and four walls. */
function bin(w: number, d: number, h: number, color: number): THREE.Group {
  const g = new THREE.Group();
  const m = mat(color);
  const t = 0.04;
  g.add(block(w, t, d, m, 0, t / 2, 0));
  g.add(block(w, h, t, m, 0, h / 2, d / 2));
  g.add(block(w, h, t, m, 0, h / 2, -d / 2));
  g.add(block(t, h, d, m, w / 2, h / 2, 0));
  g.add(block(t, h, d, m, -w / 2, h / 2, 0));
  return g;
}

export interface SorterViewOptions {
  /** Customise a box mesh when it first appears (e.g. add a label). */
  decorateBox?(mesh: THREE.Mesh, box: Box): void;
  /** Add extra scenery; the returned function runs every frame before rendering. */
  setup?(stage: Stage): (dt: number) => void;
}

export function createSorterView(container: HTMLElement, station: SorterModel, opts: SorterViewOptions = {}): MachineView {
  const stage = createStage(container, { pos: [1.5, 4.2, 6.5], target: [0.3, 0.6, 0] });
  const extra = opts.setup?.(stage);
  const { scene } = stage;

  // ---- Conveyor ----
  const beltLen = BELT_END - BELT_START;
  const stripes = document.createElement('canvas');
  stripes.width = 64;
  stripes.height = 64;
  const sg = stripes.getContext('2d')!;
  sg.fillStyle = '#26282c';
  sg.fillRect(0, 0, 64, 64);
  sg.fillStyle = '#34373c';
  sg.fillRect(0, 0, 10, 64);
  const beltTex = new THREE.CanvasTexture(stripes);
  beltTex.wrapS = beltTex.wrapT = THREE.RepeatWrapping;
  beltTex.repeat.set(beltLen * 4, 1);
  scene.add(block(beltLen, 0.08, BELT_HALF_WIDTH * 2, mat(0xffffff, { map: beltTex }), 0, BELT_Y - 0.04, 0));
  const fm = frameMat();
  for (const x of [BELT_START, BELT_END]) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, BELT_HALF_WIDTH * 2 + 0.06, 16), fm);
    roller.rotation.x = Math.PI / 2;
    roller.position.set(x, BELT_Y - 0.05, 0);
    scene.add(roller);
  }
  for (const x of [BELT_START + 0.2, 0, BELT_END - 0.2]) {
    for (const z of [-BELT_HALF_WIDTH + 0.05, BELT_HALF_WIDTH - 0.05]) {
      scene.add(block(0.06, BELT_Y - 0.08, 0.06, fm, x, (BELT_Y - 0.08) / 2, z));
    }
  }

  // ---- Sensor gantry (photo-eye + colour sensor) ----
  const gantryMat = mat(0x8a96a3, { metalness: 0.4 });
  const gantryH = BELT_Y + 0.75;
  for (const z of [-BELT_HALF_WIDTH - 0.08, BELT_HALF_WIDTH + 0.08]) {
    scene.add(block(0.05, gantryH, 0.05, gantryMat, SENSOR_X + 0.35, gantryH / 2, z));
  }
  scene.add(block(0.05, 0.05, BELT_HALF_WIDTH * 2 + 0.2, gantryMat, SENSOR_X + 0.35, gantryH, 0));
  scene.add(block(0.4, 0.05, 0.05, gantryMat, SENSOR_X + 0.15, gantryH, 0));
  scene.add(block(0.12, 0.1, 0.12, mat(0x222222), SENSOR_X, gantryH - 0.05, 0));
  const beamMat = new THREE.MeshBasicMaterial({ color: 0x33ff66, transparent: true, opacity: 0.5 });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, gantryH - BELT_Y - 0.1, 8), beamMat);
  beam.position.set(SENSOR_X, (gantryH - 0.1 + BELT_Y) / 2, 0);
  scene.add(beam);
  const sensorLabel = label('SENSOR');
  sensorLabel.position.set(SENSOR_X, gantryH + 0.18, 0);
  scene.add(sensorLabel);

  // ---- Pusher ----
  const cylMat = mat(0xb0b8c0, { metalness: 0.7, roughness: 0.3 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.7, 20), cylMat);
  body.rotation.x = Math.PI / 2;
  const bodyZ = -BELT_HALF_WIDTH - 0.5;
  body.position.set(PUSHER_X, BELT_Y + BOX / 2, bodyZ - 0.15);
  scene.add(body);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 12), cylMat);
  rod.rotation.x = Math.PI / 2;
  scene.add(rod);
  const plate = block(PUSHER_HALF_WIDTH * 2, BOX * 0.8, 0.04, mat(0x3b7dd8, { metalness: 0.4 }), PUSHER_X, BELT_Y + BOX / 2, 0);
  scene.add(plate);
  scene.add(block(0.1, BELT_Y + BOX / 2, 0.1, fm, PUSHER_X, (BELT_Y + BOX / 2) / 2, bodyZ - 0.4));

  // ---- Bins ----
  const rejectBin = bin(1.0, 0.8, 0.45, 0x8c2f2f);
  rejectBin.position.set(PUSHER_X, 0, BELT_HALF_WIDTH + 0.6);
  scene.add(rejectBin);
  const rejectLabel = label('REJECT', '#ff8a80');
  rejectLabel.position.set(PUSHER_X, 0.7, BELT_HALF_WIDTH + 0.6);
  scene.add(rejectLabel);
  const goodBin = bin(0.9, 1.0, 0.45, 0x2f6b3f);
  goodBin.position.set(BELT_END + 0.6, 0, 0);
  scene.add(goodBin);
  const goodLabel = label('GOOD', '#a5d6a7');
  goodLabel.position.set(BELT_END + 0.6, 0.7, 0);
  scene.add(goodLabel);

  const panel = addControlPanel(stage, BELT_START + 0.6, -BELT_HALF_WIDTH - 0.9, (input, down) => station.press(input, down));

  // ---- Boxes ----
  const boxGeo = new THREE.BoxGeometry(BOX, BOX, BOX);
  const boxMats = { tan: mat(0xc8a165), red: mat(0xc0392b) };
  const boxMeshes = new Map<number, THREE.Mesh>();

  return {
    update(dt: number) {
      if (station.beltMoving) beltTex.offset.x -= dt * BELT_SPEED * 4; // 4 stripes per metre

      const face = station.pusherFace;
      plate.position.z = face - 0.02;
      const rodStart = bodyZ + 0.2;
      const rodLen = Math.max(0.01, face - 0.04 - rodStart);
      rod.scale.set(1, rodLen, 1);
      rod.position.set(PUSHER_X, BELT_Y + BOX / 2, rodStart + rodLen / 2);

      beamMat.color.set(station.boxAtSensor() ? 0xff4444 : 0x33ff66);
      panel.setLamps(station.lampGreen, station.lampRed);
      panel.setPressed(station.startPressed, station.stopPressed);

      const alive = new Set<number>();
      for (const b of station.boxes) {
        alive.add(b.id);
        let m = boxMeshes.get(b.id);
        if (!m) {
          m = new THREE.Mesh(boxGeo, b.red && !opts.decorateBox ? boxMats.red : boxMats.tan);
          opts.decorateBox?.(m, b);
          boxMeshes.set(b.id, m);
          scene.add(m);
        }
        m.position.set(b.x, BELT_Y + BOX / 2 + b.y, b.z);
      }
      for (const [id, m] of boxMeshes) {
        if (!alive.has(id)) {
          scene.remove(m);
          boxMeshes.delete(id);
        }
      }
      extra?.(dt);
      stage.render();
    },
    dispose: () => stage.dispose(),
  };
}
