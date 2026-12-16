/**
 * SVG ladder editor.
 *
 * Drag a part from the palette onto a slot (or click a part, then click a slot).
 * Click an element to edit it in the properties box. While the PLC runs, editing
 * is locked and energised elements light up from the runtime's power-flow tags.
 */
import { powerTag, type Coil, type CoilKind, type ContactKind, type Element, type FbType, type LadderProgram, type Network, type Rung, type Value } from '../plc';
import { parseDuration } from '../plc/st/lexer';

const CELL_W = 96;
const ROW_H = 64;
const RAIL_X = 16;
const TOP = 12;
const SVG_NS = 'http://www.w3.org/2000/svg';

type PaletteItem =
  | { kind: 'contact'; contact: ContactKind }
  | { kind: 'box'; fb: FbType }
  | { kind: 'parallel' }
  | { kind: 'coil'; coil: CoilKind };

const PALETTE: { item: PaletteItem; label: string; title: string }[] = [
  { item: { kind: 'contact', contact: 'NO' }, label: '-| |-', title: 'Normally open contact: passes power when the tag is TRUE' },
  { item: { kind: 'contact', contact: 'NC' }, label: '-|/|-', title: 'Normally closed contact: passes power when the tag is FALSE' },
  { item: { kind: 'contact', contact: 'P' }, label: '-|P|-', title: 'Rising edge: passes power for one scan when the tag turns TRUE' },
  { item: { kind: 'contact', contact: 'N' }, label: '-|N|-', title: 'Falling edge: passes power for one scan when the tag turns FALSE' },
  { item: { kind: 'parallel' }, label: 'Branch', title: 'Parallel branch (OR)' },
  { item: { kind: 'box', fb: 'TON' }, label: 'TON', title: 'On-delay timer' },
  { item: { kind: 'box', fb: 'TOF' }, label: 'TOF', title: 'Off-delay timer' },
  { item: { kind: 'box', fb: 'TP' }, label: 'TP', title: 'Pulse timer' },
  { item: { kind: 'box', fb: 'CTU' }, label: 'CTU', title: 'Up counter' },
  { item: { kind: 'box', fb: 'CTD' }, label: 'CTD', title: 'Down counter' },
  { item: { kind: 'box', fb: 'PID' }, label: 'PID', title: 'PID controller: drives OUT so PV follows SP' },
  { item: { kind: 'coil', coil: 'OUT' }, label: '-( )-', title: 'Output coil: tag = rung power' },
  { item: { kind: 'coil', coil: 'NEG' }, label: '-(/)-', title: 'Negated coil: tag = NOT rung power' },
  { item: { kind: 'coil', coil: 'SET' }, label: '-(S)-', title: 'Set coil: latches the tag TRUE' },
  { item: { kind: 'coil', coil: 'RESET' }, label: '-(R)-', title: 'Reset coil: unlatches the tag' },
];

type Slot = { net: Network; index: number } | { rung: Rung; coilIndex: number };

export interface LadderEditorOptions {
  /** Names a contact may read. */
  readableTags: () => string[];
  /** Names a coil may write. */
  writableTags: () => string[];
  onChange: (prog: LadderProgram) => void;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element | SVGElement): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  (parent as SVGElement | undefined)?.appendChild(el);
  return el;
}

function fmtTime(ms: number): string {
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return ms > 1000 ? `${(ms / 1000).toFixed(2).replace(/0+$/, '')}s` : `${ms}ms`;
}

function netSize(net: Network): { w: number; h: number } {
  let w = 0;
  let h = 1;
  for (const el of net) {
    const s = elSize(el);
    w += s.w;
    h = Math.max(h, s.h);
  }
  return { w: Math.max(w, 1), h };
}

function elSize(el: Element): { w: number; h: number } {
  if (el.kind !== 'parallel') return { w: 1, h: 1 };
  let w = 0;
  let h = 0;
  for (const b of el.branches) {
    const s = netSize(b);
    w = Math.max(w, s.w);
    h += s.h;
  }
  return { w, h: Math.max(h, 1) };
}

export class LadderEditor {
  private prog: LadderProgram = { rungs: [] };
  private selected: string | null = null;
  private armed: PaletteItem | null = null;
  private running = false;
  private power: (name: string) => Value | undefined = () => undefined;
  private readonly svgEl: SVGSVGElement;
  private readonly props: HTMLDivElement;
  private readonly paletteEl: HTMLDivElement;
  private dragItem: PaletteItem | null = null;
  /** Slots are drawn on top of everything so wires never cover them. */
  private slotLayer: SVGGElement | null = null;

  constructor(private readonly root: HTMLElement, private readonly opts: LadderEditorOptions) {
    root.classList.add('ladder');
    this.paletteEl = document.createElement('div');
    this.paletteEl.className = 'palette';
    for (const p of PALETTE) {
      const b = document.createElement('button');
      b.className = 'part';
      b.textContent = p.label;
      b.title = `${p.title}. Drag onto the rung, or click then click a + slot.`;
      b.draggable = true;
      b.addEventListener('dragstart', (ev) => {
        this.dragItem = p.item;
        ev.dataTransfer?.setData('text/plain', p.label);
        this.root.classList.add(p.item.kind === 'coil' ? 'dragging-coil' : 'dragging-net');
      });
      b.addEventListener('dragend', () => {
        this.dragItem = null;
        this.root.classList.remove('dragging-coil', 'dragging-net');
      });
      b.addEventListener('click', () => {
        const same = this.armed === p.item;
        this.armed = same ? null : p.item;
        for (const x of this.paletteEl.querySelectorAll('.part')) x.classList.remove('armed');
        if (!same) b.classList.add('armed');
        this.root.classList.toggle('armed-coil', !same && p.item.kind === 'coil');
        this.root.classList.toggle('armed-net', !same && p.item.kind !== 'coil');
      });
      this.paletteEl.append(b);
    }
    const addRung = document.createElement('button');
    addRung.className = 'part add-rung';
    addRung.textContent = '+ Rung';
    addRung.title = 'Add a new rung at the bottom';
    addRung.addEventListener('click', () => {
      this.prog.rungs.push({ id: this.newId('r'), network: [], coils: [] });
      this.changed();
    });
    this.paletteEl.append(addRung);

    const scroller = document.createElement('div');
    scroller.className = 'ladder-canvas';
    this.svgEl = svg('svg');
    scroller.append(this.svgEl);
    this.props = document.createElement('div');
    this.props.className = 'props';
    root.append(this.paletteEl, scroller, this.props);

    root.addEventListener('keydown', (ev) => {
      if ((ev.key === 'Delete' || ev.key === 'Backspace') && this.selected && !this.running &&
          !(ev.target instanceof HTMLInputElement) && !(ev.target instanceof HTMLSelectElement)) {
        this.deleteSelected();
        ev.preventDefault();
      }
    });
    root.tabIndex = 0;
  }

  get program(): LadderProgram {
    return this.prog;
  }

  load(prog: LadderProgram): void {
    this.prog = structuredClone(prog);
    this.selected = null;
    this.render();
  }

  /** Lock editing and show live power flow (pass a reader for power-flow tags). */
  setRunning(running: boolean, power?: (name: string) => Value | undefined): void {
    this.running = running;
    this.power = power ?? (() => undefined);
    this.root.classList.toggle('running', running);
    if (running) this.selected = null;
    this.render();
  }

  /** Repaint power flow; cheap enough to call ~10×/s while running. */
  refresh(): void {
    if (this.running) this.renderSvg();
  }

  /** Highlight an element (e.g. one named in a compile error). */
  select(id: string | null): void {
    this.selected = id;
    this.render();
  }

  // ---------- model helpers ----------

  private newId(prefix: string): string {
    const used = new Set<string>();
    const walk = (net: Network) => {
      for (const el of net) {
        used.add(el.id);
        if (el.kind === 'parallel') el.branches.forEach(walk);
      }
    };
    for (const r of this.prog.rungs) {
      used.add(r.id);
      walk(r.network);
      r.coils.forEach((c) => used.add(c.id));
    }
    let i = 1;
    while (used.has(`${prefix}${i}`)) i++;
    return `${prefix}${i}`;
  }

  private newInstanceName(fb: FbType): string {
    const prefix = fb === 'PID' ? 'PID' : fb.startsWith('CT') ? 'C' : 'T';
    const used = new Set<string>();
    const walk = (net: Network) => {
      for (const el of net) {
        if (el.kind === 'box') used.add(el.instance.toUpperCase());
        if (el.kind === 'parallel') el.branches.forEach(walk);
      }
    };
    this.prog.rungs.forEach((r) => walk(r.network));
    let i = 1;
    while (used.has(`${prefix}${i}`)) i++;
    return `${prefix}${i}`;
  }

  private find(id: string): { el: Element; net: Network; index: number } | { coil: Coil; rung: Rung; index: number } | null {
    const walk = (net: Network): { el: Element; net: Network; index: number } | null => {
      for (let i = 0; i < net.length; i++) {
        const el = net[i];
        if (el.id === id) return { el, net, index: i };
        if (el.kind === 'parallel') {
          for (const b of el.branches) {
            const r = walk(b);
            if (r) return r;
          }
        }
      }
      return null;
    };
    for (const rung of this.prog.rungs) {
      const r = walk(rung.network);
      if (r) return r;
      const ci = rung.coils.findIndex((c) => c.id === id);
      if (ci >= 0) return { coil: rung.coils[ci], rung, index: ci };
    }
    return null;
  }

  private insert(item: PaletteItem, slot: Slot): void {
    if ('coilIndex' in slot) {
      if (item.kind !== 'coil') return;
      const c: Coil = { id: this.newId('o'), coil: item.coil, tag: this.opts.writableTags()[0] ?? '' };
      slot.rung.coils.splice(slot.coilIndex, 0, c);
      this.selected = c.id;
    } else {
      if (item.kind === 'coil') return;
      let el: Element;
      if (item.kind === 'contact') el = { kind: 'contact', id: this.newId('c'), contact: item.contact, tag: this.opts.readableTags()[0] ?? '' };
      else if (item.kind === 'parallel') el = { kind: 'parallel', id: this.newId('p'), branches: [[], []] };
      else {
        const params: Record<string, { value: Value } | { tag: string }> =
          item.fb === 'PID' ? { SP: { value: 50 }, PV: { value: 0 }, KP: { value: 1 }, TI: { value: 10000 } }
          : item.fb.startsWith('CT') ? { PV: { value: 3 } } : { PT: { value: 1000 } };
        el = { kind: 'box', id: this.newId('b'), fb: item.fb, instance: this.newInstanceName(item.fb), params };
        if (item.fb === 'PID') el.outputs = { OUT: '' };
      }
      slot.net.splice(slot.index, 0, el);
      this.selected = el.id;
    }
    this.changed();
  }

  private deleteSelected(): void {
    if (!this.selected) return;
    const f = this.find(this.selected);
    if (!f) return;
    if ('coil' in f) f.rung.coils.splice(f.index, 1);
    else f.net.splice(f.index, 1);
    this.selected = null;
    this.changed();
  }

  private changed(): void {
    this.render();
    this.opts.onChange(this.prog);
  }

  // ---------- rendering ----------

  private render(): void {
    this.renderSvg();
    this.renderProps();
  }

  private renderSvg(): void {
    const s = this.svgEl;
    s.replaceChildren();
    this.slotLayer = svg('g', { class: 'slots' });
    const sizes = this.prog.rungs.map((r) => netSize(r.network));
    const netCols = Math.max(4, ...sizes.map((z) => z.w));
    const coilX = RAIL_X + netCols * CELL_W;
    const rightRail = coilX + CELL_W + 16;
    let y = TOP;
    const live = this.running;
    const on = (id: string) => live && Boolean(this.power(powerTag(id)));

    this.prog.rungs.forEach((rung, ri) => {
      const h = Math.max(sizes[ri].h, rung.coils.length + (live ? 0 : 1), 1);
      const g = svg('g', { class: 'rung' }, s);
      // Rung header: number, comment, delete
      const label = svg('text', { x: RAIL_X + 6, y: y + 12, class: 'rung-label' }, g);
      label.textContent = String(ri + 1);
      let hx = RAIL_X + 24;
      if (!live) {
        const actions: [string, string, () => void][] = [
          ['✎', 'Edit comment', () => {
            const c = prompt('Rung comment', rung.comment ?? '');
            if (c !== null) { rung.comment = c || undefined; this.changed(); }
          }],
          ['✕', 'Delete rung', () => { this.prog.rungs.splice(ri, 1); this.changed(); }],
        ];
        for (const [icon, title, fn] of actions) {
          const a = svg('text', { x: hx, y: y + 12, class: 'rung-del' }, g);
          a.textContent = icon;
          svg('title', {}, a).textContent = title;
          a.addEventListener('click', fn);
          hx += 18;
        }
      }
      if (rung.comment) {
        const ct = svg('text', { x: hx + 4, y: y + 12, class: 'rung-label' }, g);
        ct.textContent = rung.comment;
      }
      const top = y + 18;
      const midY = top + ROW_H / 2;
      const outPower = this.drawNetwork(g, rung.network, RAIL_X, top, coilX, live, on, true);
      // Coils, stacked in parallel on the right.
      const coilCount = rung.coils.length;
      if (coilCount > 1) {
        const lastY = top + (coilCount - 1) * ROW_H + ROW_H / 2;
        svg('line', { x1: coilX, y1: midY, x2: coilX, y2: lastY, class: `wire${outPower ? ' on' : ''}` }, g);
        svg('line', { x1: coilX + CELL_W, y1: midY, x2: coilX + CELL_W, y2: lastY, class: `wire${outPower ? ' on' : ''}` }, g);
      }
      rung.coils.forEach((c, ci) => {
        const cy = top + ci * ROW_H + ROW_H / 2;
        this.drawCoil(g, c, coilX, cy, on(c.id));
        if (!live) this.drawSlot(g, coilX + 4, cy - ROW_H / 2 + 6, { rung, coilIndex: ci }, true);
      });
      if (!live) {
        const cy = top + coilCount * ROW_H + ROW_H / 2;
        if (coilCount === 0) svg('line', { x1: coilX, y1: midY, x2: coilX + CELL_W, y2: midY, class: 'wire' }, g);
        this.drawSlot(g, coilX + CELL_W / 2, coilCount === 0 ? midY : cy - ROW_H / 2 + 10, { rung, coilIndex: coilCount }, true);
      }
      svg('line', { x1: coilX + CELL_W, y1: midY, x2: rightRail, y2: midY, class: 'wire' }, g);
      y = top + h * ROW_H + 8;
    });

    svg('line', { x1: RAIL_X, y1: TOP, x2: RAIL_X, y2: y, class: `rail${live ? ' on' : ''}` }, s);
    svg('line', { x1: rightRail, y1: TOP, x2: rightRail, y2: y, class: 'rail' }, s);
    if (this.slotLayer) s.append(this.slotLayer);
    s.setAttribute('width', String(rightRail + 10));
    s.setAttribute('height', String(y + 10));
  }

  /** Draws a network starting at (x, top) and extending its wire to endX. Returns output power. */
  private drawNetwork(g: SVGGElement, net: Network, x: number, top: number, endX: number, live: boolean,
    on: (id: string) => boolean, powerIn: boolean): boolean {
    const midY = top + ROW_H / 2;
    let power = live && powerIn;
    let cx = x;
    if (!live) this.drawSlot(g, cx, midY, { net, index: 0 }, false);
    net.forEach((el, i) => {
      const w = elSize(el).w * CELL_W;
      if (el.kind === 'parallel') {
        const pIn = power;
        let by = top;
        const ys: number[] = [];
        for (const b of el.branches) {
          ys.push(by + ROW_H / 2);
          this.drawNetwork(g, b, cx, by, cx + w, live, on, pIn);
          by += netSize(b).h * ROW_H;
        }
        const lastY = ys[ys.length - 1] ?? midY;
        power = on(el.id);
        svg('line', { x1: cx, y1: midY, x2: cx, y2: lastY, class: `wire${pIn ? ' on' : ''}` }, g);
        svg('line', { x1: cx + w, y1: midY, x2: cx + w, y2: lastY, class: `wire${power ? ' on' : ''}` }, g);
        const hit = svg('rect', { x: cx - 4, y: top, width: 8, height: lastY - top + ROW_H / 2, class: 'branch-hit' }, g);
        if (this.selected === el.id) hit.classList.add('selected');
        hit.addEventListener('click', (ev) => { ev.stopPropagation(); if (!this.running) this.select(el.id); });
      } else {
        const pIn = power;
        power = on(el.id);
        this.drawElement(g, el, cx, midY, pIn, power);
      }
      cx += w;
      if (!live) this.drawSlot(g, cx, midY, { net, index: i + 1 }, false);
    });
    if (net.length === 0) {
      svg('line', { x1: x, y1: midY, x2: endX, y2: midY, class: `wire${power ? ' on' : ''}` }, g);
      return power;
    }
    if (cx < endX) svg('line', { x1: cx, y1: midY, x2: endX, y2: midY, class: `wire${power ? ' on' : ''}` }, g);
    return power;
  }

  private drawElement(g: SVGGElement, el: Element, x: number, y: number, pIn: boolean, pOut: boolean): void {
    const eg = svg('g', { class: 'el' }, g);
    if (this.selected === el.id) eg.classList.add('selected');
    const cxm = x + CELL_W / 2;
    svg('rect', { x: x + 2, y: y - ROW_H / 2 + 2, width: CELL_W - 4, height: ROW_H - 4, class: 'el-bg' }, eg);
    if (el.kind === 'contact') {
      svg('line', { x1: x, y1: y, x2: cxm - 10, y2: y, class: `wire${pIn ? ' on' : ''}` }, eg);
      svg('line', { x1: cxm + 10, y1: y, x2: x + CELL_W, y2: y, class: `wire${pOut ? ' on' : ''}` }, eg);
      for (const dx of [-10, 10]) svg('line', { x1: cxm + dx, y1: y - 12, x2: cxm + dx, y2: y + 12, class: `sym${pOut ? ' on' : ''}` }, eg);
      if (el.contact === 'NC') svg('line', { x1: cxm - 8, y1: y + 10, x2: cxm + 8, y2: y - 10, class: `sym${pOut ? ' on' : ''}` }, eg);
      if (el.contact === 'P' || el.contact === 'N') {
        const t = svg('text', { x: cxm, y: y + 4, class: 'sym-text', 'text-anchor': 'middle' }, eg);
        t.textContent = el.contact;
      }
      const t = svg('text', { x: cxm, y: y - 18, class: 'tag', 'text-anchor': 'middle' }, eg);
      t.textContent = el.tag || '???';
    } else if (el.kind === 'box') {
      svg('line', { x1: x, y1: y, x2: x + 8, y2: y, class: `wire${pIn ? ' on' : ''}` }, eg);
      svg('line', { x1: x + CELL_W - 8, y1: y, x2: x + CELL_W, y2: y, class: `wire${pOut ? ' on' : ''}` }, eg);
      svg('rect', { x: x + 8, y: y - 26, width: CELL_W - 16, height: 52, class: `box${pOut ? ' on' : ''}` }, eg);
      const t1 = svg('text', { x: cxm, y: y - 10, class: 'box-type', 'text-anchor': 'middle' }, eg);
      t1.textContent = el.fb;
      const t2 = svg('text', { x: cxm, y: y + 4, class: 'tag', 'text-anchor': 'middle' }, eg);
      t2.textContent = el.instance;
      const param = el.fb === 'PID' ? undefined : el.params.PT ?? el.params.PV;
      if (el.fb === 'PID') {
        const t3 = svg('text', { x: cxm, y: y + 18, class: 'param', 'text-anchor': 'middle' }, eg);
        const sp = el.params.SP && 'value' in el.params.SP ? el.params.SP.value : '?';
        t3.textContent = `SP ${sp}`;
        if (this.running) {
          const out = this.power(`${el.instance}.OUT`);
          if (out !== undefined) t3.textContent = `SP ${sp} → ${Math.round(Number(out))}%`;
        }
      }
      if (param) {
        const t3 = svg('text', { x: cxm, y: y + 18, class: 'param', 'text-anchor': 'middle' }, eg);
        const v = 'value' in param ? param.value : param.tag;
        t3.textContent = el.params.PT && typeof v === 'number' ? fmtTime(v) : `PV ${v}`;
        if (this.running) {
          const live = el.params.PT ? this.power(`${el.instance}.ET`) : this.power(`${el.instance}.CV`);
          if (live !== undefined) t3.textContent = el.params.PT ? `${(Number(live) / 1000).toFixed(1)}/${(Number(v) / 1000).toFixed(1)}s` : `${live}/${v}`;
        }
      }
    }
    eg.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!this.running) this.select(el.id);
    });
  }

  private drawCoil(g: SVGGElement, c: Coil, x: number, y: number, power: boolean): void {
    const eg = svg('g', { class: 'el' }, g);
    if (this.selected === c.id) eg.classList.add('selected');
    const cxm = x + CELL_W / 2;
    svg('rect', { x: x + 2, y: y - ROW_H / 2 + 2, width: CELL_W - 4, height: ROW_H - 4, class: 'el-bg' }, eg);
    svg('line', { x1: x, y1: y, x2: cxm - 12, y2: y, class: `wire${power ? ' on' : ''}` }, eg);
    svg('line', { x1: cxm + 12, y1: y, x2: x + CELL_W, y2: y, class: 'wire' }, eg);
    svg('path', { d: `M ${cxm - 6} ${y - 13} A 14 14 0 0 0 ${cxm - 6} ${y + 13}`, class: `sym${power ? ' on' : ''}` }, eg);
    svg('path', { d: `M ${cxm + 6} ${y - 13} A 14 14 0 0 1 ${cxm + 6} ${y + 13}`, class: `sym${power ? ' on' : ''}` }, eg);
    const letter = { OUT: '', NEG: '/', SET: 'S', RESET: 'R' }[c.coil];
    if (letter) {
      const t = svg('text', { x: cxm, y: y + 4, class: 'sym-text', 'text-anchor': 'middle' }, eg);
      t.textContent = letter;
    }
    const t = svg('text', { x: cxm, y: y - 18, class: 'tag', 'text-anchor': 'middle' }, eg);
    t.textContent = c.tag || '???';
    eg.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!this.running) this.select(c.id);
    });
  }

  private drawSlot(_g: SVGGElement, x: number, y: number, slot: Slot, coil: boolean): void {
    const g = this.slotLayer!;
    const c = svg('circle', { cx: x, cy: y, r: 7, class: `slot ${coil ? 'slot-coil' : 'slot-net'}` }, g);
    const plus = svg('text', { x, y: y + 4, class: `slot-plus ${coil ? 'slot-coil' : 'slot-net'}`, 'text-anchor': 'middle' }, g);
    plus.textContent = '+';
    for (const el of [c, plus]) {
      el.addEventListener('dragover', (ev) => {
        if (this.dragItem && (this.dragItem.kind === 'coil') === coil) {
          ev.preventDefault();
          c.classList.add('hover');
        }
      });
      el.addEventListener('dragleave', () => c.classList.remove('hover'));
      el.addEventListener('drop', (ev) => {
        ev.preventDefault();
        if (this.dragItem) this.insert(this.dragItem, slot);
      });
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (this.armed && (this.armed.kind === 'coil') === coil) this.insert(this.armed, slot);
      });
    }
  }

  private renderProps(): void {
    const p = this.props;
    p.replaceChildren();
    if (this.running) {
      p.innerHTML = '<span class="muted">Editing is locked while the PLC runs. Green shows where power flows.</span>';
      return;
    }
    const f = this.selected ? this.find(this.selected) : null;
    if (!f) {
      p.innerHTML = '<span class="muted">Drag a part onto a <b>+</b> slot (or click a part, then a slot). Click an element to edit it; Delete removes it.</span>';
      return;
    }
    const row = (labelText: string, input: HTMLElement) => {
      const l = document.createElement('label');
      l.textContent = labelText;
      l.append(input);
      p.append(l);
    };
    const select = (options: string[], value: string, set: (v: string) => void) => {
      const s = document.createElement('select');
      const opts = options.includes(value) || !value ? options : [value, ...options];
      for (const o of opts) s.add(new Option(o, o, false, o === value));
      s.addEventListener('change', () => { set(s.value); this.changed(); });
      return s;
    };
    const text = (value: string, set: (v: string) => boolean) => {
      const i = document.createElement('input');
      i.value = value;
      i.addEventListener('change', () => {
        i.classList.toggle('invalid', !set(i.value.trim()));
        if (!i.classList.contains('invalid')) this.changed();
      });
      return i;
    };

    if ('coil' in f) {
      const c = f.coil;
      row('Coil', select(['OUT', 'NEG', 'SET', 'RESET'], c.coil, (v) => (c.coil = v as CoilKind)));
      row('Tag', select(this.opts.writableTags(), c.tag, (v) => (c.tag = v)));
    } else {
      const el = f.el;
      if (el.kind === 'contact') {
        row('Contact', select(['NO', 'NC', 'P', 'N'], el.contact, (v) => (el.contact = v as ContactKind)));
        row('Tag', select(this.opts.readableTags(), el.tag, (v) => (el.tag = v)));
      } else if (el.kind === 'box') {
        row('Instance', text(el.instance, (v) => /^[A-Za-z_]\w*$/.test(v) && ((el.instance = v), true)));
        if (el.fb === 'PID') {
          const numParam = (pin: string, labelText: string) => {
            const cur = el.params[pin] && 'value' in el.params[pin] ? String((el.params[pin] as { value: Value }).value) : '';
            row(labelText, text(cur, (v) => {
              if (!/^-?\d+(\.\d+)?$/.test(v)) return false;
              el.params[pin] = { value: Number(v) };
              return true;
            }));
          };
          const timeParam = (pin: string, labelText: string) => {
            const cur = el.params[pin] && 'value' in el.params[pin] ? fmtTime(Number((el.params[pin] as { value: Value }).value)) : '0s';
            row(labelText, text(cur, (v) => {
              const ms = v === '0' ? 0 : parseDuration(v.replace(/^t(ime)?#/i, ''));
              if (ms === null) return false;
              el.params[pin] = { value: ms };
              return true;
            }));
          };
          numParam('SP', 'Setpoint (SP)');
          const pvTag = el.params.PV && 'tag' in el.params.PV ? el.params.PV.tag : '';
          row('Measured (PV)', select(this.opts.readableTags(), pvTag, (v) => (el.params.PV = { tag: v })));
          numParam('KP', 'Gain (KP)');
          timeParam('TI', 'Integral (TI)');
          timeParam('TD', 'Derivative (TD)');
          row('OUT →', select(this.opts.writableTags(), el.outputs?.OUT ?? '', (v) => (el.outputs = { ...el.outputs, OUT: v })));
        } else if (el.fb === 'TON' || el.fb === 'TOF' || el.fb === 'TP') {
          const cur = el.params.PT && 'value' in el.params.PT ? fmtTime(Number(el.params.PT.value)) : '1s';
          row('Time (PT)', text(cur, (v) => {
            const ms = parseDuration(v.replace(/^t(ime)?#/i, ''));
            if (ms === null) return false;
            el.params.PT = { value: ms };
            return true;
          }));
        } else {
          const cur = el.params.PV && 'value' in el.params.PV ? String(el.params.PV.value) : '3';
          row('Preset (PV)', text(cur, (v) => {
            if (!/^\d+$/.test(v)) return false;
            el.params.PV = { value: Number(v) };
            return true;
          }));
          const pin = el.fb === 'CTU' ? 'R' : 'LD';
          const curTag = el.params[pin] && 'tag' in el.params[pin] ? (el.params[pin] as { tag: string }).tag : '(none)';
          row(el.fb === 'CTU' ? 'Reset tag (R)' : 'Load tag (LD)', select(['(none)', ...this.opts.readableTags()], curTag, (v) => {
            if (v === '(none)') delete el.params[pin];
            else el.params[pin] = { tag: v };
          }));
        }
      } else {
        const add = document.createElement('button');
        add.textContent = '+ Branch';
        add.addEventListener('click', () => { el.branches.push([]); this.changed(); });
        p.append(add);
        if (el.branches.length > 2) {
          const rm = document.createElement('button');
          rm.textContent = '− Last branch';
          rm.addEventListener('click', () => { el.branches.pop(); this.changed(); });
          p.append(rm);
        }
      }
    }
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.addEventListener('click', () => this.deleteSelected());
    p.append(del);
  }
}
