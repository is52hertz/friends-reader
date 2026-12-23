// Friends Reader — a PDF page's text items (pdf.js getTextContent) → paragraphs, for the reader.
//
// A PDF has no paragraphs, only strings at positions. Strings on one baseline make a line; lines
// that follow each other at the same size and normal leading make a paragraph, which ends at a
// first-line indent, at a short last line that ends a sentence, at a bigger gap, or at a change of
// size. A paragraph running on into the next column is put back together when the cut falls
// inside a sentence. The order is pdf.js's (the order the file draws its text in), which follows
// reading order in papers and books; a file that draws its text in another order comes out mixed.

// The mark an item of a list starts with.
export const BULLET = /^([•◦▪‣∙■●○►]\s*|[–—]\s+)(?=\S)/;

// items → [{ text, size, heading, boxes: [[x0, y0, x1, y1], …], lines, bits }], coordinates in PDF units
// (y up). boxes: one per column the paragraph runs in. bits: the box of every string in it, which
// reach where the lines' boxes do not (a sum's limits, an index under the last line).
// lines: each with its strings (parts), for pdf-export.js.
// bars: the upright rules on the page, when they are known: a line does not run through one.
export function paragraphs(items, bars = []) {
  const lines = toLines(items, bars);
  if (!lines.length) return [];
  const body = bodySize(lines);
  const found = [];
  let now = null;

  for (const line of lines) {
    const prev = now?.lines.at(-1);
    let joins = false;
    let newBox = false;
    // (an item of a list is a paragraph of its own, and so is a footnote: it starts with a small raised number)
    const [first] = line.parts;
    const note = first.size < line.size * 0.8 && first.y > line.y + line.size * 0.15 && /^[\d*†‡§]{1,2}$/.test(first.str.trim());
    // A dash can also stand at the start of a line in the middle of a sentence: it is a mark when the
    // line is set in, or when the paragraph so far is an item itself.
    const item = BULLET.test(line.text) && (!/^[–—]/.test(line.text) || BULLET.test(now?.lines[0].text || '') || (prev && line.x0 - Math.min(...now.lines.map((other) => other.x0)) > line.size * 0.6));
    // One size, or nearly: words in a typewriter face can be most of a line, and a little bigger or smaller.
    const shares = (one, other) => [...one.sizes].some(([size, chars]) => Math.abs(size - other.size) < 0.6 && chars > one.text.length * 0.2);
    const alike = prev && (Math.abs(line.size - prev.size) < 0.6 || (Math.abs(line.size - prev.size) < prev.size * 0.15 && (shares(line, prev) || shares(prev, line))));
    if (alike && !note && !item && !(now.lines.length === 1 && smallCaps(prev) && !smallCaps(line))) {
      const lead = Math.max(line.size, prev.size);
      const gap = prev.y - line.y; // > 0: the line is under the previous one
      // (an item of a list hangs from its mark: its other lines start further in)
      const hangs = now.lines.length > 1 && BULLET.test(now.lines[0].text);
      const left = Math.min(...now.lines.slice(hangs ? 1 : 0).map((other) => other.x0));
      const right = Math.max(...now.lines.map((other) => other.x1));
      // (the line after an indented first line starts up to a few ems to its left)
      if (gap > 0 && gap < lead * 1.75 && line.x0 > left - lead * 3 && line.x0 < right) {
        const indented = now.lines.length > 1 && line.x0 - left > lead * 0.6;
        const ended = now.lines.length > 1 && prev.x1 < right - lead * 3 && /[.!?:;。！？”"')\]]$/.test(prev.text);
        // Centred lines (a notice, a long title) start wherever their length puts them.
        const centred = Math.abs((line.x0 + line.x1) / 2 - (left + right) / 2) < lead && Math.abs((prev.x0 + prev.x1) / 2 - (left + right) / 2) < lead;
        joins = centred || (!indented && !ended);
      } else if (gap <= 0 || gap > lead * 4) {
        // The next column (or far down the page): the same paragraph only when the cut is inside a sentence.
        joins = newBox = (/[\p{L},-]$/u.test(prev.text) && /^[\p{Ll}(]/u.test(line.text)) || (/-$/.test(prev.text) && /^\p{Ll}/u.test(line.text));
      }
    }
    if (!joins) found.push(now = { lines: [], boxes: [] });
    if (!joins || newBox) now.boxes.push([Infinity, Infinity, -Infinity, -Infinity]);
    now.lines.push(line);
    const box = now.boxes.at(-1);
    box[0] = Math.min(box[0], line.x0);
    box[1] = Math.min(box[1], line.y - line.size * 0.25);
    box[2] = Math.max(box[2], line.x1);
    box[3] = Math.max(box[3], line.y + line.size * 0.85);
  }

  return found.map(({ lines: own, boxes }) => {
    let text = '';
    for (const line of own) {
      // A word broken at the line's end is put back together ("represen-" + "tation"), unless the
      // break fell inside a compound ("English-" + "to-German"); other lines join with a space.
      if (/\p{L}-$/u.test(text) && (/^\p{Ll}/u.test(line.text) || (own.every(smallCaps) && /^\p{Lu}/u.test(line.text)))) text = (/^\p{Ll}+-/u.test(line.text) ? text : text.slice(0, -1)) + line.text;
      else text += (text ? ' ' : '') + line.text;
    }
    const size = own[0].size;
    const capitals = own.every(smallCaps) ? /^\p{Lu}/u : null;
    // Bigger than the body text, or one numbered line ("3.2 Attention"): a heading.
    const numbered = own.length === 1 && text.length < 90 && /^\d+(\.\d+)*\.?\s+\p{Lu}/u.test(text) && !/[.,;:]$/.test(text);
    return { text, size, heading: (size > body * 1.12 && text.length < 200) || numbered || !!capitals, capitals, boxes, lines: own, bits: own.flatMap((line) => line.bits) };
  });
}

// A heading in small capitals ("R" at 12, "EFERENCES" at 9.6): by the size of most of it, it would
// be the first line of the paragraph under it.
const smallCaps = ({ text, size, parts }) => text.length < 90 && !/\p{Ll}/u.test(text) && parts.some((part) => part.size > size * 1.12 && part.size < size * 1.45);

function toLines(items, bars) {
  const lines = [];
  let line = null;
  let spaced = false;
  for (const item of items) {
    const [, skewY, skewX, scaleY, x, y] = item.transform;
    if (Math.abs(skewY) > 0.01 || Math.abs(skewX) > 0.01) continue; // turned text: a margin stamp, a figure's axis
    if (!item.str.trim()) {
      spaced ||= item.str.length > 0;
      continue;
    }
    const size = Math.abs(scaleY) || item.height;
    const lead = line && Math.max(size, line.size);
    const off = line && Math.abs(y - line.y);
    // Off the baseline but carrying on to the right of the line: a root sign, an index, a fraction's
    // half. A new line never starts there.
    const raised = line && off < lead * 1.1 && x > line.x1 - lead * 0.5;
    const far = line && ((off > lead * 0.45 && !raised) || x < line.x1 - lead * 2 || x - line.x1 > lead * 4);
    const cut = line && !far && bars.some((box) => box[0] > line.x1 - 1 && box[2] < x + 1 && box[1] < y + size * 0.5 && box[3] > y);
    if (!line || far || cut) {
      lines.push(line = { x0: x, x1: x, y, text: '', sizes: new Map(), heights: new Map(), bits: [], parts: [] });
      spaced = false;
    }
    if (line.text && (spaced || x - line.x1 > size * 0.2) && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += ' ';
    line.parts.push({ str: item.str, x, y, w: item.width, size, gap: spaced || (line.parts.length > 0 && x - line.x1 > size * 0.2) });
    line.text += item.str;
    line.bits.push([x, y - size * 0.45, x + item.width, y + size]); // generous below: operators hang low
    line.x1 = Math.max(line.x1, x + item.width);
    line.sizes.set(size, (line.sizes.get(size) || 0) + item.str.length);
    // The line's size and baseline are those of most of its characters, not of a superscript in it.
    const most = [...line.sizes].sort((a, b) => b[1] - a[1])[0][0];
    // (nor of a sum's sign, which can be as big as the words and stand off their line)
    if (most === size) {
      const height = Math.round(y * 10) / 10;
      const [chars] = line.heights.get(height) || [0];
      line.heights.set(height, [chars + item.str.length, y]);
      [, line.y] = [...line.heights.values()].reduce((best, one) => (one[0] > best[0] ? one : best));
    }
    line.size = most;
    spaced = false;
  }
  for (const made of lines) made.text = made.text.replace(/\s+/g, ' ').trim();
  return lines.filter((made) => made.text);
}

// The size most of the page's characters are set in.
function bodySize(lines) {
  const chars = new Map();
  for (const line of lines) {
    const size = Math.round(line.size * 2) / 2;
    chars.set(size, (chars.get(size) || 0) + line.text.length);
  }
  return [...chars].sort((a, b) => b[1] - a[1])[0][0];
}

// What the reader does with a paragraph: 'text' is translated; 'raw' is a formula's, a table's or
// a figure's own text, which the reader shows as a piece of the page instead; 'plain' is text to
// show as it is (a line of e-mail addresses, a footnote of links); 'skip' is not shown (a page
// number, an axis's numbers).
export function kind(paragraph) {
  const { text, heading } = paragraph;
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (letters < 2) return 'skip';
  if (heading) return 'text';
  // A caption is prose however short: "Figure 1: The model."
  if (/^(figure|fig\.|table|algorithm|listing|scheme)\s*\d+\s*[:.]\s*\p{L}/iu.test(text)) return 'text';
  // A formula with words in it ("MultiHead(Q, K, V) = Concat(head1, …)W where headi = …"): an
  // equals sign, and a quarter of its words single letters. Prose with a symbol or two has few.
  const words = text.match(/\p{L}+/gu) || [];
  const single = words.filter((word) => word.length === 1 && !/^[aAI]$/.test(word)).length;
  if (text.includes('=') && text.length < 400 && single >= 4 && single >= words.length / 4) return 'raw';
  // Prose has plain lower-case words, a formula or a row of labels does not ("softmax(QK^T)V",
  // "Multi-Head Attention"); scripts without case are told by their amount.
  // (addresses do not count: an e-mail line or a footnote of links is no prose, nor a figure)
  const prose = text.replace(/\S*(@|:\/\/|www\.)\S*/g, ' ');
  const lower = (prose.match(/(?<!\p{L})\p{Ll}{3,}(?!\p{L})/gu) || []).length;
  if ((/@[\w-]+\.\w+/.test(text) && text.length < 150) || (prose.length < text.length && lower < 3)) return 'plain';
  const cjk = (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length;
  const dense = letters / text.replace(/\s/g, '').length;
  if ((lower >= 3 && dense >= 0.6) || cjk >= 8) return 'text';
  // A whole line of capitalised words is a sentence too ("31st Conference on Neural Information
  // Processing Systems, Long Beach"); a figure's labels are a few words each.
  const long = (prose.match(/\p{L}{3,}/gu) || []).length;
  return long >= 6 && dense >= 0.7 && text.length >= 40 && !text.includes('=') ? 'text' : 'raw';
}

// Whether these paragraphs begin a list of references: with a label ("[1]", "[Vas17]"), or with names ("Vaswani, A.",
// "1. Vaswani, A.; Shazeer, N.", "Ashish Vaswani and Noam Shazeer") and a year before the next heading.
const NAMES = /^(\d+\.\s+)?\p{Lu}[\p{L}\p{M}\p{N}'’-]*\.?(\s(\p{Lu}[\p{L}\p{M}\p{N}'’-]*\.?|van|von|de|der))*([,;]|\sand\s|\s\(?(19|20)\d\d)/u;
function isList(rest) {
  const lines = rest.filter(({ text }) => !/^\d+$/.test(text)); // (less the draft's other line numbers, which cut the entries up)
  const end = lines.findIndex(({ text, heading }) => heading && !NAMES.test(text) && !/^(19|20)\d\d\b/.test(text));
  const text = lines.slice(0, end < 0 ? lines.length : end).map((one) => one.text).join(' ');
  return /^\[[^\]]+\]/.test(text) || (NAMES.test(text) && /[\s(](19|20)\d\d[a-z]?[).,;:]/.test(text));
}

// References are shown and not translated; an appendix after them is text again.
// (In small capitals a heading comes as "R EFERENCES", most of it no bigger than the body text.)
// rest: the paragraphs after it. In a list of contents the page's number comes on the same line, to the right and as
// big as the word, with or without a row of dots before it. (A draft's line numbers stand beside the heading itself
// too: they are small, or to its left, or the list begins right after them.)
export function isReferences({ text, size, lines: [line] }, rest) {
  if (!/^(\d+\.?)?(references|bibliography|workscited|参考文献)$/i.test(text.replace(/\s/g, ''))) return false;
  for (const [i, { text: beside, lines: [next] }] of rest.entries()) {
    const found = /^[\s.·…]*(\d+|[ivxlc]+)?$/i.exec(beside);
    if (!found || Math.abs(next.y - line.y) >= size * 0.2) break;
    if (found[1] && next.x0 > line.x1 && next.parts.at(-1).size > size * 0.8) return isList(rest.slice(i + 1));
  }
  return true;
}
export const isAppendix = ({ text, heading }) => (heading || (text.length < 90 && !/\p{Ll}/u.test(text))) && /^(([Ss]upplement|SUPPLEMENT|[Aa]ppendi|APPENDI)|[A-Z](\.\d+)*\.?\s+\p{Lu}\s?\p{L})/u.test(text.trim());
