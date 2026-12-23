// Friends Reader — a translated PDF: the file's own pages with their paragraphs in Chinese where the
// originals stood, on their own or beside the original page. Loaded by reader.js when it is first asked for.
//
// For every page: pdf-text.js finds the paragraphs; pdf-content.js finds the glyphs that draw them. A
// paragraph goes to the engine as text with marks (as content.js sends a web page's): what is bold,
// italic, coloured or a link is marked, and a formula, or an index, is one mark whose words are only
// there to be read. On the new page the paragraph's glyphs are left out of the page's content, its
// translation is set in its box, and each formula is drawn from the page's own glyphs where the
// translation has its mark. So figures, tables, rules and formulas are the file's own, sharp at any size, and
// searching or copying finds the translation and nothing under it.

import { paragraphs, kind, BULLET, isReferences, isAppendix } from './pdf-text.js';
import { read, without, again } from './pdf-content.js';

const MATH = /CMMI|CMSY|CMEX|CMBSY|MSBM|MSAM|EUFM|EURM|RSFS|MATH|SYMBOL|TXSY|PXSY|TXMI|PXMI|STMARY|WASY|ESINT/i;
const CAPTION = /^(figure|fig\.|table|algorithm|listing|scheme)\s*[A-Z]?\d+/i;
const HAN = /\p{Script=Han}/u;
const NOT_FIRST = /^[，。、；：？！）》」』”’】〕,.;:?!)\]}%…]/u; // never at the start of a line
const NOT_LAST = /[（《「『“‘【〔([{]$/u; // never at its end
const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// A heading of one or two words says too little for Google (Abstract → 抽象的).
const HEADS = {
  abstract: '摘要', introduction: '引言', background: '背景', 'related work': '相关工作', 'related works': '相关工作', preliminaries: '预备知识', method: '方法', methods: '方法', methodology: '方法',
  approach: '方法', model: '模型', models: '模型', parameters: '参数', dataset: '数据集', datasets: '数据集', task: '任务', tasks: '任务', accuracy: '准确率', average: '平均', total: '总计', metric: '指标', baseline: '基线', ours: '本文', test: '测试集', dev: '开发集', train: '训练集', validation: '验证集', training: '训练',
  experiments: '实验', 'experimental setup': '实验设置', implementation: '实现', evaluation: '评估', results: '结果', analysis: '分析', discussion: '讨论', limitations: '局限性',
  conclusion: '结论', conclusions: '结论', 'future work': '未来工作', acknowledgements: '致谢', acknowledgments: '致谢', acknowledgement: '致谢', acknowledgment: '致谢', appendix: '附录', contents: '目录', references: '参考文献',
};
const AMOUNT = /^[\s\d.,±%~<>≤≥()+\-−–/×$]*(thousand|million|billion|trillion|[KMBT])?$/i;
const letters = (text) => text.replace(/\s/g, '').length;

let libraries = null;
function load() {
  const script = (src) => new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('无法加载导出组件'));
    document.head.append(el);
  });
  const file = (src) => fetch(src).then((got) => got.arrayBuffer());
  return (libraries ||= Promise.all([
    file('fonts/FRSans-Regular.ttf'), file('fonts/FRSans-Bold.ttf'), script('pdflib/pdf-lib.min.js'), script('pdflib/fontkit.umd.min.js'),
  ]).catch((e) => { libraries = null; throw e; }));
}

// --- Reading ---

// What a font of the file is called and how wide its codes are.
function fontReader(resources, context) {
  const { PDFName, PDFDict, PDFArray, PDFNumber, PDFStream } = PDFLib;
  const name = (key) => PDFName.of(key);
  const known = new Map();
  const number = (value) => (value instanceof PDFNumber ? value.asNumber() : 0);
  return (key) => {
    if (known.has(key)) return known.get(key);
    let made = null;
    const fonts = resources?.lookup(name('Font'));
    const font = fonts instanceof PDFDict ? fonts.lookup(name(key)) : null;
    if (font instanceof PDFDict) {
      const base = String(font.lookup(name('BaseFont')) || '').replace(/^\/([A-Z]{6}\+)?/, '');
      const inner = font.lookup(name('DescendantFonts'));
      if (inner instanceof PDFArray) {
        const own = inner.lookup(0);
        const usual = own.lookup(name('DW')) ? number(own.lookup(name('DW'))) : 1000;
        const list = own.lookup(name('W'));
        const widths = new Map();
        if (list instanceof PDFArray) {
          for (let i = 0; i < list.size();) {
            const first = number(list.lookup(i));
            const next = list.lookup(i + 1);
            if (next instanceof PDFArray) {
              for (let k = 0; k < next.size(); k++) widths.set(first + k, number(next.lookup(k)));
              i += 2;
            } else {
              for (let code = first; code <= number(next) && code - first < 70000; code++) widths.set(code, number(list.lookup(i + 2)));
              i += 3;
            }
          }
        }
        made = { base, bytes: 2, width: (code) => widths.get(code) ?? usual };
      } else {
        const first = number(font.lookup(name('FirstChar')));
        const list = font.lookup(name('Widths'));
        const about = font.lookup(name('FontDescriptor'));
        const missing = about instanceof PDFDict ? number(about.lookup(name('MissingWidth'))) : 0;
        const matrix = font.lookup(name('FontMatrix'));
        const unit = matrix instanceof PDFArray ? number(matrix.lookup(0)) * 1000 : 1;
        made = { base, bytes: 1, width: (code) => (list instanceof PDFArray && code >= first && code - first < list.size() ? number(list.lookup(code - first)) : missing || 500) * unit };
      }
    }
    known.set(key, made);
    return made;
  };
}

function contentOf(node) {
  const { PDFArray, PDFRawStream, decodePDFRawStream } = PDFLib;
  const contents = node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : contents ? [contents] : [];
  const pieces = streams.map((stream) => (stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents()));
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length + 1, 0));
  let to = 0;
  for (const piece of pieces) {
    whole.set(piece, to);
    to += piece.length;
    whole[to++] = 10;
  }
  return whole;
}

const familyOf = (base) => base.replace(/[-,]?(Roman|Regular|Regu|Medium|Medi|Bold|Italic|Ital|Oblique|Obli|It|Bd|BoldMT|PSMT|MT)+$/i, '').replace(/^(CM|SF|LM)(R|RM|BX|TI|SL|CSC|B|BXTI|Roman\d*|TT)\d*$/i, 'CM');

// The cells of a page's tables that say something, as paragraphs of their own. A cell is what stands
// together on a line; one that goes on under itself (its next line starts in lower case, in a row
// with fewer cells) is one. Numbers and names stay: a word is a word when the file's prose has it in
// lower case ("Parameters" is, "Gopher" is not).
function cells(lines, tables, posts, common) {
  const all = [];
  for (const line of lines) {
    let parts = [];
    const end = () => {
      if (!parts.length) return;
      const last = parts.at(-1);
      const text = parts.map((part, i) => (i && part.gap ? ' ' : '') + part.str).join('').replace(/\s+/g, ' ').trim();
      if (text) all.push({ text, lines: [{ ...line, parts, text, x0: parts[0].x, x1: last.x + last.w }], x0: parts[0].x, x1: last.x + last.w, y: line.y, size: line.size });
      parts = [];
    };
    for (const part of line.parts) {
      const last = parts.at(-1);
      if (last && part.x - last.x - last.w > line.size * 0.55) end();
      parts.push(part);
    }
    end();
  }
  const row = (cell) => all.filter((other) => Math.abs(other.y - cell.y) < cell.size * 0.5);
  for (const cell of [...all].sort((a, b) => b.y - a.y)) {
    if (!/^\p{Ll}/u.test(cell.text)) continue;
    const above = all.find((other) => other !== cell && Math.abs(other.x0 - cell.x0) < 2 && other.lines.at(-1).y - cell.y > 0 && other.lines.at(-1).y - cell.y < cell.size * 1.45);
    if (!above || (row(cell).length >= row(above).length && !/\p{L}-$/u.test(above.text))) continue;
    above.lines.push(...cell.lines);
    above.text += ` ${cell.text}`;
    above.x1 = Math.max(above.x1, cell.x1);
    all.splice(all.indexOf(cell), 1);
  }
  const middle = (cell) => (cell.x0 + cell.x1) / 2;
  // A heading on two lines ("# Trainable" over "Parameters") is one cell: above the table's second
  // rule, where no numbers stand, two that share an edge or their middle, and nothing else under the upper.
  for (const { box, rules } of tables) {
    const [top] = [...rules].sort((a, b) => b - a);
    const second = Math.max(...rules.filter((y) => y < top - 6)); // (a double rule is one)
    const heads = all.filter((cell) => cell.y < top && cell.y > second && middle(cell) > box[0] && middle(cell) < box[2]);
    if (heads.some(({ text }) => AMOUNT.test(text))) continue;
    for (const cell of heads.sort((a, b) => b.y - a.y)) {
      const last = cell.lines.at(-1).y;
      const under = heads.filter((other) => all.includes(other) && other.y < last - 1 && last - other.y < cell.size * 1.45 && other.x0 < cell.x1 && other.x1 > cell.x0);
      if (!all.includes(cell) || under.length !== 1) continue;
      const [next] = under;
      if (![(one) => one.x0, (one) => one.x1, middle].some((of) => Math.abs(of(cell) - of(next)) < 1.5)) continue;
      cell.lines.push(...next.lines);
      cell.text += ` ${next.text}`;
      [cell.x0, cell.x1] = [Math.min(cell.x0, next.x0), Math.max(cell.x1, next.x1)];
      all.splice(all.indexOf(next), 1);
    }
  }
  const tableOf = (cell) => tables.map(({ box }) => box).find((box) => middle(cell) > box[0] && middle(cell) < box[2] && cell.y > box[1] && cell.y < box[3]);
  return all.filter(({ text }) => !AMOUNT.test(text) && (Object.hasOwn(HEADS, text.toLowerCase()) || (text.match(/\p{L}{3,}/gu) || []).some((word) => common.has(word.toLowerCase())))).map((cell) => {
    const table = tableOf(cell);
    // How its column is set: by which of its edges, or its middle, most of the others share.
    const column = all.filter((other) => other !== cell && other.x0 < cell.x1 && other.x1 > cell.x0 && String(tableOf(other)) === String(table));
    const share = (of) => column.filter((other) => Math.abs(of(other) - of(cell)) < 1.5).length;
    const [left, right, centre] = [share((one) => one.x0), share((one) => one.x1), share(middle)];
    const align = centre > left && centre > right ? 'middle' : right > left ? 'right' : 'left';
    // How far it may go: half-way to its neighbours, or to the table's edge.
    const beside = row(cell).filter((other) => other !== cell);
    const [low0, high0] = [cell.lines.at(-1).y, cell.y + cell.size * 0.5];
    const bars = posts.filter((box) => box[1] < high0 && box[3] > low0);
    const before = Math.max(-Infinity, ...bars.filter((box) => box[2] <= cell.x0 + 1).map((box) => 2 * box[2] - cell.x0 + 4), ...beside.filter((other) => other.x1 <= cell.x0).map((other) => other.x1));
    const after = Math.min(Infinity, ...bars.filter((box) => box[0] >= cell.x1 - 1).map((box) => 2 * box[0] - cell.x1 - 4), ...beside.filter((other) => other.x0 >= cell.x1).map((other) => other.x0));
    const least = before > -Infinity ? (before + cell.x0) / 2 + 1 : table ? Math.min(table[0], cell.x0) : cell.x0;
    const most = after < Infinity ? (after + cell.x1) / 2 - 1 : table ? Math.max(table[2], cell.x1) : cell.x1;
    const reach = Math.min(middle(cell) - least, most - middle(cell));
    const [x0, x1] = align === 'middle' ? [middle(cell) - reach, middle(cell) + reach] : align === 'right' ? [least, cell.x1] : [cell.x0, most];
    const low = cell.lines.at(-1).y;
    return {
      text: cell.text, size: cell.size, heading: false, capitals: null, lines: cell.lines, boxes: [[x0, low - cell.size * 0.25, x1, cell.y + cell.size * 0.85]],
      cell: { align, y: cell.y, lead: cell.lines.length > 1 ? (cell.y - low) / (cell.lines.length - 1) : 0, rows: cell.lines.length, table: String(table) },
    };
  });
}

// One page: its paragraphs as { html, marks, … }, and what is needed to set it again.
async function survey(pdf, node, no, after, common) {
  const page = await pdf.getPage(no);
  const [content, notes] = await Promise.all([page.getTextContent(), page.getAnnotations().catch(() => [])]);
  const view = page.getViewport({ scale: 1 });
  const bytes = contentOf(node);
  const found = read(bytes, fontReader(node.Resources(), node.context));
  const rows = new Map(); // glyphs by the height they stand at
  for (const glyph of found.glyphs) {
    const row = Math.round(glyph.y);
    if (!rows.has(row)) rows.set(row, []);
    rows.get(row).push(glyph);
  }
  const near = (x0, x1, y, off) => {
    const list = [];
    for (let row = Math.floor(y - off - 1); row <= y + off + 1; row++) {
      for (const glyph of rows.get(row) || []) {
        const middle = glyph.x + glyph.w / 2;
        if (Math.abs(glyph.y - y) <= off && middle >= x0 && middle <= x1) list.push(glyph);
      }
    }
    return list;
  };
  const links = [];
  for (const { subtype, rect, url, dest } of notes) {
    if (subtype !== 'Link' || !(url || dest)) continue;
    links.push({ rect: [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])], url, dest });
  }
  const linkAt = (glyph) => links.findIndex(({ rect }) => glyph.x + glyph.w / 2 > rect[0] && glyph.x + glyph.w / 2 < rect[2] && glyph.y + glyph.size * 0.3 > rect[1] && glyph.y + glyph.size * 0.3 < rect[3]);

  const all = paragraphs(content.items, found.posts);
  const sizes = new Map();
  for (const para of all) if (kind(para) === 'text') sizes.set(para.size, (sizes.get(para.size) || 0) + para.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
  const columns = all.filter((para) => para.text.length > 200 && !para.heading).flatMap((para) => para.boxes);

  // A table set with rules: three or more as wide as each other, one under another.
  const rules = found.lines.filter(({ box }) => box[2] - box[0] > 60);
  const tables = [];
  for (const rule of rules) {
    const same = rules.filter(({ box }) => Math.abs(box[0] - rule.box[0]) < 4 && Math.abs(box[2] - rule.box[2]) < 4);
    if (same.length > 2) tables.push({ box: [rule.box[0], Math.min(...same.map(({ box }) => box[1])), rule.box[2], Math.max(...same.map(({ box }) => box[3]))], rules: [...new Set(same.map(({ box }) => box[1]))] });
  }
  const inTable = ([x0, y0, x1, y1]) => tables.some(({ box }) => (x0 + x1) / 2 > box[0] && (x0 + x1) / 2 < box[2] && (y0 + y1) / 2 > box[1] && (y0 + y1) / 2 < box[3]);
  const wide = (line, ems) => line.parts.filter((part, i) => i && part.x - line.parts[i - 1].x - line.parts[i - 1].w > part.size * ems).length;
  const tabular = (para) => {
    if (CAPTION.test(para.text)) return false;
    const within = inTable(para.boxes[0]);
    // (what a rule runs through is no paragraph)
    const [high, low] = [para.lines[0].y, para.lines.at(-1).y];
    if (within && tables.some(({ box, rules }) => para.boxes[0][0] > box[0] - 5 && para.boxes[0][2] < box[2] + 5 && rules.some((y) => y < high && y > low + para.size * 0.5))) return true;
    // (between a table's rules columns can be close; but a sentence there, set wide or after a label, is one)
    const gaps = para.lines.map((line) => wide(line, within ? 0.55 : 1.5));
    const share = gaps.filter(Boolean).length / gaps.length;
    const some = gaps.some((n) => n > 2) || para.lines.some((line) => wide(line, within ? 0.9 : 1.5) > 1);
    if (some && (para.lines.length < 3 || share >= 0.5)) return true;
    if (gaps.length > 1 && (within && para.text.length >= 80 ? share === 1 : share >= 0.5)) return true;
    return para.text.length < 80 && within;
  };

  const paras = [];
  const held = []; // what is translated, in the page's order; then the tables' cells
  const tableLines = [];
  for (const [i, para] of all.entries()) {
    const what = kind(para);
    if (isReferences(para, all.slice(i + 1))) after.references = true;
    else if (after.references && isAppendix(para)) after.references = false;
    else if (after.references) continue;
    if (what === 'text' ? tabular(para) : para.boxes.some(inTable)) {
      // (rows without rules round them are as often a figure's axis)
      if (para.boxes.some(inTable)) tableLines.push(...para.lines);
      continue;
    }
    if (what !== 'text') continue;
    if (!para.heading && para.size < body * 0.85 && para.text.length < 40 && !CAPTION.test(para.text)) continue; // a figure's label
    // (and what a form draws on a page that writes its own text is a figure's as well)
    const parts = para.lines.flatMap((line) => line.parts);
    if (found.glyphs.length > 200 && parts.filter((part) => near(part.x - 0.4, part.x + part.w + 0.4, part.y, Math.max(0.6, part.size * 0.06)).length).length * 2 < parts.length) continue;
    held.push(para);
  }
  // (every rule of a table has found the same table)
  const each = tables.filter((one, i) => tables.findIndex((other) => String(other.box) === String(one.box)) === i);
  if (common) held.push(...cells(tableLines, each, found.posts, common));

  for (const para of held) {
    // Its strings with their glyphs. (A list's mark is left where it stands.)
    const strings = [];
    para.lines.forEach((line, row) => line.parts.forEach((part, i) => strings.push({ ...part, line, row, first: i === 0, glyphs: near(part.x - 0.4, part.x + part.w + 0.4, part.y, Math.max(0.6, part.size * 0.06)) })));
    // An accent joined to the words before it ("obtain ˆ", and then the f it stands over) is a string of its own.
    for (let i = strings.length - 1; i >= 0; i--) {
      const { str, glyphs } = strings[i];
      const mark = glyphs.length > 1 && str.trim().length > 1 && str.match(/\s*([\u02c6\u02c7\u02d8-\u02dd\u00af\u00a8\u00b4`^])$/);
      if (!mark) continue;
      // (often raised a little off the line; the letter under it is found at the same place, in another font)
      const { x, y, w, size } = strings[i];
      const same = [...new Set([...glyphs, ...near(x, x + w + 1, y, size * 0.5)])].filter((glyph) => glyph.base === glyphs[0].base);
      const over = same.reduce((last, glyph) => (glyph.x + glyph.w > last.x + last.w ? glyph : last));
      strings.splice(i, 1, { ...strings[i], str: str.slice(0, mark.index), glyphs: glyphs.filter((glyph) => glyph !== over), w: over.x - x },
        { ...strings[i], str: mark[1], glyphs: [over], x: over.x, w: over.w, first: false, gap: /^\s/.test(mark[0]) });
    }
    const listed = strings[0].str.match(/^\s*[^\p{L}\p{N}]\s+(?=\S)/u);
    if (listed && BULLET.test(para.text)) {
      const { str, glyphs } = strings[0];
      const [own, ...others] = [...glyphs].sort((a, b) => a.x - b.x);
      if (others.length) strings.splice(0, 1, { ...strings[0], str: str.trim()[0], glyphs: [own], w: own.w }, { ...strings[0], str: str.slice(listed[0].length), glyphs: others, x: others[0].x, w: strings[0].x + strings[0].w - others[0].x });
    }
    const bullet = strings.length > 1 && BULLET.test(para.text) && strings[0].str.trim().length === 1;
    if (bullet) strings.shift();
    const tally = (key) => {
      const counts = new Map();
      for (const string of strings) for (const glyph of string.glyphs) counts.set(key(glyph), (counts.get(key(glyph)) || 0) + 1);
      return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    };
    const main = tally((glyph) => familyOf(glyph.base));
    const usual = tally((glyph) => glyph.rgb);
    const heavy = (base) => /bold|black|heavy|semibold|demi|cmbx|medi(?!um)|-bd/i.test(base);
    const bold = strings.reduce((sum, { glyphs, str }) => sum + (heavy(glyphs[0]?.base || '') ? str.length : 0), 0) > para.text.length * 0.6;

    // Strings → runs of one look, or a bit of a formula.
    const runs = [];
    for (const string of strings) {
      const base = string.glyphs[0]?.base || '';
      const word = /(?:(?![\u{1d400}-\u{1d7ff}])\p{L}){3,}/u.test(string.str);
      const off = Math.abs(string.y - string.line.y) > string.line.size * 0.12 || string.size < string.line.size * 0.8;
      const shared = { line: string.line, row: string.row, parts: [string], bold: !bold && heavy(base), italic: /ital|obli|cmti|slant|-it\b/i.test(base) };
      // (an accent set on its own, over a letter; a letter that is one of mathematics)
      const accent = /^[\p{Sk}\p{Lm}\p{M}\p{Co}\p{Cc}]+$/u.test(string.str.trim()) || /^[\u{1d400}-\u{1d7ff}]+$/u.test(string.str.trim());
      const math = MATH.test(base) || accent || (off && string.str.trim().length < 12 && !/\s/.test(string.str.trim())) || (!word && !!base && familyOf(base) !== main);
      const before = runs.length ? (string.first ? 'line' : string.gap || /^\s/.test(string.str)) : false;
      // Where the colour or the link changes inside a string (pdf.js joins what has one font).
      const groups = [];
      for (const glyph of string.glyphs) {
        const key = `${glyph.rgb === usual ? '' : glyph.rgb}|${linkAt(glyph)}`;
        if (groups.at(-1)?.key === key) groups.at(-1).glyphs.push(glyph);
        else groups.push({ key, glyphs: [glyph] });
      }
      const chars = [...string.str];
      if (math || groups.length < 2) {
        const [hue = '', link = '-1'] = (groups[0]?.key || '|-1').split('|');
        runs.push({ ...shared, text: string.str, math, before, hue, link: +link });
        continue;
      }
      const total = letters(string.str);
      let passed = 0;
      let from = 0;
      groups.forEach(({ key, glyphs }, k) => {
        passed += glyphs.length;
        let to = chars.length;
        if (k < groups.length - 1) {
          const goal = Math.round((passed / string.glyphs.length) * total);
          for (to = from; to < chars.length && letters(chars.slice(0, to).join('')) < goal; to++);
          // (ligatures and the like put the count off by one or two: the nearest edge of a word)
          const edge = (i) => i <= 0 || i >= chars.length || !/[\p{L}\p{N}]/u.test(chars[i - 1]) || !/[\p{L}\p{N}]/u.test(chars[i]);
          for (const by of [0, 1, -1, 2, -2, 3, -3]) if (to + by > from && edge(to + by)) { to += by; break; }
        }
        const [hue, link] = key.split('|');
        const text = chars.slice(from, to).join('');
        const [left, right] = [glyphs[0].x, Math.max(...glyphs.map((glyph) => glyph.x + glyph.w))];
        if (text) runs.push({ ...shared, parts: [{ ...string, str: text, glyphs, x: left, w: right - left }], text, math: false, before: from ? false : before, hue, link: +link });
        from = to;
      });
    }
    // Numbers, signs and brackets between bits of a formula belong to it.
    const joins = (run) => run.text.trim().length < 12 && /^[\d\s.,()[\]{}=+\-−×·/<>|~∼:]*\p{L}?[\d\s.()[\]{}=+\-−×·/<>|~∼:]*$/u.test(run.text);
    for (let pass = 0; pass < 3; pass++) {
      runs.forEach((run, i) => {
        if (run.math || !joins(run)) return;
        const beside = (other) => other?.math && other.line === run.line;
        const [before, next] = [beside(runs[i - 1]), beside(runs[i + 1])];
        if ((before && next) || (next && /^[\d.(]+$/.test(run.text.trim())) || (before && /^[\d)\]]+$/.test(run.text.trim()))) run.math = true;
      });
    }

    const marks = [];
    let html = '';
    let open = null;
    const close = () => {
      if (open) html += '</span>';
      open = null;
    };
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i];
      let gap = run.before ? ' ' : '';
      const tail = html.replace(/<\/?span[^>]*>/g, '');
      if (run.before === 'line' && /\p{L}-$/u.test(tail) && (para.capitals || /^\p{Ll}/u).test(run.text)) {
        html = html.replace(/-((?:<\/span>)?)$/, '$1');
        gap = '';
      }
      if (run.math) {
        const bits = [run];
        while (runs[i + 1]?.math && runs[i + 1].line === run.line) bits.push(runs[++i]);
        close();
        const parts = bits.flatMap((bit) => bit.parts);
        const rect = [
          Math.min(...parts.map((part) => part.x)) - 0.3, Math.min(...parts.map((part) => part.y - part.size * 0.28)),
          Math.max(...parts.map((part) => part.x + part.w)) + 0.3, Math.max(...parts.map((part) => part.y + part.size * 0.8)),
        ];
        const lines = found.lines.filter(({ box }) => box[0] > rect[0] - 1 && box[2] < rect[2] + 1 && box[1] > rect[1] - 1 && box[3] < rect[3] + 2);
        marks.push({ rect, base: run.line.y, em: run.line.size, glyphs: [...new Set(parts.flatMap((part) => part.glyphs))], lines, link: run.link });
        const said = bits.map((bit, k) => (k && bit.before ? ' ' : '') + bit.text).join('').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
        html += `${gap}<span i=${marks.length}>${esc(said) || 'x'}</span>`;
        continue;
      }
      const look = run.bold || run.italic || run.hue || run.link >= 0 ? [run.bold, run.italic, run.hue, run.link].join() : null;
      if (open !== look) {
        close();
        html += gap;
        gap = '';
        if (look) {
          marks.push({ bold: run.bold, italic: run.italic, hue: run.hue, link: run.link });
          html += `<span i=${marks.length}>`;
          open = look;
        }
      }
      html += gap + esc(run.text);
    }
    close();
    html = html.replace(/\s+/g, ' ').trim();
    if (!html || html.length > 7900) continue;

    // Its glyphs, whatever of them pdf.js gave no string for (accents), and the lines among them.
    const glyphs = new Set(strings.flatMap((string) => string.glyphs));
    const lines = new Set(marks.flatMap((mark) => mark.lines || []));
    const bare = []; // strings that are drawn by a form: covered
    para.lines.forEach((line, row) => {
      const x0 = row === 0 && bullet ? strings[0].x - 0.5 : line.x0 - 0.5;
      for (const glyph of near(x0, line.x1 + 0.5, line.y, line.size * 0.35)) glyphs.add(glyph);
      for (const one of found.lines) if (one.box[0] > x0 - 1.5 && one.box[2] < line.x1 + 2 && one.box[1] > line.y - line.size * 0.35 && one.box[3] < line.y + line.size * 0.75) lines.add(one);
    });
    for (const string of strings) if (string.str.trim() && !string.glyphs.length) bare.push([string.x - 0.6, string.y - string.size * 0.32, string.x + string.w + 0.6, string.y + string.size * 0.85]);

    const [x0, , x1] = para.boxes[0];
    const starts = para.lines.slice(1).filter((line) => line.x0 < x1).map((line) => line.x0);
    const rest = starts.length ? Math.min(...starts) : bullet ? strings[0].x : x0;
    // Centred: every line about one middle, its column's or the page's, and not all from one left edge.
    const about = (left, right) => para.lines.every((line) => Math.abs((line.x0 + line.x1) / 2 - (left + right) / 2) < 4);
    const column = columns.find((box) => box[0] - 3 < x0 && box[2] + 3 > x1);
    const [vx0, , vx1] = page.view;
    paras.push({
      html, marks, glyphs, lines, bare, boxes: para.cell && bullet ? para.boxes.map(([, y0, x1, y1]) => [strings[0].x, y0, x1, y1]) : para.boxes, size: para.size, bold: bold || para.heading, heading: para.heading, hue: usual,
      cell: para.cell,
      head: para.heading || para.cell ? para.text.match(/^((?:[A-Z]|\d+)(?:\.\d+)*\.?\s+)?(.*?)\.?$/) : null,
      lead: para.cell ? [0, 0] : [Math.max(0, (bullet ? strings[0].x : para.lines[0].x0) - x0), Math.max(0, para.boxes.length === 1 ? rest - x0 : 0)],
      centred: para.cell ? para.cell.align === 'middle' : !bullet && (para.lines.some((line) => line.x0 - x0 > 6) || x0 - (column ? column[0] : vx0 + (vx1 - vx0) * 0.18) > 6) && (about(x0, x1) && para.lines.length > 1 ? true : about(vx0, vx1) || (!!column && about(column[0], column[2]))),
      edge: column ? column[2] : Math.max(x1, vx1 - 40),
    });
  }
  const [a, b, c, d, e, f] = view.transform;
  return { no, W: view.width, H: view.height, place: [a, -b, c, -d, e, view.height - f], view: page.view, bytes, found, links, paras, texts: [] };
}

// --- Translating ---

const MARK = /<span\s+i\s*=\s*["']?(\d+)["']?\s*>|<\/span\s*>/gi;

// Every formula is there, once.
function whole(text, marks) {
  const seen = new Map();
  for (const [, n] of text.matchAll(MARK)) if (n) seen.set(+n, (seen.get(+n) || 0) + 1);
  return marks.every((mark, i) => !mark.rect || seen.get(i + 1) === 1);
}
// A translation that is one: names stay as they are, and so does what the engine left alone.
const isChinese = (text) => {
  const plain = text.replace(MARK, '');
  const han = (plain.match(/\p{Script=Han}/gu) || []).length;
  return han > 0 && han * 12 > (plain.match(/\p{L}/gu) || []).length - han;
};

// --- Setting ---

const decode = (text) => text.replace(/<\/?[a-z][^<>]*>/gi, '').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<\/?su[bp]>/g, ''); // (Google writes a <sup> of its own now and then)

// A translation → what is set one after another: { text, look } (a word, or one Chinese character) and { mark } (a formula).
function tokens(html, marks) {
  const out = [];
  const stack = [];
  let look = {};
  let mute = false;
  let from = 0;
  const words = (text) => {
    if (!mute) for (const [word] of decode(text).matchAll(/[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff.\-/%'’&@_+=]+|\s+|—+|…+|[^]/gu)) out.push({ text: /^\s+$/.test(word) ? ' ' : word, look });
  };
  for (const got of html.matchAll(MARK)) {
    words(html.slice(from, got.index));
    from = got.index + got[0].length;
    if (!got[1]) {
      [look, mute] = stack.pop() || [{}, false];
      continue;
    }
    stack.push([look, mute]);
    const mark = marks[got[1] - 1];
    if (mark?.rect) {
      if (!mute) out.push({ mark, look: { link: mark.link } });
      mute = true;
    } else if (mark) {
      look = mark;
    }
  }
  words(html.slice(from));
  const han = (one) => !!one.text && HAN.test(one.text);
  const latin = (one) => !!one.mark || /^[A-Za-z0-9]/.test(one.text);
  // (an index sits on the word before it)
  const index = (one) => !!one.mark && one.mark.glyphs.length > 0 && one.mark.glyphs.every((glyph) => glyph.y > one.mark.base + one.mark.em * 0.15);
  return out.flatMap((one, i) => {
    const before = out[i - 1];
    // (Google puts spaces round a link's words: [ 41 ])
    if (one.text === ' ' && ((out[i + 1] && index(out[i + 1])) || /^[)\],.;:，。）]/.test(out[i + 1]?.text || '') || /[[(（]$/.test(before?.text || ''))) return [];
    return before && !index(one) && ((han(before) && latin(one)) || (latin(before) && han(one))) ? [{ text: ' ', look: {} }, one] : [one];
  });
}

const n3 = (value) => +value.toFixed(3);

async function compose(src, pages, both, [regular, heavy], stopped) {
  const { PDFDocument, PDFName, PDFString, PDFDict } = PDFLib;
  const key = (text) => PDFName.of(text);
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const fonts = [await out.embedFont(regular, { subset: true }), await out.embedFont(heavy, { subset: true })];
  const has = new Set(fonts[0].getCharacterSet());
  const widths = [new Map(), new Map()];
  const measure = (font, text) => {
    let width = widths[font].get(text);
    if (width == null) widths[font].set(text, width = fonts[font].widthOfTextAtSize(text, 1));
    return width;
  };
  const copies = await out.copyPages(src, pages.map((_, i) => i));
  const context = out.context;
  const sheets = pages.map(({ W, H }) => out.addPage([both ? W * 2 : W, H]));

  for (const [i, entry] of pages.entries()) {
    if (i % 4 === 3) await new Promise((done) => setTimeout(done));
    if (stopped()) return null;
    const { W, place, view, bytes, found, links, paras, texts } = entry;
    const node = copies[i].node;
    const sheet = sheets[i];
    const resources = node.get(key('Resources')) || context.obj({});
    const group = node.get(key('Group'));
    const form = (content) => sheet.node.newXObject('P', context.register(context.flateStream(content, { Type: 'XObject', Subtype: 'Form', BBox: view, Resources: resources, ...(group ? { Group: group } : {}) })));
    // The copied page itself is not used, only what it draws with.
    for (const at of ['Contents']) {
      const held = node.get(key(at));
      const list = node.Contents();
      if (list instanceof PDFLib.PDFArray) for (let k = 0; k < list.size(); k++) if (list.get(k) instanceof PDFLib.PDFRef) context.delete(list.get(k));
      if (held instanceof PDFLib.PDFRef) context.delete(held);
    }
    context.delete(copies[i].ref);

    const named = fonts.map((font) => sheet.node.newFontDictionary('F', font.ref));
    const theirs = new Map(); // the page's own fonts, for its formulas
    const theirFont = (name) => {
      if (!theirs.has(name)) {
        const dict = (resources instanceof PDFDict ? resources : context.lookup(resources)).lookup(key('Font'));
        theirs.set(name, sheet.node.newFontDictionary('O', dict.get(key(name))).asString().slice(1));
      }
      return theirs.get(name);
    };

    const fontFor = (para, one) => (para.bold || one.look?.bold ? 1 : 0);
    const widthOf = (para, one, size) => (one.mark ? ((one.mark.rect[2] - one.mark.rect[0]) / one.mark.em) * size : measure(fontFor(para, one), one.text) * size);
    // The lines a paragraph takes at a size, box by box; null when they are too many.
    const breakUp = (para, list, size) => {
      const boxes = para.boxes.map(([x0, y0, x1, y1]) => ({ x0, y0, x1: !para.cell && para.boxes.length === 1 && para.lead[1] === 0 && !para.centred && para.edge - x1 > 0 && y1 - y0 < para.size * 2 ? para.edge : x1, y1 }));
      const most = boxes.map((box) => para.cell?.rows || Math.max(1, Math.floor((box.y1 - box.y0 + size * 0.35) / (size * 1.24))));
      const lines = [];
      let line = [];
      let box = 0;
      let used = 0;
      let x = para.centred ? 0 : para.lead[0];
      const end = (last) => {
        while (line.at(-1)?.text === ' ') line.pop();
        lines.push({ line, box, last, lead: para.centred ? 0 : para.lead[lines.length ? 1 : 0] });
        line = [];
        x = para.centred ? 0 : para.lead[1];
        if (++used >= most[box] && box < boxes.length - 1) {
          box++;
          used = 0;
        }
      };
      for (const one of list) {
        if (one.text === ' ' && !line.length) continue;
        const width = widthOf(para, one, size);
        const room = boxes[box].x1 - boxes[box].x0;
        // (closing punctuation is squeezed in when it is only a little too much)
        const squeezed = !para.cell && one.text && NOT_FIRST.test(one.text) && x + width < room + size * 1.05 && line.length > 12;
        if (x + width > room + 0.1 && line.length && !squeezed) {
          if (one.text === ' ') { end(false); continue; }
          const carry = [];
          if (one.text && NOT_FIRST.test(one.text)) while (line.length > 2 && line.at(-1).text && line.at(-1).text !== ' ' && (!carry.length || NOT_FIRST.test(carry[0].text))) carry.unshift(line.pop());
          while (line.length > 1 && line.at(-1).text && NOT_LAST.test(line.at(-1).text)) carry.unshift(line.pop());
          end(false);
          for (const moved of carry) {
            line.push(moved);
            x += widthOf(para, moved, size);
          }
        }
        line.push(one);
        x += width;
      }
      if (line.length) end(true);
      const per = boxes.map((_, k) => lines.filter((made) => made.box === k).length);
      if (para.cell && lines.some((made) => made.line.reduce((sum, one) => sum + widthOf(para, one, size), 0) > boxes[0].x1 - boxes[0].x0 + 0.5)) return null;
      return per.every((count, k) => count <= most[k]) ? { lines, boxes, per } : null;
    };

    const sized = paras.map((para, k) => ({ para, text: texts[k] })).filter(({ text }) => text).map(({ para, text }) => {
      const list = tokens(text, para.marks);
      for (const one of list) if (one.text && ![...one.text].every((char) => has.has(char.codePointAt(0)))) one.text = [...one.text].map((char) => [char, ...char.normalize('NFKC')].find((other) => has.has(other.codePointAt(0))) || (console.debug('no glyph for', char.codePointAt(0).toString(16)), '□')).join('');
      let ratio = para.cell ? 0.93 : 0.97;
      const least = para.cell ? 0.7 : 0.5;
      while (ratio > least && !breakUp(para, list, para.size * ratio)) ratio -= 0.015;
      return { para, list, ratio, fits: ratio > least || !para.cell };
    }).filter(({ fits }) => fits); // (a cell too narrow for its translation keeps its own words)
    // A table's cells are of one size, but for the few that need much less.
    const tableSizes = new Map();
    for (const { para, ratio } of sized) if (para.cell) tableSizes.set(para.cell.table, Math.max(0.84, Math.min(ratio, tableSizes.get(para.cell.table) ?? 1)));

    const goneGlyphs = new Set(sized.flatMap(({ para }) => [...para.glyphs]));
    const goneLines = new Set(sized.flatMap(({ para }) => [...para.lines]));
    let own = null;
    const original = () => (own ||= form(bytes));
    const back = sized.length ? form(goneGlyphs.size || goneLines.size ? without(bytes, found, goneGlyphs, goneLines) : bytes) : original();
    const matrix = (dx) => `${[...place.slice(0, 4), place[4] + dx, place[5]].map(n3).join(' ')} cm`;
    const dx = both ? W : 0;
    const ops = [];
    if (both) ops.push(`q ${matrix(0)} ${original()} Do Q`);
    ops.push(`q ${matrix(dx)} q ${back} Do Q`);
    for (const { para } of sized) for (const [x0, y0, x1, y1] of para.bare) ops.push(`1 g ${n3(x0)} ${n3(y0)} ${n3(x1 - x0)} ${n3(y1 - y0)} re f`);

    // One size for the page's paragraphs, unless one of them needs much less.
    const long = sized.filter(({ para, list }) => !para.heading && !para.cell && list.length > 60).map(({ ratio }) => ratio);
    const common = Math.max(0.88, Math.min(0.97, ...long));
    const notes = []; // links on the translated page: { link, rect }
    for (const { para, list, ratio } of sized) {
      let size = para.size * (para.heading ? ratio : Math.min(ratio, para.cell ? tableSizes.get(para.cell.table) : common));
      let made = breakUp(para, list, size);
      // (a size at which it does fit was found above; a paragraph that never does goes on under its box)
      if (!made) made = breakUp(para, list, size = para.size * ratio) || breakUp({ ...para, boxes: para.boxes.map(([x0, y0, x1, y1], k) => (k === para.boxes.length - 1 ? [x0, y0 - 1000, x1, y1] : [x0, y0, x1, y1])) }, list, size);
      const spots = para.cell ? [{ y: para.cell.y - (para.cell.lead * (para.cell.rows - made.lines.length)) / 2, lead: para.cell.lead }] : made.boxes.map((box, k) => ({
        y: box.y1 - size * 0.86,
        lead: made.per[k] > 1 ? Math.min(size * 1.62, Math.max(size * 1.24, (box.y1 - Math.max(box.y0, para.boxes[k][1]) - size) / (made.per[k] - 1))) : 0,
      }));
      const plain = para.hue && para.hue !== '0,0,0' ? para.hue : '0,0,0';
      for (const { line, box, last, lead } of made.lines) {
        const { x0, x1 } = made.boxes[box];
        const spot = spots[box];
        const room = x1 - x0 - lead;
        const total = line.reduce((sum, one) => sum + widthOf(para, one, size), 0);
        // What a line lacks goes after its Chinese characters and its spaces, not into its words.
        const gives = (one) => (one.text && !/^[A-Za-z0-9\u00c0-\u03ff]/.test(one.text) ? [...one.text].length : 0);
        const slots = line.reduce((sum, one) => sum + gives(one), 0) - gives(line.at(-1));
        let gap = !para.centred && !para.cell && slots > 0 && (!last || total > room) ? (room - total) / slots : 0;
        if (gap > size * 0.3) gap = 0;
        let x = x0 + lead + (para.centred ? (room - total) / 2 : para.cell?.align === 'right' ? room - total : 0);
        for (const one of line) {
          const width = widthOf(para, one, size) + gap * gives(one);
          if (one.mark) {
            const { rect, base, em, glyphs, lines } = one.mark;
            const k = size / em;
            if (glyphs.length) {
              for (const glyph of glyphs) ops.push(again(glyph, theirFont(glyph.font), k, rect[0], base, x, spot.y));
              for (const { box: [a, b, c, d], rgb } of lines) ops.push(`${rgb.split(',').map((value) => n3(value / 255)).join(' ')} rg ${n3((a - rect[0]) * k + x)} ${n3((b - base) * k + spot.y)} ${n3((c - a) * k)} ${n3((d - b) * k)} re f`);
            } else {
              ops.push(`q ${n3(k)} 0 0 ${n3(k)} ${n3(x - rect[0] * k)} ${n3(spot.y - base * k)} cm ${rect.slice(0, 2).map(n3).join(' ')} ${n3(rect[2] - rect[0])} ${n3(rect[3] - rect[1])} re W n ${original()} Do Q`);
            }
          } else {
            const font = fontFor(para, one);
            const hue = (one.look.hue || plain).split(',').map((value) => n3(value / 255)).join(' ');
            const slant = one.look.italic && /^[A-Za-z]/.test(one.text) ? 0.2 : 0;
            ops.push(`BT 0 Tr ${hue} rg ${named[font]} ${n3(size)} Tf ${n3(gives(one) ? gap : 0)} Tc 1 0 ${slant} 1 ${n3(x)} ${n3(spot.y)} Tm ${fonts[font].encodeText(one.text)} Tj 0 Tc ET`);
          }
          if (one.look?.link >= 0) {
            const rect = [x, spot.y - size * 0.25, x + width, spot.y + size * 0.9];
            const before = notes.at(-1);
            if (before?.link === links[one.look.link] && Math.abs(before.rect[1] - rect[1]) < 1 && rect[0] - before.rect[2] < size) before.rect[2] = rect[2];
            else notes.push({ link: links[one.look.link], rect });
          }
          x += width;
        }
        spot.y -= spot.lead;
      }
    }
    ops.push('Q');
    sheet.node.addContentStream(context.register(context.flateStream(new TextEncoder().encode(ops.join('\n')))));

    // Links: the original's where it stands, and on the translated page where their words went.
    const annotate = ({ link, rect }, by) => {
      const corner = (x, y) => [x * place[0] + y * place[2] + place[4] + by, x * place[1] + y * place[3] + place[5]];
      const [[ax, ay], [bx, by2]] = [corner(rect[0], rect[1]), corner(rect[2], rect[3])];
      const note = { Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0], Rect: [Math.min(ax, bx), Math.min(ay, by2), Math.max(ax, bx), Math.max(ay, by2)].map(n3) };
      if (link.url) note.A = { Type: 'Action', S: 'URI', URI: PDFString.of(link.url) };
      else if (link.to && sheets[link.to.page]) note.Dest = [sheets[link.to.page].ref, 'XYZ', null, link.to.y == null ? null : n3(link.to.y), null];
      else return;
      sheet.node.addAnnot(context.register(context.obj(note)));
    };
    if (both) for (const link of links) annotate({ link, rect: link.rect }, 0);
    const moved = [...goneGlyphs];
    for (const link of links) if (!moved.some((glyph) => glyph.x + glyph.w / 2 > link.rect[0] && glyph.x + glyph.w / 2 < link.rect[2] && glyph.y + glyph.size * 0.3 > link.rect[1] && glyph.y + glyph.size * 0.3 < link.rect[3])) annotate({ link, rect: link.rect }, dx);
    for (const note of notes) annotate(note, dx);
  }
  return out.save();
}

// pdf: pdf.js's document. translate(items, once, got): calls got(i, translation or
// null) for each, may throw; once: a second time. progress(done, total). tables: their cells
// as well. stopped(): the reader has given up. → { paragraphs, kept (those left in
// the original's words), file(both, stopped) → bytes }, or null when stopped.
export async function translated(pdf, { translate, progress, stopped, tables }) {
  const fonts = await load();
  const { PDFDocument, PDFName } = PDFLib;
  let src;
  try {
    src = await PDFDocument.load(await pdf.getData(), { updateMetadata: false });
  } catch (e) {
    throw new Error(/encrypt/i.test(String(e?.message)) ? '此 PDF 已加密，无法导出' : '无法解析此 PDF，不能导出');
  }
  const pages = [];
  const after = { references: false };
  // The words the file's prose has in lower case: what a table's cell says in them is translated.
  const common = tables ? new Set() : null;
  for (let no = 1; common && no <= pdf.numPages; no++) {
    for (const para of paragraphs((await (await pdf.getPage(no)).getTextContent()).items)) {
      if (para.text.length > 80 && kind(para) === 'text') for (const word of para.text.match(/(?<!\p{L})\p{Ll}{3,}(?!\p{L})/gu) || []) common.add(word);
    }
    if (stopped()) return null;
  }
  for (let no = 1; no <= pdf.numPages; no++) {
    pages.push(await survey(pdf, src.getPage(no - 1).node, no, after, common));
    if (stopped()) return null;
  }
  // Where the file's own links lead: a page of it, and how far up.
  const known = new Map();
  for (const { links } of pages) {
    for (const link of links) {
      if (link.url) continue;
      const name = JSON.stringify(link.dest);
      if (!known.has(name)) {
        known.set(name, await (async () => {
          const dest = typeof link.dest === 'string' ? await pdf.getDestination(link.dest) : link.dest;
          if (!dest) return null;
          const page = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
          return { page, y: dest[1]?.name === 'XYZ' ? dest[3] : /^FitB?H$/.test(dest[1]?.name) ? dest[2] : null };
        })().catch(() => null));
      }
      link.to = known.get(name);
    }
  }

  const all = pages.flatMap((page) => page.paras.map((para, k) => ({ page, para, k }))).filter(({ page, para, k }) => {
    const said = Object.hasOwn(HEADS, para.head?.[2].toLowerCase() ?? '') ? HEADS[para.head[2].toLowerCase()] : null;
    if (said) page.texts[k] = esc((para.head[1] || '') + said);
    return !said;
  });
  if (!all.length) throw new Error('此 PDF 没有可翻译的文字（可能是图片或扫描件）');
  let done = 0;
  progress(0, all.length);
  const ask = async (list, once) => {
    const failed = [];
    await translate(list.map(({ para }) => para.html), once, (i, text) => {
      const { page, para, k } = list[i];
      const good = !!text && whole(text, para.marks);
      if (good) page.texts[k] = isChinese(text) ? text : '';
      if (!good && !once) failed.push(list[i]);
      else progress(++done, all.length);
    });
    return failed;
  };
  const failed = await ask(all, false);
  if (stopped()) return null;
  // A formula lost on the way: asked for once more. Lost again, the paragraph keeps its own words.
  if (failed.length) await ask(failed, true);
  if (stopped()) return null;
  // (or a copy of a page would bring along every page its links lead to)
  for (const page of src.getPages()) for (const name of ['Annots', 'B', 'AA', 'Metadata', 'Thumb', 'PieceInfo']) page.node.delete(PDFName.of(name));
  return {
    paragraphs: all.length,
    kept: all.filter(({ page, k }) => page.texts[k] === undefined).length,
    file: (both, given) => compose(src, pages, both, fonts, given),
  };
}
