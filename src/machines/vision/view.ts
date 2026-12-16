/** The sorter's 3D scene plus a smart camera on a stand and labelled boxes. */
import * as THREE from 'three';
import { block, label, mat } from '../common';
import type { MachineView } from '../machine';
import { BELT_HALF_WIDTH, BOX } from '../sorter/model';
import { BELT_Y, createSorterView } from '../sorter/view';
import { CAM_X, type VisionModel } from './model';

function labelTexture(damaged: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#2a2a2a';
  for (let i = 0; i < 9; i++) g.fillRect(8 + i * 5, 12, i % 3 ? 2 : 3, 26); // barcode
  g.fillRect(8, 44, 48, 4);
  if (damaged) {
    g.fillStyle = 'rgba(90, 60, 30, 0.85)';
    g.beginPath();
    g.ellipse(40, 30, 22, 14, 0.5, 0, Math.PI * 2);
    g.fill();
  }
  return new THREE.CanvasTexture(c);
}

export function createVisionView(container: HTMLElement, line: VisionModel): MachineView {
  const okLabel = new THREE.MeshStandardMaterial({ map: labelTexture(false) });
  const badLabel = new THREE.MeshStandardMaterial({ map: labelTexture(true) });
  const labelGeo = new THREE.PlaneGeometry(BOX * 0.6, BOX * 0.6);

  return createSorterView(container, line, {
    decorateBox(mesh, box) {
      if (box.defect === 1) return; // missing label
      const l = new THREE.Mesh(labelGeo, box.defect === 3 ? badLabel : okLabel);
      l.rotation.x = -Math.PI / 2;
      if (box.defect === 2) l.rotation.z = 0.5; // skewed
      l.position.y = BOX / 2 + 0.002;
      mesh.add(l);
    },
    setup(stage) {
      const { scene } = stage;
      const z = -BELT_HALF_WIDTH - 0.25;
      const h = BELT_Y + 1.0;
      const steel = mat(0x8a96a3, { metalness: 0.4 });
      scene.add(block(0.06, h, 0.06, steel, CAM_X, h / 2, z));
      scene.add(block(0.06, 0.06, -z, steel, CAM_X, h, z / 2));
      const cam = block(0.16, 0.14, 0.22, mat(0x1b2a3a, { metalness: 0.3 }), CAM_X, h - 0.06, 0);
      scene.add(cam);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 16), mat(0x111111));
      lens.position.set(CAM_X, h - 0.15, cam.position.z);
      scene.add(lens);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.012, 8, 24), mat(0x222222, { emissive: 0x66ccff, emissiveIntensity: 0 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.set(CAM_X, h - 0.18, cam.position.z);
      scene.add(ring);
      const status = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 8), mat(0x333333, { emissive: 0x2ecc71, emissiveIntensity: 0 }));
      status.position.set(CAM_X + 0.09, h - 0.02, cam.position.z);
      scene.add(status);
      // Field-of-view cone
      const fovMat = new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.0, depthWrite: false });
      const fov = new THREE.Mesh(new THREE.ConeGeometry(0.3, h - 0.2 - BELT_Y, 4, 1, true), fovMat);
      fov.position.set(CAM_X, (h - 0.2 + BELT_Y) / 2, cam.position.z - 0.02);
      fov.rotation.y = Math.PI / 4;
      scene.add(fov);
      const camLabel = label('CAMERA');
      camLabel.position.set(CAM_X, h + 0.2, z);
      scene.add(camLabel);
      // Photo-eye at the camera: a post and a beam across the belt
      const pe = block(0.05, 0.3, 0.05, steel, CAM_X - 0.25, BELT_Y + 0.1, BELT_HALF_WIDTH + 0.08);
      scene.add(pe);
      const beamMat = new THREE.MeshBasicMaterial({ color: 0x33ff66, transparent: true, opacity: 0.6 });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, BELT_HALF_WIDTH * 2 + 0.16, 6), beamMat);
      beam.rotation.x = Math.PI / 2;
      beam.position.set(CAM_X, BELT_Y + 0.12, 0);
      scene.add(beam);

      return () => {
        const ringMat = ring.material as THREE.MeshStandardMaterial;
        ringMat.emissiveIntensity = line.flash > 0 ? 4 : 0;
        fovMat.opacity = line.flash > 0 ? 0.25 : 0.05;
        const s = status.material as THREE.MeshStandardMaterial;
        const offline = line.activeFaults.has('cam-offline');
        s.emissive.set(offline ? 0x555555 : line.camBusy ? 0xf1c40f : line.camDone ? (line.camPass ? 0x2ecc71 : 0xe74c3c) : 0x2ecc71);
        s.emissiveIntensity = offline ? 0 : 2;
        beamMat.color.set(line.boxAtCamera() ? 0xff4444 : 0x33ff66);
      };
    },
  });
}
