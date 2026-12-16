import './style.css';
import { compileSt, PlcRuntime } from './plc';
import { createScene } from './scene/scene';
import { DEMO_ST, IO_DESCRIPTIONS, Station, STATION_IO } from './scene/station';

const runtime = new PlcRuntime();
const station = new Station();
runtime.load(compileSt(DEMO_ST, STATION_IO));

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const runBtn = $<HTMLButtonElement>('run-btn');
const stopBtn = $<HTMLButtonElement>('stop-btn');
const status = $<HTMLSpanElement>('status');
const hud = $<HTMLDivElement>('hud');
$<HTMLPreElement>('program').textContent = DEMO_ST;
const view = createScene($('scene-panel'), station);

// I/O table with a live indicator dot per signal.
const dots = new Map<string, HTMLSpanElement>();
const table = $<HTMLTableElement>('io-table');
for (const v of STATION_IO) {
  const tr = table.insertRow();
  const dot = document.createElement('span');
  dot.className = 'dot';
  dots.set(v.name, dot);
  tr.insertCell().append(dot);
  tr.insertCell().innerHTML = `${v.name} <span class="dir">${v.scope === 'input' ? 'IN' : 'OUT'}</span>`;
  tr.cells[1].className = 'name';
  tr.insertCell().textContent = IO_DESCRIPTIONS[v.name];
  tr.cells[2].className = 'desc';
}

runBtn.addEventListener('click', () => runtime.run());
stopBtn.addEventListener('click', () => runtime.stop());

runtime.onStateChange((s) => {
  const running = s === 'RUNNING';
  runBtn.disabled = running;
  stopBtn.disabled = !running;
  status.textContent = s === 'FAULT' ? `FAULT: ${runtime.lastError}` : s;
  status.classList.toggle('running', running);
  status.classList.toggle('fault', s === 'FAULT');
});

// Main loop: machine sensors → PLC scans → actuators → physics → render.
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const inputs = station.readInputs();
  for (const [k, v] of Object.entries(inputs)) runtime.setInput(k, v);
  runtime.tick(dt * 1000);
  station.writeOutputs((n) => runtime.getOutput(n));
  station.step(dt);
  view.update(dt);

  for (const v of STATION_IO) {
    const on = v.scope === 'input' ? inputs[v.name] : runtime.getOutput(v.name);
    dots.get(v.name)!.classList.toggle('on', Boolean(on));
  }
  const c = station.counts;
  hud.textContent = `Good ${c.good}   Rejected ${c.reject}   Mistakes ${c.mistakes}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// `?autostart` in the URL: run the PLC and press Start, handy for demos and kiosks.
if (new URLSearchParams(location.search).has('autostart')) {
  runtime.run();
  station.startPressed = true;
  setTimeout(() => (station.startPressed = false), 200);
}
