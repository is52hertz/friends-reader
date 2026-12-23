// Friends Reader — reads a PDF page's content stream: where every glyph and every thin line stands, and
// what it is drawn with, so that pdf-export.js can take single glyphs off the page and set them
// again elsewhere. pdf.js gives a page's words and their places but not the way back to the bytes
// that draw them.
//
// Only the page's own stream is read, not the forms it draws (figures, mostly): text in those is
// not found here, and the caller covers it instead.

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));

// The stream → [{ op, args, from, to }]. Strings are { bytes }, names { name }.
export function operators(b) {
  const ops = [];
  let i = 0;
  const blank = () => {
    for (;;) {
      while (WHITE.has(b[i])) i++;
      if (b[i] !== 37) return;
      while (i < b.length && b[i] !== 10 && b[i] !== 13) i++;
    }
  };
  const word = () => {
    const from = i;
    while (i < b.length && !WHITE.has(b[i]) && !DELIM.has(b[i])) i++;
    return String.fromCharCode(...b.subarray(from, i));
  };
  const value = () => {
    const c = b[i];
    if (c === 40) {
      const bytes = [];
      let depth = 1;
      for (i++; i < b.length; i++) {
        let d = b[i];
        if (d === 92) {
          d = b[++i];
          if (d >= 48 && d <= 55) {
            let code = d - 48;
            for (let n = 0; n < 2 && b[i + 1] >= 48 && b[i + 1] <= 55; n++) code = code * 8 + b[++i] - 48;
            bytes.push(code & 255);
          } else if (d === 13) {
            if (b[i + 1] === 10) i++;
          } else if (d !== 10) {
            bytes.push({ 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[d] ?? d);
          }
          continue;
        }
        if (d === 40) depth++;
        if (d === 41 && !--depth) { i++; break; }
        bytes.push(d);
      }
      return { bytes };
    }
    if (c === 60 && b[i + 1] === 60) {
      i += 2;
      for (blank(); i < b.length && !(b[i] === 62 && b[i + 1] === 62); blank()) value();
      i += 2;
      return { dict: true };
    }
    if (c === 60) {
      let hex = '';
      for (i++; i < b.length && b[i] !== 62; i++) if (!WHITE.has(b[i])) hex += String.fromCharCode(b[i]);
      i++;
      if (hex.length % 2) hex += '0';
      return { bytes: (hex.match(/../g) || []).map((two) => parseInt(two, 16)) };
    }
    if (c === 91) {
      const list = [];
      i++;
      for (blank(); i < b.length && b[i] !== 93; blank()) list.push(value());
      i++;
      return list;
    }
    if (c === 47) {
      i++;
      return { name: word() };
    }
    if (DELIM.has(c)) {
      i++;
      return null;
    }
    const text = word();
    const number = Number(text);
    return text && !Number.isNaN(number) ? number : { word: text };
  };

  let args = [];
  let from = -1;
  for (blank(); i < b.length; blank()) {
    if (from < 0) from = i;
    const got = value();
    if (!got?.word) {
      args.push(got);
      continue;
    }
    if (got.word === 'true' || got.word === 'false' || got.word === 'null') {
      args.push(null);
      continue;
    }
    if (got.word === 'BI') {
      // An inline picture: its bytes end at an EI that stands on its own.
      while (i < b.length && !(b[i] === 73 && b[i + 1] === 68 && WHITE.has(b[i + 2]))) i++;
      for (i += 3; i < b.length; i++) if (b[i] === 69 && b[i + 1] === 73 && WHITE.has(b[i - 1]) && (i + 2 >= b.length || WHITE.has(b[i + 2]))) break;
      i += 2;
    }
    ops.push({ op: got.word, args, from, to: i });
    args = [];
    from = -1;
  }
  return ops;
}

const times = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const at = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
const SHOWS = new Set(['Tj', 'TJ', "'", '"']);
const PAINTS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);

// fontOf(name) → { bytes: 1 | 2, width(code) in thousandths, base } or null.
// → { ops, glyphs, lines, posts }. A glyph: { op, x, y, w, size, matrix, code, font, base, colour, rgb, mode, advance }, its
// place in the page's units. A line: a path no higher than a rule, { from, to (its operators), box, colour… }.
export function read(bytes, fontOf) {
  const ops = operators(bytes);
  const glyphs = [];
  const lines = [];
  const posts = []; // the same standing up: the rules between a table's columns
  const stack = [];
  let s = { ctm: [1, 0, 0, 1, 0, 0], tc: 0, tw: 0, th: 1, tl: 0, ts: 0, mode: 0, font: null, name: '', size: 0, colour: '0 g', rgb: '0,0,0', stroke: '0 G', wide: 1 };
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = tm;
  let path = null;
  const move = (x, y) => { tm = tlm = times([1, 0, 0, 1, x, y], tlm); };
  const point = (index, x, y) => {
    path ||= { from: index, xs: [], ys: [], clip: false };
    const [px, py] = at(s.ctm, x, y);
    path.xs.push(px);
    path.ys.push(py);
  };
  const paint = (list) => {
    const n = list.filter((value) => typeof value === 'number');
    if (n.length === 1) return [n[0], n[0], n[0]];
    if (n.length === 3) return n;
    if (n.length === 4) return [0, 1, 2].map((k) => (1 - n[k]) * (1 - n[3]));
    return [0, 0, 0];
  };
  const show = (index, list) => {
    for (const part of list) {
      if (typeof part === 'number') {
        tm = times([1, 0, 0, 1, (-part / 1000) * s.size * s.th, 0], tm);
        continue;
      }
      if (!part?.bytes) continue;
      const step = s.font?.bytes || 1;
      for (let k = 0; k + step <= part.bytes.length; k += step) {
        const code = part.bytes.slice(k, k + step);
        const number = step === 2 ? code[0] * 256 + code[1] : code[0];
        const width = s.font ? s.font.width(number) : 500;
        const advance = width + ((s.tc + (step === 1 && number === 32 ? s.tw : 0)) * 1000) / (s.size || 1);
        const matrix = times([s.size * s.th, 0, 0, s.size, 0, s.ts], times(tm, s.ctm));
        glyphs.push({
          op: index, code, x: matrix[4], y: matrix[5], w: (width / 1000) * Math.hypot(matrix[0], matrix[1]), size: Math.hypot(matrix[2], matrix[3]),
          matrix, font: s.name, base: s.font?.base || '', colour: s.colour, rgb: s.rgb, mode: s.mode, advance,
        });
        tm = times([1, 0, 0, 1, (advance / 1000) * s.size * s.th, 0], tm);
      }
    }
  };

  ops.forEach(({ op, args }, index) => {
    const [a, b2, c, d, e, f] = args;
    if (SHOWS.has(op)) {
      if (op === '"') [s.tw, s.tc] = [a, b2];
      if (op === "'" || op === '"') move(0, -s.tl);
      show(index, op === 'TJ' ? a || [] : [args.at(-1)]);
    } else if (PAINTS.has(op)) {
      if (path && op !== 'n' && !path.clip) {
        const stroked = /^[SsBb]/.test(op);
        const half = stroked ? (s.wide * Math.hypot(s.ctm[0], s.ctm[1])) / 2 : 0;
        const box = [Math.min(...path.xs), Math.min(...path.ys), Math.max(...path.xs), Math.max(...path.ys)];
        const tall = box[3] - box[1] + (stroked ? 2 * half : 0);
        if (box[2] - box[0] + (stroked ? 2 * half : 0) < 2 && box[3] - box[1] > 4) posts.push(box);
        if (tall < 2 && box[2] - box[0] > 1) lines.push({ from: path.from, to: index, box: [box[0], (box[1] + box[3]) / 2 - tall / 2, box[2], (box[1] + box[3]) / 2 + tall / 2], rgb: stroked && !/^[Bb]/.test(op) ? s.strokeRgb || '0,0,0' : s.rgb });
      }
      path = null;
    } else {
      switch (op) {
        case 'q': stack.push(s); s = { ...s }; break;
        case 'Q': s = stack.pop() || s; break;
        case 'cm': if (path) path.clip = true; s.ctm = times(args, s.ctm); break;
        case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tc': s.tc = a; break;
        case 'Tw': s.tw = a; break;
        case 'Tz': s.th = a / 100; break;
        case 'TL': s.tl = a; break;
        case 'Ts': s.ts = a; break;
        case 'Tr': s.mode = a; break;
        case 'Tf': s.name = a?.name || ''; s.size = b2; s.font = fontOf(s.name); break;
        case 'Td': move(a, b2); break;
        case 'TD': s.tl = -b2; move(a, b2); break;
        case 'Tm': tm = tlm = args.slice(0, 6); break;
        case 'T*': move(0, -s.tl); break;
        case 'g': case 'rg': case 'k': case 'sc': case 'scn': {
          const rgb = paint(args);
          s.rgb = rgb.map((value) => Math.round(value * 255)).join();
          s.colour = `${rgb.map((value) => +value.toFixed(3)).join(' ')} rg`;
          break;
        }
        case 'cs': s.rgb = '0,0,0'; s.colour = '0 g'; break;
        case 'G': case 'RG': case 'K': case 'SC': case 'SCN': s.strokeRgb = paint(args).map((value) => Math.round(value * 255)).join(); break;
        case 'CS': s.strokeRgb = '0,0,0'; break;
        case 'w': s.wide = a; break;
        case 'm': case 'l': point(index, a, b2); break;
        case 'c': point(index, a, b2); point(index, c, d); point(index, e, f); break;
        case 'v': case 'y': point(index, a, b2); point(index, c, d); break;
        case 're': point(index, a, b2); point(index, a + c, b2 + d); break;
        case 'W': case 'W*': if (path) path.clip = true; break;
      }
    }
  });
  return { ops, glyphs, lines, posts };
}

const hex = (code) => code.map((byte) => byte.toString(16).padStart(2, '0')).join('');

// The stream without the glyphs and lines of the two sets: a glyph's place is left empty, and what
// follows it on its line stays where it was.
export function without(bytes, { ops, glyphs }, goneGlyphs, goneLines) {
  const byOp = new Map();
  for (const glyph of glyphs) {
    if (!byOp.has(glyph.op)) byOp.set(glyph.op, []);
    byOp.get(glyph.op).push(glyph);
  }
  const skip = new Set();
  for (const line of goneLines) for (let k = line.from; k <= line.to; k++) skip.add(k);
  const text = new TextEncoder();
  const out = [];
  let from = 0; // of the bytes that go over as they are
  const cut = (index, instead) => {
    out.push(bytes.subarray(from, ops[index].from), text.encode(`${instead} `));
    from = ops[index].to;
  };
  ops.forEach(({ op, args }, index) => {
    if (skip.has(index)) return cut(index, '');
    const own = byOp.get(index);
    if (!own?.some((glyph) => goneGlyphs.has(glyph))) return;
    const parts = op === 'TJ' ? args[0] : [args.at(-1)];
    let made = '';
    let n = 0;
    for (const part of parts) {
      if (typeof part === 'number') { made += ` ${part} `; continue; }
      if (!part?.bytes) continue;
      for (let left = part.bytes.length; left > 0 && n < own.length; n++) {
        const glyph = own[n];
        left -= glyph.code.length;
        made += goneGlyphs.has(glyph) ? ` ${(-glyph.advance).toFixed(2)} ` : `<${hex(glyph.code)}>`;
        if (left > 0 && left < glyph.code.length) left = 0;
      }
    }
    const before = op === "'" ? 'T* ' : op === '"' ? `${args[0]} Tw ${args[1]} Tc T* ` : '';
    cut(index, `${before}[${made.replaceAll('><', '')}] TJ`);
  });
  out.push(bytes.subarray(from));
  const whole = new Uint8Array(out.reduce((sum, piece) => sum + piece.length + 1, 0));
  let to = 0;
  for (const piece of out) {
    whole.set(piece, to);
    to += piece.length;
    whole[to++] = 10;
  }
  return whole;
}

// One glyph set again: scaled by k about (x0, y0), which goes to (x, y). font: its name in the new page's resources.
export function again(glyph, font, k, x0, y0, x, y) {
  const [a, b, c, d, e, f] = glyph.matrix;
  const n = (value) => +value.toFixed(4);
  return `BT ${glyph.colour} ${glyph.mode} Tr /${font} 1 Tf ${n(a * k)} ${n(b * k)} ${n(c * k)} ${n(d * k)} ${n((e - x0) * k + x)} ${n((f - y0) * k + y)} Tm <${hex(glyph.code)}> Tj ET`;
}
