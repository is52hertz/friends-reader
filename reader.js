// Friends Reader — PDF reader. Left: the file's pages, drawn by pdf.js. Right: each page's text as paragraphs
// (pdf-text.js), which content.js — loaded on this page like on any web page — translates block by
// block, with the same engines, cache and looks; between them stand the page's figures, tables and
// set-off formulas, cut out of the page's picture. The side being scrolled leads and the other
// glides after it; the paragraph under the pointer is outlined on its page.
//
// A file comes from the file picker, from a drop, or from a browser tab showing a PDF
// (?tab=<id>): that tab's content.js reads the file and sends it over, since this page has no
// permission to fetch other sites.

import * as pdfjs from './pdfjs/pdf.min.mjs';
import { paragraphs, kind, isReferences, isAppendix } from './pdf-text.js';

pdfjs.GlobalWorkerOptions.workerSrc = 'pdfjs/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const original = $('original');
const text = $('text');
const dz = window.duizhao; // content.js's switch, there on our own pages only
const KEEP_DRAWN = 8; // pages kept as canvases; the rest are redrawn when they come back
// The line both sides are kept level at, in px under the bar: a fifth of the way down (the
// user's choice, after the top edge, a third and a quarter were tried). What is on this line in the
// text is on this line on the pages, and the top of a clicked paragraph comes here on both sides.
const level = () => Math.round((innerHeight - document.querySelector('.bar').offsetHeight) / 5);

let doc = null;
let opened = 0; // bumped for every file: work on an older one stops
let pages = []; // [{ no, el, section, page, view, canvas, drawing, paras: [{ el, boxes, raw, label }], masks, columns, zoom, cut }], complete pages only
const pageOf = new WeakMap(); // a page's element, or its text's section → its entry
const paraOf = new WeakMap(); // a paragraph's element → { entry, boxes }

function fail(message) {
  opened++;
  original.hidden = text.hidden = true;
  $('drop').hidden = false;
  $('drop').firstElementChild.classList.add('bad');
  $('drop-title').textContent = message;
  $('drop-note').textContent = '可将 PDF 文件拖放到此处，或点击右上角「打开文件」。';
}

function waiting(message) {
  $('drop').firstElementChild.classList.remove('bad');
  $('drop-title').textContent = message;
  $('drop-note').textContent = '';
}

async function open(data, name) {
  const mine = ++opened;
  exported = null;
  showExport(false);
  $('export').hidden = true;
  $('pages').hidden = true;
  await doc?.loadingTask.destroy();
  doc = null;
  pages = [];
  dz.clear(); // (what was translated, and the terms for DeepSeek, were the last file's)
  original.replaceChildren();
  text.replaceChildren();
  $('name').textContent = name;
  document.title = `${name} · Friends Reader`;
  waiting('正在打开…');

  let loaded;
  try {
    loaded = await pdfjs.getDocument({
      data, cMapUrl: 'pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: 'pdfjs/standard_fonts/',
      wasmUrl: 'pdfjs/wasm/', iccUrl: 'pdfjs/iccs/', isEvalSupported: false,
    }).promise;
  } catch (e) {
    if (mine === opened) fail(e?.name === 'PasswordException' ? '此 PDF 受密码保护，无法打开' : '无法打开此文件，可能不是有效的 PDF');
    return;
  }
  if (mine !== opened) return loaded.loadingTask.destroy();
  doc = loaded;
  // The file's own title, when it has a real one, names it better than "1706.03762v7" does, and
  // it is what DeepSeek is told the page is about.
  const title = (await doc.getMetadata().catch(() => null))?.info?.Title?.trim();
  if (mine !== opened) return;
  if (title && title.length > 5 && !/^(microsoft word|untitled)|\.(docx?|tex|dvi|indd|pdf)$/i.test(title)) {
    $('name').textContent = title;
    document.title = `${title} · Friends Reader`;
  }
  $('drop').hidden = true;
  original.hidden = text.hidden = false;
  $('pages').hidden = false;
  $('pages').textContent = `${doc.numPages} 页`;
  scrollTo(0, 0);
  const busy = document.createElement('p');
  busy.className = 'busy notranslate';
  busy.textContent = '正在读取后续页面文字…';
  text.append(busy);
  await dz.ready;

  let quiet = false; // after the "References" heading: shown, not translated; an appendix is text again
  for (let no = 1; no <= doc.numPages; no++) {
    const page = await doc.getPage(no);
    const content = await page.getTextContent();
    if (mine !== opened) return;
    const view = page.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'page';
    el.style.aspectRatio = `${view.width} / ${view.height}`;
    const section = document.createElement('section');
    // For finding the page's figures. columns: the boxes of its real paragraphs. masks: those, and
    // every string of anything that reads as prose, and a stamp in the margin: text, no part of a
    // figure. zoom: px per PDF unit that makes the page's body text as big as the text here.
    const entry = { no, el, section, page, view, canvas: null, drawing: null, paras: [], masks: [], columns: [], zoom: 1.7, cut: false };
    pageOf.set(el, entry);
    pageOf.set(section, entry);
    original.append(el);
    drawn.observe(el);

    const chip = document.createElement('span');
    chip.className = 'chip notranslate';
    chip.textContent = `第 ${no} 页`;
    section.append(chip);
    let rawLine = null; // formula and table bits next to each other share one small line
    const sizes = new Map(); // characters of prose at each type size
    const all = paragraphs(content.items);
    for (const [i, para] of all.entries()) {
      const what = kind(para);
      if (quiet && isAppendix(para)) quiet = false;
      // A paragraph's box covers what its strings do not (a link's frame, an underline). A few
      // words that read as prose may be a table's cell, though, and their box the table: only
      // their strings are text. Bare numbers are left alone: a plot's axis is made of them.
      if (what === 'text') entry.masks.push(...para.bits);
      if (what === 'text' && para.text.length >= 80) entry.columns.push(...para.boxes);
      if (what === 'skip') continue;
      if (what === 'text') sizes.set(para.size, (sizes.get(para.size) || 0) + para.text.length);
      const plain = what !== 'text' || (quiet && !para.heading);
      const last = rawLine?.boxes.at(-1);
      if (what === 'raw' && last && Math.abs(last[1] + last[3] - para.boxes[0][1] - para.boxes[0][3]) < 160) {
        rawLine.el.append(`  ·  ${para.text}`);
        rawLine.boxes.push(...para.boxes);
        continue;
      }
      const made = document.createElement(para.heading && !plain ? 'h3' : 'p');
      made.textContent = para.text;
      if (plain) made.className = 'raw notranslate';
      const kept = { el: made, boxes: [...para.boxes], raw: what === 'raw', label: what === 'text' && !para.heading && para.text.length < 60, address: what === 'plain' && para.bits };
      rawLine = what === 'raw' ? kept : null;
      entry.paras.push(kept);
      paraOf.set(made, { entry, boxes: kept.boxes });
      section.append(made);
      if (isReferences(para, all.slice(i + 1))) quiet = true;
    }
    // A line of addresses is text when it stands alone (a footnote of links). Beside another one on
    // its row, or beside a figure's own text, it is part of a block: the authors on a first page,
    // set in a grid, some with an address and some without.
    const close = (one, other, across, down) => one.boxes.some((a) => other.boxes.some((b) => a[0] - across < b[2] && b[0] - across < a[2] && a[1] - down < b[3] && b[1] - down < a[3]));
    for (let again = true; again;) {
      again = false;
      for (const one of entry.paras) {
        if (!one.address || one.raw) continue;
        if (!entry.paras.some((other) => other !== one && ((other.raw && close(one, other, 40, 24)) || (other.address && close(one, other, 60, -2))))) continue;
        one.raw = again = true;
      }
    }
    for (const one of entry.paras) if (one.address && !one.raw) entry.masks.push(...one.address);
    // A long line of text set at an angle is a stamp in the margin ("arXiv:… 2 Aug 2023"), not a figure.
    for (const item of content.items) {
      const [a, b, c, d, x, y] = item.transform;
      if ((Math.abs(b) < 0.01 && Math.abs(c) < 0.01) || item.str.trim().length < 20) continue;
      const along = [a / Math.hypot(a, b) * item.width, b / Math.hypot(a, b) * item.width];
      const up = [c / Math.hypot(c, d) * item.height, d / Math.hypot(c, d) * item.height];
      const xs = [x, x + along[0], x + up[0], x + along[0] + up[0]];
      const ys = [y, y + along[1], y + up[1], y + along[1] + up[1]];
      entry.masks.push([Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2]);
    }
    const body = [...sizes].sort((one, other) => other[1] - one[1])[0]?.[0];
    if (body) entry.zoom = Math.min(2.2, Math.max(1.3, 17 / body));
    if (!entry.paras.length) {
      const none = document.createElement('p');
      none.className = 'raw notranslate';
      none.textContent = '此页无可提取的文字（可能是图片或扫描件）。';
      section.append(none);
    }
    busy.before(section);
    pages.push(entry); // only now: the scrolling reads a page's text and its element together
    coming.observe(section);
    // Translation starts once the first pages' text is there to make the glossary from, and waits
    // for it (DeepSeek): a second at the start is fine in a PDF, not on a web page.
    if (no === Math.min(doc.numPages, 12) && $('translate').checked) dz.start({ wait: true });
  }
  busy.remove();
  $('export').hidden = false; // (every page has been read: its length is known)
}

// --- Left: drawing the pages near the view ---

const drawn = new IntersectionObserver((entries) => {
  for (const entry of entries) if (entry.isIntersecting) draw(pageOf.get(entry.target));
}, { root: original, rootMargin: '100% 0px' });

// Resolves when the page has its canvas (at once when it has one already).
function draw(entry) {
  if (!entry || entry.canvas) return Promise.resolve();
  return (entry.drawing ||= (async () => {
    const viewport = entry.page.getViewport({ scale: (entry.el.clientWidth / entry.view.width) * Math.min(devicePixelRatio || 1, 2) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const done = await entry.page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise.then(() => true, () => false);
    entry.drawing = null;
    if (!done || !entry.el.isConnected) return;
    entry.canvas = canvas;
    entry.el.prepend(canvas);
    const held = pages.filter((other) => other.canvas);
    if (held.length <= KEEP_DRAWN) return;
    const here = pageAt(original.scrollTop)?.no || entry.no;
    held.sort((one, other) => Math.abs(other.no - here) - Math.abs(one.no - here));
    for (const far of held.slice(0, held.length - KEEP_DRAWN)) {
      if (far === entry) continue;
      far.canvas.remove();
      far.canvas = null;
    }
  })());
}

// The page at this height of the left scroller; the gap under a page counts as that page's.
const pageAt = (top) => pages.findLast((entry) => entry.el.offsetTop <= top) || pages[0];

// A box in PDF units → [left, top, right, bottom] on the page as it is shown, y down: in the
// page's own units, or in px on the page's element.
function inView(entry, box) {
  const [x0, y0] = entry.view.convertToViewportPoint(box[0], box[1]);
  const [x1, y1] = entry.view.convertToViewportPoint(box[2], box[3]);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}
const onPage = (entry, box) => inView(entry, box).map((value) => value * (entry.el.clientWidth / entry.view.width));

// --- Figures, tables and set-off formulas, cut out of the page's picture into the text ---
//
// They are no paragraphs, and their text alone reads as nothing (a table's cells in a row, a
// formula's letters without its fraction bars). They are found as what is left of the page's ink
// once the paragraphs are taken away: neighbouring ink makes a block, a block inside a column is
// widened to the column (which gathers a formula and its number, a table's columns without rules,
// figures side by side), and each block goes into the text where it stands on the page, in place of
// the small grey lines its text made. A picture of the original: nothing in it is translated.
//
// The picture is not a piece of the page's canvas stretched to fit: pdf.js draws that part of the
// page again, at exactly the pixels it takes on screen, so its text is as sharp as the text around
// it. Drawn when it comes near the view, let go when far, drawn again when the window's size changes.

const CELL = 6; // PDF units: ink closer than about this is one block; a gutter between columns is three times as wide

function blocksOf(entry) {
  const W = Math.ceil(entry.view.width);
  const H = Math.ceil(entry.view.height);
  const small = document.createElement('canvas');
  small.width = W;
  small.height = H;
  const pen = small.getContext('2d', { willReadFrequently: true });
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, W, H);
  pen.drawImage(entry.canvas, 0, 0, W, H);
  const pixels = pen.getImageData(0, 0, W, H).data;
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < ink.length; i++) ink[i] = pixels[i * 4] + pixels[i * 4 + 1] + pixels[i * 4 + 2] < 690 ? 1 : 0;
  const texts = entry.columns.map((box) => inView(entry, box));
  for (const [left, top, right, bottom] of [...texts, ...entry.masks.map((box) => inView(entry, box))]) {
    const from = Math.max(0, Math.floor(left - 1.5));
    const to = Math.min(W, Math.ceil(right + 1.5));
    for (let y = Math.max(0, Math.floor(top - 1.5)); y < Math.min(H, Math.ceil(bottom + 1.5)); y++) ink.fill(0, y * W + from, y * W + to);
  }

  // Ink in touching cells is one block; its box is the ink's own.
  const across = Math.ceil(W / CELL);
  const down = Math.ceil(H / CELL);
  const cells = new Uint8Array(across * down);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink[y * W + x]) cells[Math.floor(y / CELL) * across + Math.floor(x / CELL)] = 1;
  let blocks = [];
  for (let first = 0; first < cells.length; first++) {
    if (cells[first] !== 1) continue;
    const box = [W, H, 0, 0];
    let amount = 0;
    const todo = [first];
    cells[first] = 2;
    while (todo.length) {
      const at = todo.pop();
      const cx = at % across;
      const cy = (at - cx) / across;
      for (let y = cy * CELL; y < Math.min(H, (cy + 1) * CELL); y++) {
        for (let x = cx * CELL; x < Math.min(W, (cx + 1) * CELL); x++) {
          if (!ink[y * W + x]) continue;
          amount++;
          box[0] = Math.min(box[0], x);
          box[1] = Math.min(box[1], y);
          box[2] = Math.max(box[2], x + 1);
          box[3] = Math.max(box[3], y + 1);
        }
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx;
          const ny = cy + dy;
          const next = ny * across + nx;
          if (nx < 0 || ny < 0 || nx >= across || ny >= down || cells[next] !== 1) continue;
          cells[next] = 2;
          todo.push(next);
        }
      }
    }
    if (amount >= 6) blocks.push({ box, ink: [...box], amount });
  }

  // The column a block sits in: the nearest real paragraph, above or below, that spans it.
  const columnOf = (box) => {
    let column = null;
    let nearest = 80;
    for (const [left, top, right, bottom] of texts) {
      if (right - left < 60 || left - 3 > box[0] || right + 3 < box[2]) continue;
      const gap = bottom <= box[1] ? box[1] - bottom : top >= box[3] ? top - box[3] : 0;
      if (gap < nearest) [nearest, column] = [gap, [left, right]];
    }
    return column;
  };
  const join = (across, down, apart = () => false) => {
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const [a, b] = [blocks[i], blocks[j]];
        if (a.box[0] - across >= b.box[2] || b.box[0] - across >= a.box[2] || a.box[1] - down >= b.box[3] || b.box[1] - down >= a.box[3] || apart(a, b)) continue;
        const both = (one, other) => [Math.min(one[0], other[0]), Math.min(one[1], other[1]), Math.max(one[2], other[2]), Math.max(one[3], other[3])];
        blocks[i] = { box: both(a.box, b.box), ink: both(a.ink, b.ink), amount: a.amount + b.amount };
        blocks[i].column = columnOf(blocks[i].box);
        blocks.splice(j, 1);
        j = i; // the grown box may reach blocks it did not before
      }
    }
  };
  join(8, 8); // the parts of one thing
  for (const block of blocks) block.column = columnOf(block.box);
  // What is set as a row or a grid: a table's columns without rules, the authors of a first page.
  // Never across two columns of text: a formula in one and a figure in the other are two things.
  join(30, 20, (a, b) => a.column && b.column && Math.abs(a.column[0] - b.column[0]) > 5);
  // Inside a column of text: as wide as the column, which is how the page sets it (and what puts
  // a formula's number, far to its right, in the picture).
  for (const block of blocks) if (block.column) [block.box[0], block.box[2]] = [Math.min(block.box[0], block.column[0]), Math.max(block.box[2], block.column[1])];
  join(2, 2);

  const area = (box) => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
  blocks = blocks.filter(({ box, ink: own, amount }) => {
    if (own[2] - own[0] < 12 || own[3] - own[1] < 5 || amount < 40) return false; // a hairline, a speck
    if (own[3] - own[1] < 14 && amount > area(own) * 0.6) return false; // a solid bar: the rule over a title
    if (area(box) > W * H * 0.8) return false; // the whole page: a scan, a slide
    // Mostly text inside: a frame around a paragraph, not a figure.
    const text = texts.reduce((sum, [left, top, right, bottom]) => sum + area([Math.max(left, box[0]), Math.max(top, box[1]), Math.min(right, box[2]), Math.min(bottom, box[3])]), 0);
    return text < area(box) * 0.5;
  });
  // A little air around each, and top to bottom.
  return blocks.map(({ box }) => [Math.max(0, box[0] - 4), Math.max(0, box[1] - 4), Math.min(W, box[2] + 4), Math.min(H, box[3] + 4)]).sort((one, other) => one[1] - other[1]);
}

const cutOf = new WeakMap(); // a cut-out's element → { entry, box } (the box in the page's own units, y down)
let cutting = Promise.resolve(); // one page, one picture at a time

async function illustrate(entry) {
  if (entry.cut) return;
  entry.cut = true;
  const mine = opened;
  await draw(entry);
  if (mine !== opened) return;
  if (!entry.canvas) {
    entry.cut = false;
    return;
  }
  for (const [left, top, right, bottom] of blocksOf(entry)) {
    const holds = (box) => {
      const [x0, y0, x1, y1] = inView(entry, box);
      return (x0 + x1) / 2 >= left && (x0 + x1) / 2 <= right && (y0 + y1) / 2 >= top && (y0 + y1) / 2 <= bottom;
    };
    // The small grey lines its text made, and short labels that passed for prose: it stands for them.
    const gone = entry.paras.filter((para) => (para.raw ? para.boxes.filter(holds).length * 2 >= para.boxes.length : para.label && para.boxes.every(holds)));

    const figure = document.createElement('figure');
    figure.className = 'cut notranslate';
    const picture = document.createElement('canvas');
    picture.width = picture.height = 0;
    picture.style.width = `${Math.round((right - left) * entry.zoom)}px`; // until it is drawn; never wider than the text
    picture.style.aspectRatio = `${right - left} / ${bottom - top}`;
    figure.append(picture);
    cutOf.set(figure, { entry, box: [left, top, right, bottom] });
    const corner = entry.view.convertToPdfPoint(left, top);
    const other = entry.view.convertToPdfPoint(right, bottom);
    const kept = { el: figure, boxes: [[Math.min(corner[0], other[0]), Math.min(corner[1], other[1]), Math.max(corner[0], other[0]), Math.max(corner[1], other[1])]] };

    // Where it goes: where its own text stood, else before the first paragraph under it in its
    // column (its caption, mostly), else after the last one above it.
    let at = entry.paras.findIndex((para) => gone.includes(para));
    if (at < 0) {
      at = entry.paras.findIndex((para) => {
        const [x0, y0, x1] = inView(entry, para.boxes[0]);
        return y0 >= bottom - 6 && x0 < right && x1 > left;
      });
    }
    if (at < 0) {
      at = 1 + entry.paras.findLastIndex((para) => {
        const [x0, , x1, y1] = inView(entry, para.boxes.at(-1));
        return y1 <= top + 6 && x0 < right && x1 > left;
      });
      if (!at) at = entry.paras.length;
    }
    if (entry.paras[at]) entry.paras[at].el.before(figure);
    else entry.section.append(figure);
    entry.paras.splice(at, 0, kept);
    paraOf.set(figure, { entry, boxes: kept.boxes });
    for (const para of gone) {
      para.el.remove();
      entry.paras.splice(entry.paras.indexOf(para), 1);
    }

    sharp.observe(figure);
  }
}

// Draws a cut-out at the size it has on screen: as many canvas pixels as device pixels, no scaling.
async function paint(figure) {
  const { entry, box: [left, top, right, bottom] } = cutOf.get(figure);
  const picture = figure.firstChild;
  if (!figure.isConnected) return;
  const density = devicePixelRatio || 1;
  const wide = Math.round(Math.min((right - left) * entry.zoom, entry.section.clientWidth) * density);
  if (picture.width === wide) return;
  const scale = wide / (right - left);
  picture.width = wide;
  picture.height = Math.round((bottom - top) * scale);
  picture.style.width = `${wide / density}px`;
  const viewport = entry.page.getViewport({ scale, offsetX: -left * scale, offsetY: -top * scale });
  await entry.page.render({ canvas: picture, canvasContext: picture.getContext('2d'), viewport }).promise.catch(() => { picture.width = 0; });
}

// Near the view a cut-out is drawn (again, when its size on screen has changed); far from it its
// pixels are let go.
const sharp = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) cutting = cutting.then(() => paint(target)).catch(() => {});
    else target.firstChild.width = target.firstChild.height = 0;
  }
}, { rootMargin: '150% 0px' });

// A page's figures are cut a couple of screens before its text comes into view.
const coming = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const page = pageOf.get(entry.target);
    cutting = cutting.then(() => illustrate(page)).catch(() => {});
  }
}, { rootMargin: '200% 0px' });

let resized = 0;
addEventListener('resize', () => {
  clearTimeout(resized);
  resized = setTimeout(() => {
    for (const entry of pages) {
      entry.canvas?.remove();
      entry.canvas = null;
      drawn.unobserve(entry.el);
      drawn.observe(entry.el);
    }
    for (const figure of text.querySelectorAll('figure.cut')) {
      sharp.unobserve(figure);
      sharp.observe(figure);
    }
  }, 250);
});

// --- The paragraph under the pointer, outlined on its page; a click on the page finds its paragraph ---

let hovered = null;
function outline(el) {
  for (const old of original.querySelectorAll('.mark')) old.remove();
  const info = el && paraOf.get(el);
  if (!info) return;
  for (const box of info.boxes) {
    const [left, top, right, bottom] = onPage(info.entry, box);
    const mark = document.createElement('div');
    mark.className = 'mark';
    Object.assign(mark.style, { left: `${left - 3}px`, top: `${top - 2}px`, width: `${right - left + 6}px`, height: `${bottom - top + 4}px` });
    info.entry.el.append(mark);
  }
}

text.addEventListener('mouseover', (event) => {
  const el = event.target.closest?.('p, h3, figure') || null;
  if (el === hovered) return;
  hovered = el;
  outline(el);
});
text.addEventListener('mouseleave', () => outline(hovered = null));

original.addEventListener('click', (event) => {
  const el = event.target.closest('.page');
  const entry = el && pageOf.get(el);
  if (!entry) return;
  const rect = el.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const para = entry.paras.find((one) => one.boxes.some((box) => {
    const [left, top, right, bottom] = onPage(entry, box);
    return x >= left - 4 && x <= right + 4 && y >= top - 4 && y <= bottom + 4;
  }));
  if (!para) return;
  // The text goes to the paragraph and, leading now, brings the page along to the same line.
  lead('text');
  scrollTo({ top: para.el.offsetTop - barHeight() - level(), behavior: 'smooth' });
  para.el.classList.add('flash');
  setTimeout(() => para.el.classList.remove('flash'), 1200);
});

// --- Scrolling together ---
//
// Each side scrolls on its own; whichever one the user is scrolling leads, and the other glides
// after it. What ties them is a page's chain of anchors, in reading order: the top of its text ↔
// the top of the page, then each paragraph's top and bottom ↔ its box's, then the bottoms, then
// the next page's tops. A position between two anchors on one side is the same share of the way
// between them on the other, so the follower moves wherever the leader does: through the gaps
// between paragraphs too, and through a figure while the text hardly moves.
//
// The two sides cannot run level: a paragraph with its translation is several times as tall as its
// box, and in two columns the text goes on to the top of the next column while the page would
// have to go back up. So the follower is not put in place but eased towards it, which turns the
// changes of speed and the way back up into a glide.

const barHeight = () => document.querySelector('.bar').offsetHeight;
const EASE = 130; // ms: the follower covers about two thirds of what is left in this time

// [[y in the text (document), y on the pages (the left scroller's content)], …] for one page.
function anchors(entry) {
  const top = entry.el.offsetTop;
  const list = [[entry.section.offsetTop, top]];
  for (const para of entry.paras) {
    const first = onPage(entry, para.boxes[0]);
    const last = onPage(entry, para.boxes.at(-1));
    list.push([para.el.offsetTop, top + first[1]], [para.el.offsetTop + para.el.offsetHeight, top + last[3]]);
  }
  list.push([entry.section.offsetTop + entry.section.offsetHeight, top + entry.el.offsetHeight]);
  const next = pages[entry.no]; // the page after: the gap between the two is the chain's last stretch
  if (next) list.push([next.section.offsetTop, next.el.offsetTop]);
  return list;
}

// Text → pages: the text's y only grows along the chain, so one stretch holds it.
function toPages(list, y) {
  if (y <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    const [r0, l0] = list[i - 1];
    const [r1, l1] = list[i];
    if (y <= r1) return r1 === r0 ? l1 : l0 + ((y - r0) / (r1 - r0)) * (l1 - l0);
  }
  return list.at(-1)[1];
}

// Pages → text: in two columns one height on the page is reached by several stretches (a
// paragraph in each column). The one whose text is nearest to where the text already is wins, so
// taking over the scrolling on this side never throws the text somewhere else.
function toText(list, y, near) {
  let best = null;
  for (let i = 1; i < list.length; i++) {
    const [r0, l0] = list[i - 1];
    const [r1, l1] = list[i];
    if (y < Math.min(l0, l1) || y > Math.max(l0, l1)) continue;
    const r = l1 === l0 ? Math.min(Math.max(near, r0), r1) : r0 + ((y - l0) / (l1 - l0)) * (r1 - r0);
    if (best == null || Math.abs(r - near) < Math.abs(best - near)) best = r;
  }
  return best;
}

// The page whose text holds this document y (the last one that starts above it).
function pageOfText(y) {
  let low = 0;
  let high = pages.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (pages[mid].section.offsetTop <= y) low = mid;
    else high = mid - 1;
  }
  return pages[low];
}

let leader = 'text'; // the side the user scrolled or pressed last
const goal = { original: null, text: null }; // where a following side is heading
const spot = { original: 0, text: 0 }; // where it is, kept as a fraction: the browser rounds what it reports
let frame = 0;
let stamp = 0;

const wrote = { original: 0, text: 0 }; // when we last moved a side ourselves
const read = (side) => (side === 'original' ? original.scrollTop : scrollY);
function write(side, top) {
  wrote[side] = performance.now();
  if (side === 'original') original.scrollTop = top;
  else scrollTo(0, top);
}
const limit = (side) => (side === 'original' ? original.scrollHeight - original.clientHeight : document.documentElement.scrollHeight - innerHeight);

function follow(side, top) {
  const was = goal[side];
  goal[side] = Math.min(Math.max(0, top), limit(side));
  if (was == null) spot[side] = read(side);
  // A long way off (the other side leapt: a scrollbar, the End key, the next page's text): no
  // flying through thousands of pixels, it starts a screen away and eases in from there.
  const away = goal[side] - spot[side];
  if (Math.abs(away) > innerHeight * 2.5) spot[side] = goal[side] - Math.sign(away) * innerHeight;
  if (!frame) {
    stamp = performance.now();
    frame = requestAnimationFrame(glide);
  }
}

function glide(now) {
  const share = 1 - Math.exp(-Math.min(64, now - stamp) / EASE);
  stamp = now;
  frame = 0;
  for (const side of ['original', 'text']) {
    if (goal[side] == null) continue;
    spot[side] += (goal[side] - spot[side]) * share;
    if (Math.abs(goal[side] - spot[side]) < 0.5) {
      spot[side] = goal[side];
      goal[side] = null;
    } else {
      frame ||= requestAnimationFrame(glide);
    }
    write(side, spot[side]);
  }
}

// A side that moves without our moving it is being scrolled by the user, whatever was used (the
// window's scrollbar sends no press): it leads from here on.
function leads(side) {
  if (leader === side) return true;
  if (goal[side] != null || performance.now() - wrote[side] < 200) return false;
  lead(side);
  return true;
}

function textLeads() {
  if (!leads('text') || !pages.length) return;
  const line = scrollY + barHeight() + level();
  follow('original', toPages(anchors(pageOfText(line)), line) - level());
}

function originalLeads() {
  if (!leads('original') || !pages.length) return;
  const line = original.scrollTop + level();
  const entry = pageAt(line);
  const at = toText(anchors(entry), line, scrollY + barHeight() + level());
  if (at != null) follow('text', at - barHeight() - level());
}

// Who leads: the side that gets the wheel (a trackpad's glide after the fingers lift goes on
// arriving there) or the press (a scrollbar, and the keys that scroll afterwards).
function lead(side) {
  if (leader === side) return;
  leader = side;
  goal[side] = null; // the user has taken this side over mid-glide
}
const sideOf = (event) => (original.contains(event.target) ? 'original' : 'text');
addEventListener('wheel', (event) => lead(sideOf(event)), { passive: true });
addEventListener('pointerdown', (event) => lead(sideOf(event)));
addEventListener('scroll', textLeads, { passive: true });
original.addEventListener('scroll', originalLeads, { passive: true });

// --- The bar ---

$('translate').addEventListener('change', () => ($('translate').checked ? dz.start({ wait: true }) : dz.stop()));

for (const input of document.querySelectorAll('input[name="engine"]')) {
  input.addEventListener('change', async () => {
    await chrome.storage.local.set({ engine: input.value });
    dz.set({ engine: input.value });
    // What is on the page came from the other engine: take it away and ask this one.
    dz.stop();
    if ($('translate').checked) dz.start({ wait: true });
  });
}
chrome.storage.local.get({ engine: 'google' }).then(({ engine }) => {
  for (const input of document.querySelectorAll('input[name="engine"]')) input.checked = input.value === engine;
});

const openFile = async (file) => {
  if (file) open(await file.arrayBuffer(), file.name.replace(/\.pdf$/i, ''));
};
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => {
  openFile($('file').files[0]);
  $('file').value = ''; // (or the same file picked again, after another was dropped, would be no change)
});
addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('is-over');
});
addEventListener('dragleave', () => document.body.classList.remove('is-over'));
addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('is-over');
  openFile([...event.dataTransfer.files].find((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)));
});

// --- Exporting: pdf-export.js makes the file; what it needs translated is asked of the engine here ---

let exported = null; // { engine, made }: the open file's translation, which serves both versions
let builtin = true; // this copy carries a Google key
chrome.runtime.sendMessage({ type: 'about' }).then((about) => { builtin = about.builtin; }, () => {});
let exporting = 0; // bumped at every start and stop: a job that is no longer the latest gives up

function showExport(on) {
  if (!on) exporting++;
  $('export-panel').hidden = !on;
  $('export').setAttribute('aria-expanded', String(on));
  if (!on) return;
  $('export-pick').hidden = false;
  $('export-busy').hidden = true;
  const deepseek = engineNow() === 'deepseek';
  noteExport(`将翻译全文（${doc?.numPages || 0} 页）${deepseek ? '，使用 DeepSeek，按用量计费' : `，使用 Google${builtin ? '，免费' : '，按 Google 的额度计费'}；表格保留原文，使用 DeepSeek 时才会翻译`}。已翻译的内容不会重复请求。`);
}
function noteExport(text, kind = '') {
  $('export-note').textContent = text;
  $('export-note').className = `note ${kind}`;
}
const engineNow = () => document.querySelector('input[name="engine"]:checked')?.value || 'google';

// How much goes into one request, as in content.js in whole-page mode.
const SHARE = { google: { items: 40, chars: 9000, parallel: 3 }, deepseek: { items: 30, chars: 1300, parallel: 6 } }; // (30: a table's cells are a few words each)

// items in, got(i, text or null) for each. once: asked a second time, past the answer that is kept.
async function translateAll(items, once, got, engine, glossary, stopped) {
  const { items: most, chars, parallel } = SHARE[engine];
  const batches = [];
  for (let i = 0; i < items.length;) {
    const batch = [];
    let size = 0;
    while (i < items.length && batch.length < most && (!batch.length || size + items[i].length <= chars)) {
      size += items[i].length;
      batch.push(i++);
    }
    batches.push(batch);
  }
  let failure = null;
  const ask = (batch) => new Promise((resolve) => {
    const port = chrome.runtime.connect({ name: 'translate' });
    const missing = new Set(batch);
    const end = (reply) => {
      clearInterval(watch);
      port.disconnect();
      if (reply?.error && missing.size) failure ||= Object.assign(new Error(reply.error), { nokey: reply.nokey });
      if (!failure && !stopped()) for (const i of missing) got(i, null);
      resolve();
    };
    const watch = setInterval(() => stopped() && end(), 200);
    port.onMessage.addListener((message) => {
      if (message.done) return end(message);
      const i = batch[message.i];
      if (missing.delete(i) && !stopped()) got(i, message.text);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      end({ error: '扩展已更新，请刷新页面后重试' });
    });
    const plain = (html) => html.replace(/<[^>]*>/g, '');
    const before = engine === 'deepseek' ? items.slice(Math.max(0, batch[0] - 3), batch[0]).map(plain) : [];
    port.postMessage({ engine, items: batch.map((i) => items[i]), title: document.title, before, glossary, salt: once ? 'again' : '' });
  });
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (batches.length && !failure && !stopped()) await ask(batches.shift());
  }));
  if (failure) throw failure;
}

async function exportPdf(both) {
  const mine = ++exporting;
  const file = opened;
  const stopped = () => mine !== exporting || file !== opened;
  const engine = engineNow();
  const name = $('name').textContent;
  $('export-pick').hidden = true;
  $('export-busy').hidden = false;
  $('export-bar').style.width = '0';
  noteExport('正在读取全文…');
  try {
    const { translated } = await import('./pdf-export.js');
    if (exported?.engine !== engine) {
      let glossary = dz.glossary();
      const made = await translated(doc, {
        stopped,
        // (a cell is a word or two: DeepSeek sees the ones beside it, Google made Ensemble 合奏 and BERT 伯特)
        tables: engine === 'deepseek',
        progress: (done, total) => {
          if (stopped()) return;
          $('export-bar').style.width = `${(done / total) * 100}%`;
          noteExport(done < total ? `正在翻译 ${done} / ${total} 段` : '正在生成 PDF…');
        },
        translate: async (items, once, got) => {
          if (engine === 'deepseek' && !glossary) {
            const text = items.map((html) => html.replace(/<[^>]*>/g, '')).filter((plain) => plain.length >= 200).join('\n\n');
            if (text.length >= 6000) glossary = (await chrome.runtime.sendMessage({ type: 'glossary', text, title: document.title }).catch(() => null))?.glossary || '';
          }
          await translateAll(items, once, got, engine, glossary, stopped);
        },
      });
      if (stopped() || !made) return;
      exported = { engine, made };
    }
    noteExport('正在生成 PDF…');
    const bytes = await exported.made.file(both, stopped);
    if (stopped() || !bytes) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    link.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || 'PDF'} - ${both ? '左原文右译文' : '仅译文'}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    noteExport(exported.made.kept ? `已导出。有 ${exported.made.kept} 段翻译不完整，保留了原文` : '已导出', 'good');
  } catch (e) {
    if (stopped()) return;
    noteExport(e?.nokey ? `${e.message}，可在设置页填写，或改用另一引擎` : e?.message || '导出失败', 'bad');
  }
  $('export-pick').hidden = false;
  $('export-busy').hidden = true;
}

$('export').addEventListener('click', () => showExport($('export-panel').hidden));
$('export-stop').addEventListener('click', () => {
  exporting++;
  showExport(true);
});
for (const button of document.querySelectorAll('#export-pick button')) button.addEventListener('click', () => exportPdf(!!button.dataset.both));
addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('export-panel').hidden && $('export-busy').hidden) showExport(false); });

// --- A PDF shown in a browser tab: that tab's content.js sends the file in base64 pieces ---

const query = new URLSearchParams(location.search);
if (query.has('tab')) {
  const name = query.get('name') || 'PDF';
  $('name').textContent = name;
  waiting('正在从标签页读取 PDF…');
  const parts = [];
  let got = 0;
  let total = Infinity;
  const port = chrome.tabs.connect(+query.get('tab'), { name: 'pdf' });
  port.onMessage.addListener((message) => {
    if (message.error) {
      total = -1;
      return fail(message.error);
    }
    parts[message.i] = Uint8Array.from(atob(message.data), (char) => char.charCodeAt(0));
    total = message.total;
    if (++got === total) new Blob(parts).arrayBuffer().then((data) => open(data, name));
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (got < total) fail('无法连接原 PDF 标签页，请切回该标签页并重新点击扩展图标');
  });
}
