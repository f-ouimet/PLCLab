/** Structured Text editor: a textarea over a syntax-highlighted <pre>, with line numbers. */

const KEYWORDS = /^(VAR|END_VAR|IF|THEN|ELSIF|ELSE|END_IF|AND|OR|XOR|NOT|MOD|TRUE|FALSE)$/i;
const TYPES = /^(BOOL|INT|REAL|TIME|TON|TOF|TP|CTU|CTD|R_TRIG|F_TRIG)$/i;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function highlightSt(src: string): string {
  const re = /(\(\*[\s\S]*?(?:\*\)|$)|\/\/[^\n]*)|((?:TIME|T)#[\w.]+)|(\b\d[\d_.]*\b)|([A-Za-z_]\w*)|([\s\S])/gi;
  let out = '';
  for (const m of src.matchAll(re)) {
    if (m[1]) out += `<span class="hl-comment">${esc(m[1])}</span>`;
    else if (m[2] || m[3]) out += `<span class="hl-number">${esc(m[0])}</span>`;
    else if (m[4]) {
      if (KEYWORDS.test(m[4])) out += `<span class="hl-kw">${m[4]}</span>`;
      else if (TYPES.test(m[4])) out += `<span class="hl-type">${m[4]}</span>`;
      else out += m[4];
    } else out += esc(m[0]);
  }
  return out + '\n';
}

export class StEditor {
  private readonly ta: HTMLTextAreaElement;
  private readonly pre: HTMLPreElement;
  private readonly gutter: HTMLDivElement;
  private errorLine: number | null = null;

  constructor(root: HTMLElement, onChange: (src: string) => void) {
    root.classList.add('st-editor');
    this.gutter = document.createElement('div');
    this.gutter.className = 'gutter';
    const wrap = document.createElement('div');
    wrap.className = 'st-wrap';
    this.pre = document.createElement('pre');
    this.pre.className = 'st-hl';
    this.pre.setAttribute('aria-hidden', 'true');
    this.ta = document.createElement('textarea');
    this.ta.spellcheck = false;
    this.ta.setAttribute('autocapitalize', 'off');
    this.ta.setAttribute('autocomplete', 'off');
    wrap.append(this.pre, this.ta);
    root.append(this.gutter, wrap);

    this.ta.addEventListener('input', () => {
      this.errorLine = null;
      this.paint();
      onChange(this.ta.value);
    });
    this.ta.addEventListener('scroll', () => {
      this.pre.scrollTop = this.ta.scrollTop;
      this.pre.scrollLeft = this.ta.scrollLeft;
      this.gutter.scrollTop = this.ta.scrollTop;
    });
    this.ta.addEventListener('keydown', (ev) => {
      if (ev.key === 'Tab') {
        ev.preventDefault();
        this.ta.setRangeText('  ', this.ta.selectionStart, this.ta.selectionEnd, 'end');
        this.ta.dispatchEvent(new Event('input'));
      }
    });
  }

  get value(): string {
    return this.ta.value;
  }

  set value(src: string) {
    this.ta.value = src;
    this.errorLine = null;
    this.paint();
  }

  setReadOnly(ro: boolean): void {
    this.ta.readOnly = ro;
  }

  /** Mark a line (1-based) as having an error and put the cursor there. */
  showError(line: number, col: number): void {
    this.errorLine = line;
    this.paint();
    const lines = this.ta.value.split('\n');
    let pos = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    this.ta.focus();
    this.ta.setSelectionRange(pos + col - 1, pos + col - 1);
  }

  private paint(): void {
    this.pre.innerHTML = highlightSt(this.ta.value);
    const n = this.ta.value.split('\n').length;
    this.gutter.innerHTML = Array.from({ length: n }, (_, i) =>
      `<div${i + 1 === this.errorLine ? ' class="err"' : ''}>${i + 1}</div>`).join('');
  }
}
