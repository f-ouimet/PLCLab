import './style.css';
import {
  compileLadder, compileSt, LadderCompileError, PlcRuntime, StSyntaxError, type LadderProgram, type Program, type Value,
} from './plc';
import { MACHINES, MEMORY_BITS, type Machine } from './machines';
import type { MachineView } from './machines/machine';
import { ChallengeRun } from './machines/challengeRunner';
import { BridgeClient, defaultBridgeUrl, type BridgeStatus } from './bridge/client';
import { buildIoMap, ignitionPath, modbusRef, openPlcAddress } from './bridge/ioMap';
import { LadderEditor } from './ui/ladderEditor';
import { StEditor } from './ui/stEditor';
import { FpgaPanel } from './ui/fpgaPanel';

type Lang = 'ladder' | 'st';
interface Saved { lang: Lang; ladder: LadderProgram; st: string }
const storageKey = (machineId: string) => `plclab:v1:${machineId}`;

const runtime = new PlcRuntime();
let machine!: Machine;
let view: MachineView | null = null;
let lang: Lang = 'ladder';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const runBtn = $<HTMLButtonElement>('run-btn');
const stopBtn = $<HTMLButtonElement>('stop-btn');
const status = $<HTMLSpanElement>('status');
const hud = $<HTMLDivElement>('hud');
const errorBox = $<HTMLDivElement>('error');
const scenePanel = $<HTMLElement>('scene-panel');
const exSel = $<HTMLSelectElement>('examples');
const machineSel = $<HTMLSelectElement>('machine');
const table = $<HTMLTableElement>('io-table');
const dots = new Map<string, HTMLSpanElement>();
const chSel = $<HTMLSelectElement>('challenge-select');
const chTask = $<HTMLParagraphElement>('challenge-task');
const chHint = $<HTMLParagraphElement>('challenge-hint');
const chStart = $<HTMLButtonElement>('challenge-start');
const chStatus = $<HTMLSpanElement>('challenge-status');
const chProgress = $<HTMLSpanElement>('challenge-progress');
const faultsBox = $<HTMLDetailsElement>('faults');
const faultList = $<HTMLDivElement>('fault-list');
let challengeRun: ChallengeRun | null = null;
type Mode = 'builtin' | 'external';
let mode: Mode = 'builtin';
let bridge: BridgeClient | null = null;
const modeSel = $<HTMLSelectElement>('plc-mode');
const editorPanel = $<HTMLElement>('editor-panel');
const externalPanel = $<HTMLDivElement>('external-panel');
const bridgeUrl = $<HTMLInputElement>('bridge-url');
const bridgeBtn = $<HTMLButtonElement>('bridge-connect');
const bridgeStatus = $<HTMLSpanElement>('bridge-status');
const mapTable = $<HTMLTableSectionElement>('map-table');
bridgeUrl.value = localStorage.getItem('plclab:v1:bridge-url') ?? defaultBridgeUrl();
const DONE_KEY = 'plclab:v1:done';
const doneSet = (): Set<string> => new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]);

// ---------- Editors ----------
const ioNames = (dir?: 'input' | 'output') => machine.io.filter((v) => !dir || v.scope === dir).map((v) => v.name);
const ladder = new LadderEditor($('ladder-editor'), {
  readableTags: () => [...ioNames(), ...MEMORY_BITS.map((m) => m.name)],
  writableTags: () => [...ioNames('output'), ...MEMORY_BITS.map((m) => m.name)],
  onChange: () => { hideError(); save(); },
});
const st = new StEditor($('st-editor'), () => { hideError(); save(); });

function save(): void {
  const data: Saved = { lang, ladder: ladder.program, st: st.value };
  localStorage.setItem(storageKey(machine.id), JSON.stringify(data));
}

function loadSaved(id: string): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null') as Saved | null;
  } catch {
    return null;
  }
}

function setLang(l: Lang): void {
  lang = l;
  for (const el of document.querySelectorAll<HTMLElement>('[data-lang]')) el.classList.toggle('active', el.dataset.lang === l);
  hideError();
  save();
}
for (const tab of document.querySelectorAll<HTMLButtonElement>('.tab')) {
  tab.addEventListener('click', () => {
    if (runtime.runState !== 'RUNNING') setLang(tab.dataset.lang as Lang);
  });
}

// ---------- Machine switching ----------
for (const m of MACHINES) machineSel.add(new Option(m.name, m.id));
machineSel.addEventListener('change', () => {
  selectMachine(machineSel.value);
  const url = new URL(location.href);
  url.searchParams.set('machine', machineSel.value);
  history.replaceState(null, '', url);
});

function selectMachine(id: string): void {
  const entry = MACHINES.find((m) => m.id === id) ?? MACHINES[0];
  runtime.stop();
  view?.dispose();
  machine = entry.create();
  machineSel.value = entry.id;
  view = machine.createView(scenePanel);

  // Programs: saved ones for this machine, else its first examples.
  const saved = loadSaved(machine.id);
  ladder.load(saved?.ladder ?? machine.examples.find((e) => e.lang === 'ladder')!.ladder!);
  st.value = saved?.st ?? machine.examples.find((e) => e.lang === 'st')!.st!;
  lang = saved?.lang ?? 'ladder';
  setLang(lang);

  exSel.replaceChildren(new Option('Load an example…', ''));
  machine.examples.forEach((e, i) => exSel.add(new Option(e.description ? `${e.name}: ${e.description}` : e.name, String(i))));

  table.replaceChildren();
  dots.clear();
  for (const v of machine.io) {
    const tr = table.insertRow();
    const dot = document.createElement('span');
    dot.className = 'dot';
    dots.set(v.name, dot);
    tr.insertCell().append(dot);
    const name = tr.insertCell();
    name.className = 'name';
    name.innerHTML = `${v.name} <span class="dir">${v.scope === 'input' ? 'IN' : 'OUT'}${v.type === 'BOOL' ? '' : ` ${v.type}`}</span>`;
    const desc = tr.insertCell();
    desc.className = 'desc';
    desc.textContent = machine.descriptions[v.name] ?? '';
  }

  challengeRun = null;
  renderChallenges();
  renderFaults();
  renderMap();
  if (bridge) connectBridge();
}

// ---------- External PLC (bridge) ----------
function renderMap(): void {
  mapTable.replaceChildren();
  for (const e of buildIoMap(machine.io)) {
    const tr = mapTable.insertRow();
    const label = e.dir === 'command' ? `${e.name} (HMI button)` : `${e.name} ${e.dir === 'input' ? 'IN' : 'OUT'}`;
    for (const text of [label, `${modbusRef(e)} (${e.table.toUpperCase()} ${e.addr})`, openPlcAddress(e), ignitionPath(e)]) {
      tr.insertCell().textContent = text;
    }
  }
}

function showBridgeStatus(s: BridgeStatus): void {
  const polling = s.lastRequestMs !== null && s.lastRequestMs < 3000;
  bridgeStatus.className = `bridge-status ${s.state === 'connected' ? (polling ? 'ok' : 'warn') : ''}`;
  bridgeStatus.textContent =
    s.state === 'disconnected' ? 'Disconnected (is the bridge running?)'
    : s.state === 'connecting' ? 'Connecting…'
    : polling ? `Bridge connected · ${s.modbusClients} Modbus client${s.modbusClients === 1 ? '' : 's'} polling`
    : 'Bridge connected · waiting for a PLC to poll';
  bridgeBtn.textContent = s.state === 'disconnected' && !bridge ? 'Connect' : 'Disconnect';
  if (mode === 'external') {
    status.textContent = polling ? 'EXTERNAL PLC' : 'EXTERNAL (no PLC)';
    status.className = `status ${polling ? 'running' : ''}`;
  }
}

function connectBridge(): void {
  bridge?.disconnect();
  localStorage.setItem('plclab:v1:bridge-url', bridgeUrl.value);
  bridge = new BridgeClient(bridgeUrl.value, machine.id, buildIoMap(machine.io));
  bridge.onStatus = showBridgeStatus;
  bridge.connect();
}

bridgeBtn.addEventListener('click', () => {
  if (bridge) {
    bridge.disconnect();
    bridge = null;
    showBridgeStatus({ state: 'disconnected', modbusClients: 0, lastRequestMs: null });
  } else connectBridge();
});

modeSel.addEventListener('change', () => setMode(modeSel.value as Mode));
function setMode(m: Mode): void {
  mode = m;
  modeSel.value = m;
  runtime.stop();
  const ext = m === 'external';
  editorPanel.classList.toggle('external-mode', ext);
  externalPanel.hidden = !ext;
  runBtn.hidden = stopBtn.hidden = ext;
  if (ext) {
    if (!bridge) connectBridge();
    showBridgeStatus(bridge!.status);
  } else {
    bridge?.disconnect();
    bridge = null;
    status.textContent = runtime.runState;
    status.className = 'status';
  }
}

function renderChallenges(): void {
  const done = doneSet();
  const keep = chSel.value;
  chSel.replaceChildren(...machine.challenges.map((c) => new Option(`${done.has(c.id) ? '✓ ' : ''}${c.title}`, c.id)));
  if (machine.challenges.some((c) => c.id === keep)) chSel.value = keep;
  chProgress.textContent = `${machine.challenges.filter((c) => done.has(c.id)).length} / ${machine.challenges.length} done`;
  showChallenge();
}

function showChallenge(): void {
  const c = machine.challenges.find((x) => x.id === chSel.value);
  chTask.textContent = c?.task ?? '';
  chHint.textContent = c?.hint ?? 'No hint for this one. You can do it!';
  chStatus.textContent = '';
  chStatus.className = 'challenge-status';
}
chSel.addEventListener('change', showChallenge);

chStart.addEventListener('click', () => {
  const c = machine.challenges.find((x) => x.id === chSel.value);
  if (!c) return;
  if (mode === 'external') {
    challengeRun = new ChallengeRun(machine, c); // your external PLC is judged as-is
    renderFaults();
    return;
  }
  const prog = compile();
  if (!prog) return;
  hideError();
  runtime.load(prog);
  challengeRun = new ChallengeRun(machine, c); // resets the machine
  renderFaults();
  runtime.run();
});

function renderFaults(): void {
  faultList.replaceChildren();
  for (const f of machine.faults) {
    const l = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = machine.activeFaults.has(f.id);
    cb.disabled = !!challengeRun && !challengeRun.done;
    cb.addEventListener('change', () => {
      if (cb.checked) machine.activeFaults.add(f.id);
      else machine.activeFaults.delete(f.id);
      faultsBox.classList.toggle('active', machine.activeFaults.size > 0);
    });
    const text = document.createElement('span');
    text.innerHTML = `${f.label}<small>${f.description}</small>`;
    l.append(cb, text);
    faultList.append(l);
  }
  faultsBox.classList.toggle('active', machine.activeFaults.size > 0);
}

function updateChallenge(dt: number): void {
  if (!challengeRun || challengeRun.done) return;
  const st = challengeRun.step(dt);
  if (st.state === 'running') {
    chStatus.textContent = `⏱ ${challengeRun.t.toFixed(0)} s  ${st.message ?? ''}`;
    chStatus.className = 'challenge-status';
    return;
  }
  chStatus.textContent = `${st.state === 'pass' ? '✅ Passed' : '❌ Failed'}: ${st.message}`;
  chStatus.className = `challenge-status ${st.state}`;
  if (st.state === 'pass') {
    const done = doneSet();
    done.add(challengeRun.challenge.id);
    localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
    renderChallenges();
    chStatus.textContent = `✅ Passed: ${st.message}`;
    chStatus.className = 'challenge-status pass';
  }
  renderFaults();
}

exSel.addEventListener('change', () => {
  const ex = machine.examples[Number(exSel.value)];
  exSel.value = '';
  if (!ex) return;
  runtime.stop();
  if (ex.lang === 'ladder') ladder.load(ex.ladder!);
  else st.value = ex.st!;
  machine.reset();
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
    return lang === 'ladder' ? compileLadder(ladder.program, machine.io, MEMORY_BITS) : compileSt(st.value, machine.io);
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

// ---------- FPGA export ----------
const fpga = new FpgaPanel({
  compile: () => {
    const prog = compile();
    if (prog) hideError();
    return prog;
  },
  machineId: () => machine.id,
  programName: () => `${machine.name} (${lang === 'ladder' ? 'ladder' : 'Structured Text'})`,
});
$<HTMLButtonElement>('fpga-btn').addEventListener('click', () => fpga.open());

// ---------- Run / Stop ----------
runBtn.addEventListener('click', () => {
  const prog = compile();
  if (!prog) return;
  hideError();
  runtime.load(prog);
  runtime.run();
});
stopBtn.addEventListener('click', () => {
  runtime.stop();
  if (challengeRun && !challengeRun.done) {
    challengeRun = null;
    chStatus.textContent = 'Challenge cancelled.';
    chStatus.className = 'challenge-status';
    renderFaults();
  }
});

const peek = (name: string) => {
  const dot = name.indexOf('.');
  return dot < 0 ? runtime.peek(name) : runtime.peekFb(name.slice(0, dot), name.slice(dot + 1));
};

runtime.onStateChange((s) => {
  const running = s === 'RUNNING';
  runBtn.disabled = running;
  stopBtn.disabled = !running;
  machineSel.disabled = running;
  chStart.disabled = running;
  status.textContent = s;
  status.classList.toggle('running', running);
  status.classList.toggle('fault', s === 'FAULT');
  if (s === 'FAULT') showError(`PLC fault: ${runtime.lastError}`);
  ladder.setRunning(running && lang === 'ladder', peek);
  st.setReadOnly(running);
});

// ---------- Main loop: sensors → PLC scans → actuators → physics → render ----------
let last = performance.now();
let sinceRefresh = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (mode === 'external' || runtime.runState === 'RUNNING') updateChallenge(dt);
  const inputs = machine.readInputs();
  let outputOf: (name: string) => Value;
  if (mode === 'external' && bridge) {
    // HMI buttons written by Ignition (coils 100+) act like pressing the panel buttons.
    for (const [k, v] of Object.entries(bridge.remote)) if (v) inputs[k] = true;
    bridge.sendInputs(inputs);
    const out = bridge.outputs;
    outputOf = (n) => out[n] ?? false;
  } else {
    for (const [k, v] of Object.entries(inputs)) runtime.setInput(k, v);
    runtime.tick(dt * 1000);
    outputOf = (n) => runtime.getOutput(n);
  }
  machine.writeOutputs(outputOf);
  machine.step(dt);
  view?.update(dt);

  sinceRefresh += dt;
  if (sinceRefresh > 0.1) {
    sinceRefresh = 0;
    ladder.refresh();
    for (const v of machine.io) {
      const val = v.scope === 'input' ? inputs[v.name] : outputOf(v.name);
      const dot = dots.get(v.name)!;
      if (v.type === 'BOOL') dot.classList.toggle('on', Boolean(val));
      else dot.title = String(val);
    }
    hud.textContent = machine.summary();
  }
  requestAnimationFrame(frame);
}

const params = new URLSearchParams(location.search);
selectMachine(params.get('machine') ?? 'sorter');
if (params.get('plc') === 'external') setMode('external');
requestAnimationFrame(frame);

// `?autostart` in the URL: run the PLC and press Start, handy for demos and kiosks.
if (params.has('autostart')) {
  runBtn.click();
  machine.press('Start', true);
  setTimeout(() => machine.press('Start', false), 200);
}
