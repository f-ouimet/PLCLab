import './style.css';
import { PlcRuntime } from './plc/runtime';
import { createScene } from './scene/scene';

const runtime = new PlcRuntime();
const runBtn = document.getElementById('run-btn') as HTMLButtonElement;
const stopBtn = document.getElementById('stop-btn') as HTMLButtonElement;
const status = document.getElementById('status') as HTMLSpanElement;
const scene = createScene(document.getElementById('scene-panel') as HTMLElement);

runBtn.addEventListener('click', () => runtime.run());
stopBtn.addEventListener('click', () => runtime.stop());

runtime.onStateChange((s) => {
  const running = s === 'RUNNING';
  runBtn.disabled = running;
  stopBtn.disabled = !running;
  status.textContent = s;
  status.classList.toggle('running', running);
  scene.setRunning(running);
});
