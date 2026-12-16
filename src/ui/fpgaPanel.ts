/**
 * "FPGA board" dialog: pick a board, click a signal then a pin to wire it,
 * preview the generated Verilog and constraints, and download the project.
 */
import type { Program } from '../plc';
import { allPins, BOARDS, type Board, type BoardPin } from '../fpga/boards';
import {
  autoAssign, buildProject, checkAssignment, defaultPinAssignment, pinAccepts, signalsOf,
  type Assignment, type FpgaProject, type Signal,
} from '../fpga/project';
import { compileToVerilog, VerilogCompileError, type VerilogResult } from '../fpga/verilog';
import { makeZip } from '../fpga/zip';

const SVG = 'http://www.w3.org/2000/svg';
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.append(e);
  return e;
};

export interface FpgaPanelHost {
  /** Compile the program in the editor; shows its own error and returns null on failure. */
  compile(): Program | null;
  machineId(): string;
  programName(): string;
}

export class FpgaPanel {
  private readonly dialog: HTMLDialogElement;
  private board: Board = BOARDS[0];
  private program: Program | null = null;
  private core: VerilogResult | null = null;
  private signals: Signal[] = [];
  private assignment: Assignment = {};
  private armed: string | null = null;
  private project: FpgaProject | null = null;
  private fileIdx = 0;

  private readonly boardSel: HTMLSelectElement;
  private readonly drawing: HTMLDivElement;
  private readonly sigTable: HTMLTableSectionElement;
  private readonly messages: HTMLDivElement;
  private readonly fileTabs: HTMLDivElement;
  private readonly code: HTMLPreElement;
  private readonly downloadBtn: HTMLButtonElement;
  private readonly note: HTMLParagraphElement;

  constructor(private readonly host: FpgaPanelHost) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'fpga';
    this.dialog.innerHTML = `
      <header class="fpga-head">
        <h2>FPGA board</h2>
        <label class="examples">Board <select class="fpga-board"></select></label>
        <span class="spacer"></span>
        <button class="fpga-auto">Auto-assign</button>
        <button class="fpga-clear">Clear pins</button>
        <button class="fpga-download run">⬇ Download project (.zip)</button>
        <button class="fpga-close" title="Close">✕</button>
      </header>
      <div class="fpga-body">
        <div class="fpga-left">
          <p class="muted fpga-help">Click a signal, then click a pin on the board. Inputs go to buttons or header pins, outputs to LEDs or header pins.</p>
          <div class="fpga-drawing"></div>
          <p class="muted fpga-note"></p>
        </div>
        <div class="fpga-right">
          <table class="io fpga-signals">
            <thead><tr><th>Signal</th><th>Pin</th><th title="LED on / button pressed when the pin is LOW">Active low</th><th title="Internal pull-up resistor (inputs)">Pull-up</th></tr></thead>
            <tbody></tbody>
          </table>
          <div class="fpga-messages"></div>
        </div>
      </div>
      <div class="fpga-files">
        <div class="fpga-file-tabs tabs"></div>
        <pre class="fpga-code"></pre>
      </div>`;
    document.body.append(this.dialog);
    const q = <T extends Element>(s: string) => this.dialog.querySelector(s) as T;
    this.boardSel = q('.fpga-board');
    this.drawing = q('.fpga-drawing');
    this.sigTable = q('.fpga-signals tbody');
    this.messages = q('.fpga-messages');
    this.fileTabs = q('.fpga-file-tabs');
    this.code = q('.fpga-code');
    this.downloadBtn = q('.fpga-download');
    this.note = q('.fpga-note');

    for (const b of BOARDS) this.boardSel.add(new Option(b.name, b.id));
    this.boardSel.addEventListener('change', () => this.selectBoard(this.boardSel.value));
    q<HTMLButtonElement>('.fpga-close').addEventListener('click', () => this.dialog.close());
    q<HTMLButtonElement>('.fpga-auto').addEventListener('click', () => {
      this.assignment = autoAssign(this.board, this.signals);
      this.changed();
    });
    q<HTMLButtonElement>('.fpga-clear').addEventListener('click', () => {
      this.assignment = {};
      this.changed();
    });
    this.downloadBtn.addEventListener('click', () => this.download());
  }

  /** Compile the current program and show the dialog. */
  open(): void {
    const prog = this.host.compile();
    if (!prog) return;
    this.program = prog;
    this.selectBoard(localStorage.getItem('plclab:v1:fpga-board') ?? BOARDS[0].id);
    this.dialog.showModal();
  }

  private storageKey(): string {
    return `plclab:v1:fpga:${this.host.machineId()}:${this.board.id}`;
  }

  private selectBoard(id: string): void {
    this.board = BOARDS.find((b) => b.id === id) ?? BOARDS[0];
    this.boardSel.value = this.board.id;
    localStorage.setItem('plclab:v1:fpga-board', this.board.id);
    this.note.textContent = this.board.note;
    this.armed = null;
    this.core = null;
    this.signals = [];
    try {
      this.core = compileToVerilog(this.program!, { clockHz: this.board.clock.hz });
      this.signals = signalsOf(this.core);
    } catch (e) {
      if (!(e instanceof VerilogCompileError)) throw e;
      this.messages.innerHTML = '';
      this.message('error', e.message);
    }
    const saved = localStorage.getItem(this.storageKey());
    let a: Assignment | null = null;
    try { a = saved ? (JSON.parse(saved) as Assignment) : null; } catch { a = null; }
    // Keep saved pins only for signals the program still has.
    this.assignment = a
      ? Object.fromEntries(Object.entries(a).filter(([k]) => this.signals.some((s) => s.id === k)))
      : autoAssign(this.board, this.signals);
    this.changed();
  }

  private changed(): void {
    localStorage.setItem(this.storageKey(), JSON.stringify(this.assignment));
    this.renderDrawing();
    this.renderSignals();
    this.regenerate();
  }

  private assign(sigId: string, pin: BoardPin | null): void {
    const sig = this.signals.find((s) => s.id === sigId);
    if (!sig) return;
    if (!pin) {
      delete this.assignment[sigId];
    } else {
      // A pin carries one signal: take it from whoever had it.
      for (const [k, v] of Object.entries(this.assignment)) if (v.loc === pin.loc) delete this.assignment[k];
      this.assignment[sigId] = defaultPinAssignment(pin, sig.dir);
    }
    this.armed = null;
    this.changed();
  }

  private signalOnPin(loc: string): Signal | undefined {
    return this.signals.find((s) => this.assignment[s.id]?.loc === loc);
  }

  // ---------- Board drawing ----------
  private renderDrawing(): void {
    const b = this.board;
    const armedSig = this.signals.find((s) => s.id === this.armed);
    const svg = svgEl('svg', { viewBox: `0 0 ${b.size.w} ${b.size.h + 20}`, class: 'board-svg' });
    svgEl('rect', { x: 5, y: 5, width: b.size.w - 10, height: b.size.h - 10, rx: 14, class: 'pcb' }, svg);
    // FPGA chip and USB connector, just for orientation.
    const vertical = b.id === 'ice40hx8k';
    const chip = svgEl('rect', { x: b.size.w / 2 - 55, y: vertical ? 110 : b.size.h / 2 - 55, width: 110, height: 90, rx: 4, class: 'chip' }, svg);
    chip.append(Object.assign(document.createElementNS(SVG, 'title'), { textContent: b.fpga }));
    svgEl('text', { x: b.size.w / 2, y: vertical ? 160 : b.size.h / 2 - 5, class: 'chip-text' }, svg).textContent = vertical ? 'iCE40 HX8K' : 'GW1NR-9';
    if (vertical) {
      svgEl('rect', { x: b.size.w / 2 - 25, y: b.size.h - 45, width: 50, height: 40, rx: 3, class: 'usb' }, svg);
      svgEl('text', { x: b.size.w / 2, y: b.size.h - 22, class: 'usb-text' }, svg).textContent = 'USB';
    } else {
      svgEl('rect', { x: 0, y: b.size.h / 2 - 25, width: 40, height: 50, rx: 3, class: 'usb' }, svg);
      svgEl('text', { x: 20, y: b.size.h / 2 + 4, class: 'usb-text' }, svg).textContent = 'USB';
    }
    for (const [name, r] of Object.entries(b.headers ?? {})) {
      svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 3, class: 'header' }, svg);
      svgEl('text', { x: r.x + r.w / 2, y: r.y - 6, class: 'header-name' }, svg).textContent = name;
    }

    for (const pp of b.powerPins ?? []) {
      const sq = svgEl('rect', { x: pp.x - 6, y: pp.y - 6, width: 12, height: 12, rx: 2, class: 'power-pin' }, svg);
      sq.append(Object.assign(document.createElementNS(SVG, 'title'), { textContent: 'Power or ground' }));
    }

    // Header signal labels sit in the board's free middle area, joined by a leader line.
    const leaderRows = new Map<string, number>();
    const drawPin = (pin: BoardPin) => {
      const { x, y } = pin;
      const r = pin.kind === 'gpio' ? (pin.header ? 9 : 7) : 9;
      const sig = pin.reserved ? undefined : this.signalOnPin(pin.loc);
      const ok = !armedSig || pinAccepts(pin, armedSig.dir);
      const g = svgEl('g', {
        class: `pin ${pin.kind} ${pin.reserved ? 'reserved' : ''} ${sig ? 'used' : ''} ${armedSig ? (ok ? 'target' : 'blocked') : ''}`,
        transform: `translate(${x},${y})`,
      }, svg);
      if (pin.kind === 'button') svgEl('rect', { x: -r - 4, y: -r - 4, width: 2 * r + 8, height: 2 * r + 8, rx: 4 }, g);
      else svgEl('circle', { r }, g);
      const title = document.createElementNS(SVG, 'title');
      const where = pin.header ? `Ball ${pin.loc} (${pin.header})` : `${pin.kind === 'gpio' ? 'Pin' : pin.label + ', pin'} ${pin.loc}`;
      title.textContent = `${where}${pin.reserved ? `: ${pin.reserved}` : sig ? ` → ${sig.label}` : ''}`;
      g.append(title);
      if (pin.header) svgEl('text', { y: 3, class: 'ball-name' }, g).textContent = pin.loc;
      else if (pin.kind !== 'gpio') svgEl('text', { y: pin.kind === 'button' ? -r - 9 : r + 13, class: 'pin-label' }, g).textContent = pin.label;
      if (sig && pin.header) {
        const left = x < b.size.w / 2;
        const lx = left ? 170 : b.size.w - 170;
        const n = leaderRows.get(`${left}${y}`) ?? 0;
        leaderRows.set(`${left}${y}`, n + 1);
        const ly = y + n * 11;
        svgEl('path', { d: `M${x + (left ? r : -r)},${y} L${lx + (left ? -8 : 8)},${ly}`, class: `leader ${sig.dir}` }, svg);
        svgEl('text', { x: lx, y: ly + 4, class: `sig-label ${sig.dir} ${left ? 'angled' : 'end'}` }, svg).textContent = sig.label;
      } else if (sig) {
        // Angled labels so neighbouring pins don't overlap.
        const below = pin.kind === 'led' || (pin.kind === 'gpio' && y < b.size.h / 2);
        const dy = pin.kind === 'led' ? r + 24 : pin.kind === 'button' ? -r - 22 : below ? r + 18 : -r - 18;
        const t = svgEl('text', {
          transform: `translate(0,${dy}) rotate(${pin.kind === 'button' ? 0 : below ? 35 : -35})`,
          class: `sig-label ${sig.dir} ${pin.kind === 'button' ? '' : 'angled'}`,
        }, g);
        t.textContent = sig.label;
      }
      g.addEventListener('click', () => {
        if (pin.reserved) return;
        if (armedSig) {
          if (ok) this.assign(armedSig.id, pin);
        } else if (sig) {
          this.armed = sig.id;
          this.renderDrawing();
          this.renderSignals();
        }
      });
    };
    for (const p of b.pins) {
      if (p.kind === 'gpio' && !p.header) {
        svgEl('text', { x: p.x, y: p.y < b.size.h / 2 ? p.y + 22 : p.y - 14, class: 'pin-num' }, svg).textContent = p.loc;
      }
      drawPin(p);
    }
    this.drawing.replaceChildren(svg);
  }

  // ---------- Signal table ----------
  private renderSignals(): void {
    this.sigTable.replaceChildren();
    const pins = allPins(this.board);
    for (const s of this.signals) {
      const tr = this.sigTable.insertRow();
      tr.className = `${this.armed === s.id ? 'armed' : ''} ${s.id.startsWith('@') ? 'special' : ''}`;
      const name = tr.insertCell();
      name.className = 'name';
      name.innerHTML = `${s.label} <span class="dir">${s.dir === 'input' ? 'IN' : 'OUT'}</span>`;
      if (s.help) name.title = s.help;
      name.addEventListener('click', () => {
        this.armed = this.armed === s.id ? null : s.id;
        this.renderDrawing();
        this.renderSignals();
      });

      const pa = this.assignment[s.id];
      const sel = document.createElement('select');
      sel.add(new Option('not wired', ''));
      for (const p of pins.filter((x) => pinAccepts(x, s.dir))) {
        const other = this.signalOnPin(p.loc);
        const label = p.header ? `${p.loc} · ${p.header}` : p.kind === 'gpio' ? `pin ${p.loc}` : `${p.label} (pin ${p.loc})`;
        sel.add(new Option(other && other.id !== s.id ? `${label} · ${other.label}` : label, p.loc));
      }
      sel.value = pa?.loc ?? '';
      sel.addEventListener('change', () => this.assign(s.id, pins.find((p) => p.loc === sel.value) ?? null));
      tr.insertCell().append(sel);

      const check = (field: 'invert' | 'pullUp', enabled: boolean) => {
        const cell = tr.insertCell();
        if (!enabled) return;
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = pa[field];
        cb.addEventListener('change', () => {
          pa[field] = cb.checked;
          this.changed();
        });
        cell.append(cb);
      };
      check('invert', !!pa);
      check('pullUp', !!pa && s.dir === 'input');
    }
  }

  // ---------- Generated files ----------
  private message(kind: 'error' | 'warn', text: string): void {
    const d = document.createElement('div');
    d.className = kind === 'error' ? 'error' : 'fpga-warn';
    d.textContent = text;
    this.messages.append(d);
  }

  private regenerate(): void {
    this.project = null;
    if (!this.core) {
      this.downloadBtn.disabled = true;
      this.fileTabs.replaceChildren();
      this.code.textContent = '';
      return;
    }
    this.messages.replaceChildren();
    const errors = checkAssignment(this.board, this.signals, this.assignment);
    for (const e of errors) this.message('error', e);
    if (!errors.length) {
      this.project = buildProject(this.program!, this.board, this.assignment, { programName: this.host.programName() });
      for (const w of this.project.warnings) this.message('warn', w);
    }
    this.downloadBtn.disabled = !this.project;
    const files = this.project?.files ?? [];
    this.fileIdx = Math.min(this.fileIdx, Math.max(files.length - 1, 0));
    this.fileTabs.replaceChildren(...files.map((f, i) => {
      const t = document.createElement('button');
      t.className = `tab ${i === this.fileIdx ? 'active' : ''}`;
      t.textContent = f.name;
      t.addEventListener('click', () => { this.fileIdx = i; this.regenerate(); });
      return t;
    }));
    this.code.textContent = files[this.fileIdx]?.text ?? '';
  }

  private download(): void {
    if (!this.project) return;
    const folder = `plclab-${this.host.machineId()}-${this.board.id}`;
    const zip = makeZip(this.project.files.map((f) => ({ name: `${folder}/${f.name}`, text: f.text })));
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${folder}.zip` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
