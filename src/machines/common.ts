/** Shared Three.js pieces: stage, materials, labels, control panel with buttons and a stack light. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export function mat(color: number, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, ...extra });
}

export function block(w: number, h: number, d: number, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  return m;
}

export function label(text: string, color = '#ffffff'): THREE.Sprite {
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

export const frameMat = () => mat(0x5b6b7a, { metalness: 0.5 });

export interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** Make meshes clickable like push buttons: down → press(true), release → press(false). */
  addButtons(buttons: { mesh: THREE.Object3D; press: (down: boolean) => void }[]): void;
  render(): void;
  dispose(): void;
}

export function createStage(container: HTMLElement, cam: { pos: [number, number, number]; target: [number, number, number] }): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20252c);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(...cam.pos);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...cam.target);
  controls.maxPolarAngle = Math.PI / 2 - 0.05;
  controls.update();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(4, 8, 5);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), mat(0x3a3f47));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  scene.add(new THREE.GridHelper(30, 30, 0x4a4f57, 0x42474f));

  const buttons: { mesh: THREE.Object3D; press: (down: boolean) => void }[] = [];
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let held: ((down: boolean) => void) | null = null;
  const pick = (ev: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(buttons.map((b) => b.mesh), true)[0];
    if (!hit) return undefined;
    return buttons.find((b) => { let o: THREE.Object3D | null = hit.object; while (o) { if (o === b.mesh) return true; o = o.parent; } return false; });
  };
  const onDown = (ev: PointerEvent) => {
    const b = pick(ev);
    if (!b) return;
    held = b.press;
    held(true);
    controls.enabled = false;
  };
  const onUp = () => {
    held?.(false);
    held = null;
    controls.enabled = true;
  };
  const onMove = (ev: PointerEvent) => {
    renderer.domElement.style.cursor = pick(ev) ? 'pointer' : '';
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = container;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  return {
    renderer, scene, camera, controls,
    addButtons(bs) { buttons.push(...bs); },
    render() { controls.update(); renderer.render(scene, camera); },
    dispose() {
      ro.disconnect();
      window.removeEventListener('pointerup', onUp);
      controls.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          for (const m of [o.material].flat()) m.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

export interface ControlPanel {
  setLamps(green: boolean, red: boolean): void;
  setPressed(start: boolean, stop: boolean): void;
}

/** Pedestal with START/STOP push buttons and a two-colour stack light. */
export function addControlPanel(stage: Stage, x: number, z: number, press: (input: 'Start' | 'Stop', down: boolean) => void): ControlPanel {
  const fm = frameMat();
  stage.scene.add(block(0.08, 1.0, 0.08, fm, x, 0.5, z));
  const panel = block(0.6, 0.06, 0.35, mat(0xd9d9d9), x, 1.03, z);
  panel.rotation.x = -0.35;
  stage.scene.add(panel);
  const btns: Record<'Start' | 'Stop', THREE.Mesh> = {} as never;
  for (const [which, color, dx] of [['Start', 0x2ecc71, -0.13], ['Stop', 0xe74c3c, 0.13]] as const) {
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.06, 24), mat(color, { emissive: color, emissiveIntensity: 0.15 }));
    btn.position.set(dx, 0.05, 0);
    panel.add(btn);
    btns[which] = btn;
    const l = label(which.toUpperCase());
    l.scale.set(0.4, 0.1, 1);
    l.position.set(dx, 0.12, 0.18);
    panel.add(l);
  }
  stage.addButtons([
    { mesh: btns.Start, press: (d) => press('Start', d) },
    { mesh: btns.Stop, press: (d) => press('Stop', d) },
  ]);
  const poleX = x + 0.55;
  stage.scene.add(block(0.05, 1.6, 0.05, fm, poleX, 0.8, z));
  const lampGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.16, 20);
  const green = new THREE.Mesh(lampGeo, mat(0x1e5e34, { emissive: 0x2ecc71, emissiveIntensity: 0 }));
  green.position.set(poleX, 1.7, z);
  const red = new THREE.Mesh(lampGeo, mat(0x5e1e1e, { emissive: 0xe74c3c, emissiveIntensity: 0 }));
  red.position.set(poleX, 1.87, z);
  stage.scene.add(green, red);
  return {
    setLamps(g, r) {
      (green.material as THREE.MeshStandardMaterial).emissiveIntensity = g ? 2.5 : 0;
      (red.material as THREE.MeshStandardMaterial).emissiveIntensity = r ? 2.5 : 0;
    },
    setPressed(s, t) {
      btns.Start.position.y = s ? 0.02 : 0.05;
      btns.Stop.position.y = t ? 0.02 : 0.05;
    },
  };
}
