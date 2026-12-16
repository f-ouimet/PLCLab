/** Three.js rendering of the water tank. All behaviour lives in model.ts. */
import * as THREE from 'three';
import { addControlPanel, block, createStage, frameMat, label, mat } from '../common';
import type { MachineView } from '../machine';
import { HIGH_SWITCH, LOW_SWITCH, type TankModel } from './model';

const R = 0.6; // tank radius
const H = 2.0; // tank height
const BASE = 0.6; // tank bottom height above the floor
const PIPE_R = 0.05;

function pipe(from: THREE.Vector3, to: THREE.Vector3, material: THREE.Material): THREE.Mesh {
  const len = from.distanceTo(to);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(PIPE_R, PIPE_R, len, 12), material);
  m.position.copy(from).add(to).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  return m;
}

export function createTankView(container: HTMLElement, tank: TankModel): MachineView {
  const stage = createStage(container, { pos: [3.2, 3.0, 5.2], target: [0, 1.4, 0] });
  const { scene } = stage;
  const fm = frameMat();
  const pipeMat = mat(0x9aa5b1, { metalness: 0.6, roughness: 0.35 });

  // ---- Tank: legs, glass shell, water ----
  for (const a of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
    scene.add(block(0.07, BASE, 0.07, fm, Math.cos(a) * (R - 0.08), BASE / 2, Math.sin(a) * (R - 0.08)));
  }
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.04, 40), fm);
  bottom.position.y = BASE;
  scene.add(bottom);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.04, 40), fm);
  lid.position.y = BASE + H;
  scene.add(lid);
  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R, H, 40, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xbfd9ff, transparent: true, opacity: 0.18, side: THREE.DoubleSide, roughness: 0.1 }),
  );
  glass.position.y = BASE + H / 2;
  scene.add(glass);
  // Rings so the tank reads as a vessel.
  for (const y of [0.25, 0.5, 0.75]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 0.005, 0.012, 6, 48), fm);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = BASE + H * y;
    scene.add(ring);
  }
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x2f7fd8, transparent: true, opacity: 0.75, roughness: 0.2 });
  const water = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.02, R - 0.02, 1, 40), waterMat);
  scene.add(water);

  // ---- Level switches on the side ----
  const switches: { mesh: THREE.Mesh; at: number }[] = [];
  for (const [at, name] of [[LOW_SWITCH, 'LOW'], [HIGH_SWITCH, 'HIGH']] as const) {
    const sw = block(0.1, 0.08, 0.1, mat(0x444444, { emissive: 0xf1c40f, emissiveIntensity: 0 }), R + 0.05, BASE + H * at, 0);
    scene.add(sw);
    switches.push({ mesh: sw, at });
    const l = label(name);
    l.scale.set(0.4, 0.1, 1);
    l.position.set(R + 0.35, BASE + H * at, 0);
    scene.add(l);
  }

  // ---- Inlet pipe and valve ----
  const inY = BASE + H + 0.35;
  scene.add(pipe(new THREE.Vector3(-2.4, inY, 0), new THREE.Vector3(-0.2, inY, 0), pipeMat));
  scene.add(pipe(new THREE.Vector3(-0.2, inY, 0), new THREE.Vector3(-0.2, BASE + H - 0.05, 0), pipeMat));
  scene.add(pipe(new THREE.Vector3(-2.4, 0, 0), new THREE.Vector3(-2.4, inY, 0), pipeMat));
  const fillValve = block(0.18, 0.18, 0.18, mat(0x555555), -1.3, inY, 0);
  scene.add(fillValve);
  const fillLabel = label('FILL');
  fillLabel.position.set(-1.3, inY + 0.25, 0);
  scene.add(fillLabel);
  const streamMat = new THREE.MeshStandardMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.7 });
  const inStream = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 10), streamMat);
  scene.add(inStream);

  // ---- Outlet pipe, drain valve and basin ----
  const outY = 0.3;
  scene.add(pipe(new THREE.Vector3(0, BASE, 0), new THREE.Vector3(0, outY, 0), pipeMat));
  scene.add(pipe(new THREE.Vector3(0, outY, 0), new THREE.Vector3(1.6, outY, 0), pipeMat));
  const drainValve = block(0.18, 0.18, 0.18, mat(0x555555), 0.9, outY, 0);
  scene.add(drainValve);
  const drainLabel = label('DRAIN');
  drainLabel.position.set(0.9, outY + 0.28, 0);
  scene.add(drainLabel);
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.35, 0.15, 24, 1, true), mat(0x6b7480, { side: THREE.DoubleSide }));
  basin.position.set(1.75, 0.075, 0);
  scene.add(basin);
  const outStream = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, outY, 10), streamMat);
  outStream.position.set(1.65, outY / 2, 0);
  scene.add(outStream);

  // ---- Mixer ----
  const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.3, 20), mat(0x2d5f8a, { metalness: 0.4 }));
  motor.position.set(0.15, BASE + H + 0.17, 0);
  scene.add(motor);
  const mixer = new THREE.Group();
  mixer.position.set(0.15, 0, 0);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, H - 0.2, 8), pipeMat);
  shaft.position.y = BASE + H / 2 + 0.1;
  mixer.add(shaft);
  for (const a of [0, Math.PI / 2]) {
    const blade = block(0.5, 0.04, 0.08, pipeMat, 0, BASE + 0.3, 0);
    blade.rotation.y = a;
    mixer.add(blade);
  }
  scene.add(mixer);
  const mixLabel = label('MIXER');
  mixLabel.position.set(0.15, BASE + H + 0.5, 0);
  scene.add(mixLabel);

  const panel = addControlPanel(stage, -1.8, 1.4, (input, down) => tank.press(input, down));

  const valveColor = (m: THREE.Mesh, open: boolean) =>
    (m.material as THREE.MeshStandardMaterial).color.set(open ? 0x2ecc71 : 0x555555);

  return {
    update() {
      const lvl = Math.max(tank.level, 0.001);
      water.scale.y = lvl * H;
      water.position.y = BASE + (lvl * H) / 2;
      water.visible = tank.level > 0.002;

      const surface = BASE + tank.level * H;
      inStream.visible = tank.inflowing;
      const top = BASE + H - 0.05;
      inStream.scale.y = Math.max(top - surface, 0.01);
      inStream.position.set(-0.2, (top + surface) / 2, 0);
      outStream.visible = tank.drainFlow > 0.5;
      outStream.scale.x = outStream.scale.z = 0.4 + tank.drainFlow / 60;

      (fillValve.material as THREE.MeshStandardMaterial).color.set(0x555555).lerp(new THREE.Color(0x2ecc71), tank.fillOn ? 1 : Math.min(1, Math.max(0, tank.fillPos / 100)));
      inStream.scale.x = inStream.scale.z = 0.3 + 0.7 * tank.inletFraction;
      valveColor(drainValve, tank.drainOn);
      for (const s of switches) {
        (s.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = tank.level >= s.at ? 1.5 : 0;
      }
      mixer.rotation.y = tank.mixerAngle;
      panel.setLamps(tank.lampGreen, tank.lampRed);
      panel.setPressed(tank.startPressed, tank.stopPressed);
      stage.render();
    },
    dispose: () => stage.dispose(),
  };
}
