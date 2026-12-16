/** Three.js rendering of the sorting station. All behaviour lives in station.ts. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  BELT_END, BELT_HALF_WIDTH, BELT_SPEED, BELT_START, BOX, PUSHER_HALF_WIDTH, PUSHER_X, SENSOR_X, Station,
} from './station';

const BELT_Y = 0.84; // top surface of the belt

function mat(color: number, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, ...extra });
}

function block(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

function label(text: string, color = '#ffffff'): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 36px system-ui, sans-serif';
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 32);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(0.6, 0.15, 1);
  return s;
}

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

export interface SceneView {
  /** Sync meshes with the station state; call once per frame. */
  update(dt: number): void;
}

export function createScene(container: HTMLElement, station: Station): SceneView {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = false; // shadows are costly on integrated GPUs; meshes are flagged so this can be turned on
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20252c);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(1.5, 4.2, 6.5);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0.3, 0.6, 0);
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 8, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
  scene.add(sun);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), mat(0x3a3f47));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  scene.add(new THREE.GridHelper(30, 30, 0x4a4f57, 0x42474f));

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
  const belt = block(beltLen, 0.08, BELT_HALF_WIDTH * 2, mat(0xffffff, { map: beltTex }), 0, BELT_Y - 0.04, 0);
  belt.receiveShadow = true;
  scene.add(belt);
  const frameMat = mat(0x5b6b7a, { metalness: 0.5 });
  for (const x of [BELT_START, BELT_END]) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, BELT_HALF_WIDTH * 2 + 0.06, 16), frameMat);
    roller.rotation.x = Math.PI / 2;
    roller.position.set(x, BELT_Y - 0.05, 0);
    scene.add(roller);
  }
  for (const x of [BELT_START + 0.2, 0, BELT_END - 0.2]) {
    for (const z of [-BELT_HALF_WIDTH + 0.05, BELT_HALF_WIDTH - 0.05]) {
      const leg = block(0.06, BELT_Y - 0.08, 0.06, frameMat, x, (BELT_Y - 0.08) / 2, z);
      leg.castShadow = true;
      scene.add(leg);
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
  const sensorHead = block(0.12, 0.1, 0.12, mat(0x222222), SENSOR_X, gantryH - 0.05, 0);
  scene.add(sensorHead);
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
  body.castShadow = true;
  scene.add(body);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1, 12), cylMat);
  rod.rotation.x = Math.PI / 2;
  scene.add(rod);
  const plate = block(PUSHER_HALF_WIDTH * 2, BOX * 0.8, 0.04, mat(0x3b7dd8, { metalness: 0.4 }), PUSHER_X, BELT_Y + BOX / 2, 0);
  plate.castShadow = true;
  scene.add(plate);
  scene.add(block(0.1, BELT_Y + BOX / 2, 0.1, frameMat, PUSHER_X, (BELT_Y + BOX / 2) / 2, bodyZ - 0.4));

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

  // ---- Control panel with buttons + stack light ----
  const panelX = BELT_START + 0.6;
  const panelZ = -BELT_HALF_WIDTH - 0.9;
  scene.add(block(0.08, 1.0, 0.08, frameMat, panelX, 0.5, panelZ));
  const panel = block(0.6, 0.06, 0.35, mat(0xd9d9d9), panelX, 1.03, panelZ);
  panel.rotation.x = -0.35;
  scene.add(panel);
  const buttons: { mesh: THREE.Mesh; which: 'start' | 'stop' }[] = [];
  for (const [which, color, dx] of [['start', 0x2ecc71, -0.13], ['stop', 0xe74c3c, 0.13]] as const) {
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.06, 24), mat(color, { emissive: color, emissiveIntensity: 0.15 }));
    btn.position.set(dx, 0.05, 0);
    panel.add(btn);
    buttons.push({ mesh: btn, which });
    const l = label(which.toUpperCase());
    l.scale.set(0.4, 0.1, 1);
    l.position.set(dx, 0.12, 0.18);
    panel.add(l);
  }
  const poleX = panelX + 0.55;
  scene.add(block(0.05, 1.6, 0.05, frameMat, poleX, 0.8, panelZ));
  const lampGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.16, 20);
  const greenLamp = new THREE.Mesh(lampGeo, mat(0x1e5e34, { emissive: 0x2ecc71, emissiveIntensity: 0 }));
  greenLamp.position.set(poleX, 1.7, panelZ);
  const redLamp = new THREE.Mesh(lampGeo, mat(0x5e1e1e, { emissive: 0xe74c3c, emissiveIntensity: 0 }));
  redLamp.position.set(poleX, 1.87, panelZ);
  scene.add(greenLamp, redLamp);

  // ---- Clicking the buttons ----
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  renderer.domElement.addEventListener('pointerdown', (ev) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(buttons.map((b) => b.mesh))[0];
    if (!hit) return;
    const which = buttons.find((b) => b.mesh === hit.object)!.which;
    if (which === 'start') station.startPressed = true;
    else station.stopPressed = true;
    controls.enabled = false;
  });
  window.addEventListener('pointerup', () => {
    station.startPressed = false;
    station.stopPressed = false;
    controls.enabled = true;
  });
  renderer.domElement.addEventListener('pointermove', (ev) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    renderer.domElement.style.cursor = raycaster.intersectObjects(buttons.map((b) => b.mesh)).length ? 'pointer' : '';
  });

  // ---- Boxes ----
  const boxGeo = new THREE.BoxGeometry(BOX, BOX, BOX);
  const boxMats = { tan: mat(0xc8a165), red: mat(0xc0392b) };
  const boxMeshes = new Map<number, THREE.Mesh>();

  function resize(): void {
    const { clientWidth: w, clientHeight: h } = container;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    update(dt: number) {
      if (station.conveyorOn) beltTex.offset.x -= dt * BELT_SPEED * 4; // 4 stripes per metre

      const face = station.pusherFace;
      plate.position.z = face - 0.02;
      const rodStart = bodyZ + 0.2;
      const rodLen = Math.max(0.01, face - 0.04 - rodStart);
      rod.scale.set(1, rodLen, 1);
      rod.position.set(PUSHER_X, BELT_Y + BOX / 2, rodStart + rodLen / 2);

      const blocked = station.readInputs().Sensor;
      beamMat.color.set(blocked ? 0xff4444 : 0x33ff66);

      (greenLamp.material as THREE.MeshStandardMaterial).emissiveIntensity = station.lampGreen ? 2.5 : 0;
      (redLamp.material as THREE.MeshStandardMaterial).emissiveIntensity = station.lampRed ? 2.5 : 0;
      for (const b of buttons) {
        const pressed = b.which === 'start' ? station.startPressed : station.stopPressed;
        b.mesh.position.y = pressed ? 0.02 : 0.05;
      }

      const alive = new Set<number>();
      for (const b of station.boxes) {
        alive.add(b.id);
        let m = boxMeshes.get(b.id);
        if (!m) {
          m = new THREE.Mesh(boxGeo, b.red ? boxMats.red : boxMats.tan);
          m.castShadow = true;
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

      controls.update();
      renderer.render(scene, camera);
    },
  };
}
