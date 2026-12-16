import './style.css';
import { PlcRuntime } from './plc';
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
  status.textContent = s === 'FAULT' ? `FAULT: ${runtime.lastError}` : s;
  status.classList.toggle('running', running);
  scene.setRunning(running);
});

// Drive the PLC scan cycle from the browser's frame clock.
let last = performance.now();
function frame(now: number): void {
  runtime.tick(now - last);
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
