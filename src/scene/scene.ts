import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Placeholder 3D view: floor, lights and a conveyor-shaped block. The real station arrives in step 3. */
export function createScene(container: HTMLElement): { setRunning(r: boolean): void } {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x20252c);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(4, 3.5, 6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.5, 0);
  controls.update();

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(5, 8, 4);
  scene.add(sun);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.MeshStandardMaterial({ color: 0x3a3f47 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  scene.add(new THREE.GridHelper(20, 20, 0x555555, 0x444444));

  const belt = new THREE.Mesh(
    new THREE.BoxGeometry(5, 0.2, 1),
    new THREE.MeshStandardMaterial({ color: 0x222222 }),
  );
  belt.position.y = 0.8;
  scene.add(belt);

  const box = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.5, 0.5),
    new THREE.MeshStandardMaterial({ color: 0xc8a165 }),
  );
  box.position.set(-2, 1.15, 0);
  scene.add(box);

  let running = false;
  const timer = new THREE.Timer();

  function resize(): void {
    const { clientWidth: w, clientHeight: h } = container;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = timer.getDelta();
    if (running) {
      box.position.x += dt * 1.0;
      if (box.position.x > 2.25) box.position.x = -2.25;
    }
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    setRunning(r: boolean) {
      running = r;
    },
  };
}
