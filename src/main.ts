import './style.css';
import {
  compileLadder, compileSt, LadderCompileError, PlcRuntime, StSyntaxError, type LadderProgram, type Program,
} from './plc';
import { EXAMPLES, MEMORY_BITS } from './examples';
import { createScene } from './scene/scene';
import { IO_DESCRIPTIONS, Station, STATION_IO } from './scene/station';
import { LadderEditor } from './ui/ladderEditor';
import { StEditor } from './ui/stEditor';

type Lang = 'ladder' | 'st';
const STORAGE_KEY = 'plclab:v1';

const runtime = new PlcRuntime();
const station = new Station();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const runBtn = $<HTMLButtonElement>('run-btn');
const stopBtn = $<HTMLButtonElement>('stop-btn');
const status = $<HTMLSpanElement>('status');
const hud = $<HTMLDivElement>('hud');
const errorBox = $<HTMLDivElement>('error');
const view = createScene($('scene-panel'), station);

// ---------- Editors + saved state ----------
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { lang: Lang; ladder: LadderProgram; st: string } | null;
  } catch {
    return null;
  }
})();
let lang: Lang = saved?.lang ?? 'ladder';
const save = () =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ lang, ladder: ladder.program, st: st.value }));

const ioNames = (dir?: 'input' | 'output') => STATION_IO.filter((v) => !dir || v.scope === dir).map((v) => v.name);
const ladder = new LadderEditor($('ladder-editor'), {
  readableTags: () => [...ioNames(), ...MEMORY_BITS.map((m) => m.name)],
  writableTags: () => [...ioNames('output'), ...MEMORY_BITS.map((m) => m.name)],
  onChange: () => { hideError(); save(); },
});
const st = new StEditor($('st-editor'), () => { hideError(); save(); });
ladder.load(saved?.ladder ?? EXAMPLES.find((e) => e.lang === 'ladder')!.ladder!);
st.value = saved?.st ?? EXAMPLES.find((e) => e.lang === 'st')!.st!;

function setLang(l: Lang): void {
  lang = l;
  for (const el of document.querySelectorAll<HTMLElement>('[data-lang]')) {
    el.classList.toggle('active', el.dataset.lang === l);
  }
  hideError();
  save();
}
for (const tab of document.querySelectorAll<HTMLButtonElement>('.tab')) {
  tab.addEventListener('click', () => {
    if (runtime.runState === 'RUNNING') return;
    setLang(tab.dataset.lang as Lang);
  });
}
setLang(lang);

// Examples menu
const exSel = $<HTMLSelectElement>('examples');
exSel.add(new Option('Load an example…', ''));
EXAMPLES.forEach((e, i) => exSel.add(new Option(e.description ? `${e.name}: ${e.description}` : e.name, String(i))));
exSel.addEventListener('change', () => {
  const ex = EXAMPLES[Number(exSel.value)];
  exSel.value = '';
  if (!ex) return;
  runtime.stop();
  if (ex.lang === 'ladder') ladder.load(ex.ladder!);
  else st.value = ex.st!;
  station.reset();
  setLang(ex.lang);
});

// ---------- Errors ----------
function showError(msg: string): void {
  errorBox.textContent = msg;
  errorBox.hidden = false;
}
function hideError(): void {
  errorBox.hidden = true;
}

function compile(): Program | null {
  try {
    return lang === 'ladder' ? compileLadder(ladder.program, STATION_IO, MEMORY_BITS) : compileSt(st.value, STATION_IO);
  } catch (e) {
    if (e instanceof StSyntaxError) {
      showError(e.message);
      st.showError(e.line, e.col);
    } else if (e instanceof LadderCompileError) {
      showError(e.message);
      ladder.select(e.elementId ?? null);
    } else throw e;
    return null;
  }
}

// ---------- Run / Stop ----------
runBtn.addEventListener('click', () => {
  const prog = compile();
  if (!prog) return;
  hideError();
  runtime.load(prog);
  runtime.run();
});
stopBtn.addEventListener('click', () => runtime.stop());

const peek = (name: string) => {
  const dot = name.indexOf('.');
  return dot < 0 ? runtime.peek(name) : runtime.peekFb(name.slice(0, dot), name.slice(dot + 1));
};

runtime.onStateChange((s) => {
  const running = s === 'RUNNING';
  runBtn.disabled = running;
  stopBtn.disabled = !running;
  status.textContent = s;
  status.classList.toggle('running', running);
  status.classList.toggle('fault', s === 'FAULT');
  if (s === 'FAULT') showError(`PLC fault: ${runtime.lastError}`);
  ladder.setRunning(running && lang === 'ladder', peek);
  st.setReadOnly(running);
});

// ---------- I/O table ----------
const dots = new Map<string, HTMLSpanElement>();
const table = $<HTMLTableElement>('io-table');
for (const v of STATION_IO) {
  const tr = table.insertRow();
  const dot = document.createElement('span');
  dot.className = 'dot';
  dots.set(v.name, dot);
  tr.insertCell().append(dot);
  const name = tr.insertCell();
  name.className = 'name';
  name.innerHTML = `${v.name} <span class="dir">${v.scope === 'input' ? 'IN' : 'OUT'}</span>`;
  const desc = tr.insertCell();
  desc.className = 'desc';
  desc.textContent = IO_DESCRIPTIONS[v.name];
}

// ---------- Main loop: sensors → PLC scans → actuators → physics → render ----------
let last = performance.now();
let sinceRefresh = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  const inputs = station.readInputs();
  for (const [k, v] of Object.entries(inputs)) runtime.setInput(k, v);
  runtime.tick(dt * 1000);
  station.writeOutputs((n) => runtime.getOutput(n));
  station.step(dt);
  view.update(dt);

  sinceRefresh += dt;
  if (sinceRefresh > 0.1) {
    sinceRefresh = 0;
    ladder.refresh();
    for (const v of STATION_IO) {
      const on = v.scope === 'input' ? inputs[v.name] : runtime.getOutput(v.name);
      dots.get(v.name)!.classList.toggle('on', Boolean(on));
    }
    const c = station.counts;
    hud.textContent = `Good ${c.good}   Rejected ${c.reject}   Mistakes ${c.mistakes}`;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// `?autostart` in the URL: run the PLC and press Start, handy for demos and kiosks.
if (new URLSearchParams(location.search).has('autostart')) {
  runBtn.click();
  station.startPressed = true;
  setTimeout(() => (station.startPressed = false), 200);
}
