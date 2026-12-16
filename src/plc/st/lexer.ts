/** Tokenizer for the Structured Text subset. */

export type TokKind = 'ident' | 'number' | 'time' | 'op' | 'eof';

export interface Token {
  kind: TokKind;
  text: string;
  value?: number;
  line: number;
  col: number;
}

export class StSyntaxError extends Error {
  constructor(message: string, readonly line: number, readonly col: number) {
    super(`Line ${line}, col ${col}: ${message}`);
  }
}

const OPS = [':=', '<>', '<=', '>=', '(', ')', ';', ':', ',', '.', '=', '<', '>', '+', '-', '*', '/'];

/** Parses a TIME literal body such as `1m30s`, `2.5s`, `500ms`. Returns milliseconds. */
export function parseDuration(body: string): number | null {
  const re = /(\d+(?:\.\d+)?)(ms|d|h|m|s)/gy;
  const unit: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
  const clean = body.replace(/_/g, '').toLowerCase();
  let total = 0;
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    total += parseFloat(m[1]) * unit[m[2]];
    pos = re.lastIndex;
  }
  return pos === clean.length && pos > 0 ? total : null;
}

export function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;
  const col = () => i - lineStart + 1;

  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { i++; line++; lineStart = i; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (src.startsWith('(*', i)) {
      const startLine = line, startCol = col();
      i += 2;
      while (i < src.length && !src.startsWith('*)', i)) {
        if (src[i] === '\n') { line++; lineStart = i + 1; }
        i++;
      }
      if (i >= src.length) throw new StSyntaxError('Unclosed comment (* ... *)', startLine, startCol);
      i += 2;
      continue;
    }
    const startCol = col();
    const rest = src.slice(i);
    // TIME literal: T#..., TIME#...
    const timeMatch = /^(?:TIME|T)#([0-9a-zA-Z_.]+)/i.exec(rest);
    if (timeMatch) {
      const ms = parseDuration(timeMatch[1]);
      if (ms === null) throw new StSyntaxError(`Bad TIME literal '${timeMatch[0]}'`, line, startCol);
      toks.push({ kind: 'time', text: timeMatch[0], value: ms, line, col: startCol });
      i += timeMatch[0].length;
      continue;
    }
    const num = /^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (num) {
      toks.push({ kind: 'number', text: num[0], value: parseFloat(num[0].replace(/_/g, '')), line, col: startCol });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (id) {
      toks.push({ kind: 'ident', text: id[0], line, col: startCol });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) {
      toks.push({ kind: 'op', text: op, line, col: startCol });
      i += op.length;
      continue;
    }
    throw new StSyntaxError(`Unexpected character '${c}'`, line, startCol);
  }
  toks.push({ kind: 'eof', text: '', line, col: col() });
  return toks;
}
