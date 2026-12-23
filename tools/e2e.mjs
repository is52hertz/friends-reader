// End-to-end check of the unpacked extension in a throwaway Chromium profile (never the user's
// browser). Needs Playwright, which is not part of this repository:
//
//   npm install playwright && npx playwright install chromium        (in any scratch directory)
//   PLAYWRIGHT=<that directory>/node_modules/playwright/index.mjs node tools/e2e.mjs
//       → loads test/page.html, checks what is and is not translated, off / on again, cache, looks, settings;
//         then test/app.html in whole-page mode (整页中文): labels, names, sentences in place, the site's
//         own changes, off, the remembered site, the original under the pointer
//         PART=guide, page, hover, places or app runs one of its five parts; the five can run at once
//         (guide: the page a first install opens, welcome.html)
//   PLAYWRIGHT=… node tools/e2e.mjs <url> <shots-dir> [scrolls] [look]
//       → a real page: screenshots before, on and after each scroll, and counts
//   PLAYWRIGHT=… node tools/e2e.mjs <file.pdf> <shots-dir>
//       → the PDF reader with that file: loading, translation, outline, linked scrolling, export
//
// FAKE=1 puts tools/fake-engines.mjs in the engines' place: no network, no key, the same answers every
// time. That is what a pull request is checked with.
// Without it they use Google: a copy that carries no key of its own (builtin.js) takes one from
// GOOGLE_KEY in the environment. With ENGINE=deepseek they use DeepSeek (paid, a cent or less a
// run), its key from DEEPSEEK_KEY. Keys go into the throwaway profile, which is deleted when the
// run ends.
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fakeEngines, KEY } from './fake-engines.mjs';
import { noGuide } from './no-guide.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [url, shotsArg, scrolls = '2', look = ''] = process.argv.slice(2);
const shots = shotsArg || process.env.SHOTS; // where screenshots go; optional for the test page
const profile = mkdtempSync(path.join(tmpdir(), 'dz-e2e-'));
const fake = process.env.FAKE ? await fakeEngines() : null;
const builtin = !/BUILTIN = \{\}/.test(readFileSync(path.join(EXT, 'builtin.js'), 'utf8')); // this copy needs no Google key
const googleKey = builtin ? '' : fake ? KEY : process.env.GOOGLE_KEY;
if (!builtin && !googleKey && process.env.ENGINE !== 'deepseek') throw new Error('this copy carries no Google key: run with FAKE=1, or with GOOGLE_KEY in the environment');
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, ...(fake?.args || [])],
});
// The button and the card are in a closed shadow root (so that Dark Reader and the like cannot
// recolour them): the page's own scripts and Playwright's selectors do not see inside, the
// debugger does. `shown` gives where a part is and what it says, or null while it is hidden.
const looker = async (page) => {
  const cdp = await context.newCDPSession(page);
  const shown = async (selector) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (node) => node.localName === 'dz-ui' ? node : (node.children || []).reduce((found, child) => found || find(child), null);
    const shadow = find(root)?.shadowRoots?.[0];
    if (!shadow) return null;
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: shadow.backendNodeId });
    const { result } = await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId, returnByValue: true, arguments: [{ value: selector }],
      functionDeclaration: `function (selector) {
        const el = this.querySelector(selector);
        if (!el || !el.getClientRects().length) return null;
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height, text: el.textContent, mode: this.mode };
      }`,
    });
    return result.value;
  };
  return shown;
};
// The guide: opened by the install itself, in front; its three steps done as a reader would.
async function guide(sw) {
  const check = (name, ok, detail = '') => {
    if (!ok) failed++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} 使用指引: ${name}${ok || !detail ? '' : ` — ${JSON.stringify(detail)}`}`);
  };
  let page;
  for (let i = 0; i < 50 && !(page = context.pages().find((one) => one.url().endsWith('/welcome.html'))); i++) await new Promise((next) => setTimeout(next, 100));
  check('a first install opens it', !!page);
  if (!page) return;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 160)));
  await page.setViewportSize({ width: 1280, height: 900 });
  if (!builtin) {
    await page.waitForSelector('#own-key', { state: 'visible', timeout: 5000 }).catch(() => {});
    check('without a key it asks for one, DeepSeek\'s to begin with, and says so over the steps', await page.isVisible('#key') && await page.isChecked('input[value="deepseek"]') && await page.isVisible('#offline') && /API Key/.test(await page.textContent('#offline')));
    if (fake) {
      await page.fill('#key', KEY);
      await page.click('#save-key');
      check('with a key that DeepSeek takes it is ready', await page.waitForFunction(() => document.getElementById('key-note').classList.contains('good') && document.getElementById('offline').hidden, undefined, { timeout: 12000 }).then(() => true, () => false), await page.textContent('#key-note'));
    }
    await page.click('label:has(input[value="google"])');
    await page.fill('#key', googleKey);
    await page.click('#save-key');
    await page.waitForFunction(() => document.getElementById('key-note').classList.contains('good'), undefined, { timeout: 12000 }).catch(() => {});
    await sw.evaluate(() => chrome.storage.local.remove('deepseekKey'));
  }
  await page.waitForFunction(() => document.getElementById('google-note').classList.contains('good') && document.getElementById('offline').hidden, undefined, { timeout: 12000 }).catch(() => {});
  check('says that Google can be reached, and the keys as they are bound', await page.evaluate(() => document.getElementById('google-note').textContent === 'Google 翻译连接正常' && document.getElementById('offline').hidden
    && !/未设置/.test(document.getElementById('toggle-key').textContent + document.getElementById('full-key').textContent)), await page.evaluate(() => ['google-note', 'toggle-key', 'full-key'].map((id) => document.getElementById(id).textContent)));
  if (shots) await page.screenshot({ path: `${shots}/guide-1.png`, fullPage: true });
  const shown = await looker(page);
  const steps = () => page.evaluate(() => [...document.querySelectorAll('.steps li.done')].map((el) => el.id.slice(5)).join());
  const outs = (n) => page.waitForFunction((want) => document.querySelectorAll('dz-tr.dz-block').length === want && !document.querySelector('dz-tr.dz-wait'), n, { timeout: 15000 }).then(() => true, () => false);
  const tell = (type) => sw.evaluate(async (what) => {
    const [tab] = await chrome.tabs.query({ active: true });
    return chrome.tabs.sendMessage(tab.id, { type: what });
  }, type);
  check('no step is ticked to begin with', await steps() === '', await steps());
  await page.hover('#sample p >> nth=0');
  await page.keyboard.press('Alt');
  check('the hover key translates one paragraph and ticks its step only', await outs(1) && await steps() === 'hover', await steps());
  await page.keyboard.press('Alt');
  check('and takes it away', await outs(0));
  await tell('toggle');
  check('the shortcut translates the sample alone (a heading, three paragraphs) and ticks its step', await outs(4) && await page.locator('#sample dz-tr').count() === 4 && await steps() === 'hover,toggle', [await page.locator('dz-tr').count(), await steps()]);
  if (shots) {
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${shots}/guide-2.png` });
  }
  await tell('toggle');
  await page.dblclick('#sample em', { position: { x: 20, y: 8 } });
  await page.waitForTimeout(200);
  const pick = await shown('.pick');
  if (pick) await page.mouse.click(pick.x + pick.width / 2, pick.y + pick.height / 2);
  for (let i = 0; i < 40 && await steps() !== 'hover,toggle,select'; i++) await page.waitForTimeout(200);
  check('a word translated by its button ticks the last, and it says all are done', await steps() === 'hover,toggle,select' && await page.isVisible('#all-done'), await steps());
  if (shots) await page.screenshot({ path: `${shots}/guide-3.png` });
  await page.mouse.click(5, 5);
  await tell('full').catch(() => {});
  await page.waitForTimeout(400);
  check('整页中文 does nothing here and remembers nothing', await sw.evaluate(async () => !(await chrome.storage.local.get({ fullSites: [] })).fullSites.length) && await page.locator('#sample h3').textContent() === 'Why the sky is blue');

  await page.click('label:has(input[value="deepseek"])');
  check('DeepSeek opens the key field, and is not made the engine without a key', await page.isVisible('#key') && await sw.evaluate(async () => (await chrome.storage.local.get({ engine: 'google' })).engine) === 'google');
  await page.fill('#key', 'sk-not-a-key');
  await page.click('#save-key');
  await page.waitForFunction(() => document.getElementById('key-note').classList.contains('bad'), undefined, { timeout: 15000 }).catch(() => {});
  const refused = await sw.evaluate(async () => { const { engine, deepseekKey } = await chrome.storage.local.get({ engine: 'google', deepseekKey: '' }); return engine === 'google' && deepseekKey === ''; });
  // One that is kept can be deleted on the settings page, which asks once more first; also while it is being
  // tested there and another one is being checked here, whose answers then change nothing.
  await sw.evaluate(() => chrome.storage.local.set({ deepseekKey: 'kept' }));
  const options = await context.newPage();
  await options.goto(page.url().replace('welcome.html', 'options.html'));
  const kept = [];
  await page.fill('#key', 'sk-not-a-key-either');
  await options.click('#test-key');
  await page.click('#save-key');
  for (let i = 0; i < 2; i++) {
    await options.waitForTimeout(100);
    await options.click('#delete-key', { timeout: 3000 }).catch(() => {});
    await options.waitForTimeout(100);
    kept.push(await sw.evaluate(async () => 'deepseekKey' in await chrome.storage.local.get('deepseekKey')));
  }
  await page.waitForFunction(() => document.getElementById('key-note').classList.contains('bad'), undefined, { timeout: 15000 }).catch(() => {});
  await options.waitForTimeout(1000);
  const gone = [await options.textContent('#key-note'), !(await sw.evaluate(async () => (await chrome.storage.local.get({ deepseekKey: '' })).deepseekKey))];
  if (shots) await options.screenshot({ path: `${shots}/options.png`, fullPage: true });
  await options.close();
  await sw.evaluate(() => chrome.storage.local.remove('deepseekKey'));
  check('a key DeepSeek refuses is not kept, and one that is can be deleted on the settings page, with a second click', refused && kept.join() === 'true,false' && gone.join() === '已删除,true', [await page.locator('#key-note').textContent(), kept, gone]);

  // Without Google: said at once, over the steps.
  await sw.evaluate(() => { self.realFetch = self.fetch; self.fetch = () => Promise.reject(new TypeError('Failed to fetch')); });
  await page.reload();
  const warnedOf = await page.waitForSelector('#offline', { state: 'visible', timeout: 12000 }).then(() => true, () => false);
  check('where Google cannot be reached it says so and offers another try', warnedOf && await page.isVisible('#google-again'));
  if (shots) await page.screenshot({ path: `${shots}/guide-4.png` });
  await sw.evaluate(() => { self.fetch = self.realFetch; });
  await page.click('#google-again');
  check('and the warning goes when it can', await page.waitForSelector('#offline', { state: 'hidden', timeout: 12000 }).then(() => true, () => false));
  check('no script errors', errors.length === 0, errors);
  await context.newPage();
  await page.close();
}

let server;
let failed = 0;
const part = (name) => !process.env.PART || process.env.PART === name;

try {
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
  if (!url && part('guide')) await guide(sw);
  else await noGuide(context);
  const page = context.pages()[0] || await context.newPage();
  const toggle = () => sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true });
    return chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
  });
  const settle = async () => {
    await page.waitForTimeout(1000);
    await page.waitForFunction(() => !document.querySelector('dz-tr.dz-wait'), undefined, { timeout: 60000 });
    await page.waitForTimeout(300);
  };
  if (googleKey) await sw.evaluate((key) => chrome.storage.local.set({ googleKey: key, engine: 'google' }), googleKey);
  if (process.env.ENGINE === 'deepseek') {
    const deepseekKey = fake ? KEY : process.env.DEEPSEEK_KEY;
    if (!deepseekKey) throw new Error('ENGINE=deepseek needs DEEPSEEK_KEY in the environment');
    await sw.evaluate((key) => chrome.storage.local.set({ deepseekKey: key, engine: 'deepseek' }), deepseekKey);
  }
  if (look) await sw.evaluate((style) => chrome.storage.local.set({ style }), look);

  if (/\.pdf$/i.test(url || '') && !/^https?:/.test(url)) {
    const check = (name, ok, detail = '') => {
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` — ${JSON.stringify(detail)}`}`);
    };
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message.slice(0, 160)));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`chrome-extension://${new URL(sw.url()).host}/reader.html`);
    await page.setInputFiles('#file', url);
    await page.waitForSelector('#text section', { timeout: 30000 });
    await page.waitForFunction(() => !document.querySelector('.busy'), undefined, { timeout: 120000 });
    await settle();
    const count = (selector) => page.locator(selector).count();
    const tops = () => page.evaluate(() => [Math.round(document.getElementById('original').scrollTop), Math.round(scrollY)]);
    check('pages and their text', await count('.page') > 0 && await count('.page') === await count('#text section'), [await count('.page'), await count('#text section')]);
    check('the first pages are drawn', await count('.page canvas') > 0);
    check('paragraphs are translated', await count('#text dz-tr.dz-block') > 2 && await count('dz-tr.dz-err') === 0, [await count('#text dz-tr.dz-block'), await count('dz-tr.dz-err')]);
    await page.hover('#text section p:not(.raw) >> nth=1');
    await page.waitForTimeout(200);
    check('the paragraph under the pointer is outlined on its page', await count('.mark') > 0);
    // Figures, tables and set-off formulas: pieces of the page, in the text.
    await page.waitForFunction(() => document.querySelector('#text figure.cut canvas')?.width > 0, undefined, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    // Those near the view are drawn, and with exactly the pixels they take on screen: nothing is scaled.
    const cut = await page.evaluate(() => [...document.querySelectorAll('#text figure.cut canvas')].filter((canvas) => canvas.width).map((canvas) => {
      const shown = canvas.getBoundingClientRect().width;
      return shown <= canvas.closest('section').getBoundingClientRect().width + 1 && Math.abs(canvas.width - shown * devicePixelRatio) < 1.5;
    }));
    check('figures, tables and formulas are in the text, drawn at the size they are shown', cut.length > 0 && cut.every(Boolean), cut);
    await page.locator('#text figure.cut').first().scrollIntoViewIfNeeded();
    await page.locator('#text figure.cut').first().hover();
    await page.waitForTimeout(200);
    check('a cut-out under the pointer is outlined on its page', await count('.mark') === 1, await count('.mark'));
    await page.evaluate(() => scrollTo(0, 0));
    await settle();
    await page.screenshot({ path: `${shots}/reader-1.png` });
    await page.mouse.move(1100, 500);
    await page.mouse.wheel(0, 2400);
    await settle();
    const [leftAfterRight] = await tops();
    check('scrolling the text moves the pages', leftAfterRight > 100, leftAfterRight);
    await page.screenshot({ path: `${shots}/reader-2.png` });
    await page.mouse.move(300, 500);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(1000);
    const [, rightAfterLeft] = await tops();
    check('scrolling the pages moves the text', rightAfterLeft > 2500, rightAfterLeft);
    // Taking over on the other side: the text stays where it was, give or take the step itself.
    await page.mouse.move(1100, 500);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(900);
    const [, textBefore] = await tops();
    await page.mouse.move(300, 500);
    await page.mouse.wheel(0, 15);
    await page.waitForTimeout(900);
    const [, textAfter] = await tops();
    check('taking over on the pages does not throw the text elsewhere', Math.abs(textAfter - textBefore) < 150, [textBefore, textAfter]);
    // At the end of the pages the wheel stops there.
    await page.evaluate(() => { const side = document.getElementById('original'); side.scrollTop = side.scrollHeight; });
    await page.waitForTimeout(1500);
    const [, textAtEnd] = await tops();
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 40);
    await page.waitForTimeout(700);
    check('the wheel at the end of the pages does not scroll the text', (await tops())[1] === textAtEnd, [textAtEnd, (await tops())[1]]);
    // A click on a paragraph of the page: both sides bring its top to the line a fifth of the way down.
    await page.mouse.move(1100, 500);
    await page.evaluate(() => scrollTo(0, document.querySelectorAll('#text section')[1].offsetTop)); // the second page: text for sure
    await page.waitForTimeout(1200);
    let clicked = false;
    for (const y of [250, 350, 450, 550, 650, 750]) {
      await page.mouse.click(360, y);
      await page.waitForTimeout(250);
      // (the flash is gone again before the scrolling has settled: remember whose it was)
      if (clicked = await page.evaluate(() => !!(window.clickedOne = document.querySelector('#text .flash')))) break;
    }
    await page.waitForTimeout(1300);
    const landed = await page.evaluate(() => {
      const el = window.clickedOne || document.querySelector('#text p');
      const bar = document.querySelector('.bar').offsetHeight;
      return { top: Math.round(el.getBoundingClientRect().top - bar), line: Math.round((innerHeight - bar) / 5), x: el.getBoundingClientRect().left + 30, y: el.getBoundingClientRect().top + 8 };
    });
    check("a clicked paragraph's top comes a fifth of the way down in the text", clicked && Math.abs(landed.top - landed.line) < 8, landed);
    await page.mouse.move(landed.x, landed.y);
    await page.waitForTimeout(600);
    const boxTop = await page.evaluate(() => Math.round((document.querySelector('.mark')?.getBoundingClientRect().top ?? -999) - document.querySelector('.bar').offsetHeight));
    check('and the top of its box on the page is level with it', Math.abs(boxTop - landed.line) < 14, [boxTop, landed.line]);
    // References as an entry of a list of contents, and as the heading in a draft with line numbers.
    const other = await context.newPage();
    await other.goto(page.url());
    const small = await other.evaluate(async () => {
      await new Promise((resolve, reject) => document.head.append(Object.assign(document.createElement('script'), { src: 'pdflib/pdf-lib.min.js', onload: resolve, onerror: reject })));
      const made = await PDFLib.PDFDocument.create();
      let sheet = made.addPage([612, 792]);
      const line = (y, size, text, x = 72) => sheet.drawText(text, { x, y, size });
      line(720, 14, 'Contents');
      line(700, 10, '1 Introduction');
      line(700, 10, '1', 500);
      line(680, 10, 'References');
      line(680, 10, '9', 500);
      line(660, 10, '2 Results');
      line(640, 10, 'Bibliography');
      line(640, 10, '. . . . . . . .', 200);
      line(640, 10, '11', 500);
      line(600, 14, '1 Introduction');
      line(580, 10, 'The proposed method keeps the parameters of the first stage fixed while the second stage is trained');
      line(568, 10, 'on a much larger set of examples, which makes the whole procedure stable and simple to repeat.');
      line(530, 14, 'References');
      line(530, 14, '12', 40);
      line(530, 5, '12', 500);
      line(510, 10, '[1] A. Author. A paper about the many things that we have seen. Journal of Things, 2020.');
      // (the appendix ends that list; the next one's heading has a line number as big as itself, to the right)
      sheet = made.addPage([612, 792]);
      line(720, 14, 'Appendix');
      line(700, 10, 'The parameters of the second stage are listed here for all of the examples that were used.');
      line(660, 10, 'Bibliography');
      line(660, 10, '213', 540);
      line(640, 10, 'Vaswani, A., Shazeer, N., and Parmar, N. Attention is all you need. In NeurIPS, 2017.');
      line(640, 10, '214', 540);
      return made.saveAsBase64();
    });
    await other.setInputFiles('#file', { name: 'contents.pdf', mimeType: 'application/pdf', buffer: Buffer.from(small, 'base64') });
    await other.waitForFunction(() => document.querySelector('#text section') && !document.querySelector('.busy'), undefined, { timeout: 30000 });
    const listed = await other.evaluate(async (base64) => {
      const quiet = (start) => [...document.querySelectorAll('#text section > p')].find((el) => el.textContent.startsWith(start))?.classList.contains('raw');
      const pdfjs = await import('./pdfjs/pdf.min.mjs');
      const { translated } = await import('./pdf-export.js');
      const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)) }).promise;
      let asked = '';
      await translated(doc, { stopped: () => false, progress: () => {}, translate: async (items) => { asked += items.join('\n'); } }).catch(() => {});
      return {
        body: quiet('The proposed method'), list: quiet('[1]'), exported: [asked.includes('The proposed method'), asked.includes('A. Author')],
        draft: { body: quiet('The parameters'), list: quiet('Vaswani'), exported: [asked.includes('The parameters'), asked.includes('Vaswani')] },
      };
    }, small);
    check('References in a list of contents does not end the translation, its heading does, in the reader and in the export', listed.body === false && listed.list === true && listed.exported.join() === 'true,false', listed);
    check('nor is that heading an entry of the contents for a line number as big as itself to its right', listed.draft.body === false && listed.draft.list === true && listed.draft.exported.join() === 'true,false', listed.draft);
    await other.close();
    // The export: both versions, opened again and read.
    await page.click('#export');
    const words = async (both) => {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click(`#export-pick button >> nth=${both ? 1 : 0}`)]);
      if (shots) await file.saveAs(`${shots}/${both ? 'export-both' : 'export'}.pdf`);
      const data = readFileSync(await file.path()).toString('base64');
      await page.waitForSelector('#export-note.good', { timeout: 10000 });
      return page.evaluate(async (base64) => {
        const pdfjs = await import('./pdfjs/pdf.min.mjs');
        const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)), cMapUrl: 'pdfjs/cmaps/', cMapPacked: true }).promise;
        const out = { pages: doc.numPages, width: (await doc.getPage(1)).view[2], english: 0, chinese: 0, odd: 0, links: 0 };
        for (let no = 1; no <= doc.numPages; no++) {
          const one = await doc.getPage(no);
          const text = (await one.getTextContent()).items.map((item) => item.str).join(' ');
          out.english += (text.match(/\b[a-z]{4,}\b/g) || []).length;
          out.chinese += (text.match(/\p{Script=Han}/gu) || []).length;
          out.odd += text.split('□').length - 1;
          out.links += (await one.getAnnotations()).filter((note) => note.subtype === 'Link').length;
        }
        return out;
      }, data);
    };
    const alone = await words(false);
    const beside = await words(true);
    const source = await page.evaluate(async (base64) => {
      const pdfjs = await import('./pdfjs/pdf.min.mjs');
      const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)), cMapUrl: 'pdfjs/cmaps/', cMapPacked: true }).promise;
      let english = 0;
      for (let no = 1; no <= doc.numPages; no++) english += ((await (await doc.getPage(no)).getTextContent()).items.map((item) => item.str).join(' ').match(/\b[a-z]{4,}\b/g) || []).length;
      return { pages: doc.numPages, width: (await doc.getPage(1)).view[2], english };
    }, readFileSync(url).toString('base64'));
    check('导出 仅译文: every page, in Chinese, with nothing of a translated paragraph left under it', alone.pages === source.pages && Math.abs(alone.width - source.width) < 1 && alone.chinese > 1000 && alone.english < source.english * 0.35 && alone.odd === 0, [alone, source]);
    check('导出 左原文、右译文: twice as wide, the original once and the translation once', beside.pages === source.pages && Math.abs(beside.width - source.width * 2) < 1 && beside.english === source.english + alone.english && beside.chinese === alone.chinese, [beside, alone, source]);
    await page.click('#export');
    check('the panel closes', await page.isHidden('#export-panel'));
    await page.click('label.show');
    await page.waitForTimeout(300);
    check('译文 off removes every translation', await count('#text dz-tr') === 0);
    // Other files in the same tab, of one page and dropped with 译文 off, the second while a word of the one
    // before is selected; then the first file picked again and 译文 switched on.
    const shown = await looker(page);
    const replaced = async (open) => {
      await page.evaluate(() => { document.querySelector('#text section').id = 'before'; });
      await open();
      await page.waitForSelector('#before', { state: 'detached', timeout: 10000 }).catch(() => {});
      await page.waitForFunction(() => document.querySelector('#text section') && !document.querySelector('.busy'), undefined, { timeout: 120000 });
      return page.evaluate(() => ({ left: !!document.getElementById('before'), pages: document.querySelectorAll('.page').length, terms: window.duizhao.glossary() }));
    };
    const drop = () => page.evaluate(async () => {
      if (!window.PDFLib) await new Promise((resolve, reject) => document.head.append(Object.assign(document.createElement('script'), { src: 'pdflib/pdf-lib.min.js', onload: resolve, onerror: reject })));
      const made = await PDFLib.PDFDocument.create();
      made.addPage([612, 300]).drawText('Another file with only a few plain words in it.', { x: 72, y: 250, size: 12 }); // (low: scrolling would hide the button too)
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([await made.save()], 'other.pdf', { type: 'application/pdf' }));
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    });
    const second = await replaced(drop);
    await page.waitForTimeout(500);
    await page.dblclick('#text section >> text=Another', { position: { x: 20, y: 10 }, timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(200);
    const button = [!!await shown('.pick')];
    const third = await replaced(drop);
    button.push(!!await shown('.pick'));
    check('another file takes the place of the one before, whose terms and selection button go with it', [second, third].every((now) => !now.left && now.pages === 1 && now.terms === '') && button.join() === 'true,false' && await page.isVisible('#export'), [second, third, button]);
    const again = await replaced(() => page.setInputFiles('#file', url));
    await page.click('label.show');
    await settle();
    check('the first one can be picked again, and is translated', !again.left && again.pages === source.pages && await count('#text dz-tr.dz-block') > 2 && await count('dz-tr.dz-err') === 0, [again, await count('#text dz-tr.dz-block')]);
    check('no script errors', errors.length === 0, errors);
    console.log(failed ? `\n${failed} failed` : '\nall passed');
  } else if (url) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    const size = () => page.evaluate(() => ({ height: document.documentElement.scrollHeight, text: document.body.innerText.length }));
    const before = await size();
    await page.screenshot({ path: `${shots}/0-before.png` });
    await toggle();
    await settle();
    await page.screenshot({ path: `${shots}/1-on.png` });
    for (let i = 1; i <= +scrolls; i++) {
      await page.mouse.wheel(0, 1600);
      await settle();
      await page.screenshot({ path: `${shots}/${i + 1}-scroll.png` });
    }
    const counts = await page.evaluate(() => {
      const all = [...document.querySelectorAll('dz-tr')];
      const of = (name) => all.filter((el) => el.classList.contains(name)).length;
      return { block: of('dz-block'), inline: of('dz-inline'), waiting: of('dz-wait'), failed: of('dz-err'),
        insideCode: all.filter((el) => el.parentElement.closest('pre,code,math,.katex,mjx-container')).length };
    });
    await toggle();
    await page.waitForTimeout(400);
    console.log(JSON.stringify({ before, counts, off: { ...await size(), left: await page.locator('dz-tr').count() } }, null, 1));
  } else if (process.env.PART === 'guide') {
    console.log(failed ? `\n${failed} failed` : '\nall passed');
  } else {
    const html = readFileSync(path.join(EXT, 'test/page.html'));
    const app = readFileSync(path.join(EXT, 'test/app.html'));
    // (no <main> to go by, and a trail of breadcrumbs, whose name the checks also put round everything)
    const bare = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>bare</title></head><body><div id="round"><nav class="breadcrumbs"><p id="trail">You are here in the shop</p></nav>
      <div class="breadcrumbs"><p id="shop"><a href="#">Home page of the shop</a></p><p id="tools">All our garden tools</p></div>
      <ul><li id="talk"><a href="#">Talk</a></li></ul><div id="head"><h2 style="display: inline">History</h2></div><div id="hidden"><h2 hidden>Account</h2>Log in</div><p id="a">The build is running on the main server now.</p><section><p id="b">A second paragraph follows the first one here.</p></section></div></body></html>`;
    server = createServer((request, response) => response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(request.url.startsWith('/app') ? app : request.url === '/bare' ? bare : html)).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForTimeout(800);
    const check = (name, ok, detail = '') => {
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` — ${JSON.stringify(detail)}`}`);
    };
    const original = await page.evaluate(() => document.body.innerHTML);
    await sw.evaluate(() => {
      self.requests = 0;
      const real = self.fetch;
      self.fetch = (...args) => (args[1]?.method === 'POST' && self.requests++, real(...args)); // not the HEAD that makes the connection
    });
    const shown = await looker(page);
    if (part('page')) {
    // What is seen while the page is being translated: no dots after the blocks, one notice, and
    // a bar over each translation as it comes. Looked at every 40 ms from the switch on.
    await page.evaluate(() => {
      window.waitLooks = new Set();
      new MutationObserver(() => { for (const el of document.querySelectorAll('dz-tr.dz-wait')) window.waitLooks.add(`${getComputedStyle(el).display} ${el.getBoundingClientRect().width}`); })
        .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    const state = await toggle();
    check('switches on', state.on === true, state);
    const sights = { pill: new Set(), bars: 0, hiddenThenShown: false };
    for (let i = 0; i < 45; i++) {
      const pill = await shown('.pill');
      if (pill) sights.pill.add(pill.text.replace(/\d+/g, 'N'));
      if (await shown('.bar')) sights.bars++;
      await page.waitForTimeout(40);
    }
    await settle();
    const lastSaid = await shown('.pill');
    if (lastSaid) sights.pill.add(lastSaid.text.replace(/\d+/g, 'N'));
    const waited = await page.evaluate(() => [...window.waitLooks]);
    check('while it waits a block shows nothing (no dots), and one notice says 正在翻译, then 翻译完成', waited.length > 0 && waited.every((look) => look === 'none 0')
      && [...sights.pill].some((text) => text.startsWith('正在翻译')) && [...sights.pill].includes('翻译完成'), [waited, [...sights.pill]]);
    // (a slow engine's last answer may come just before the page is calm: its wipe takes 0.7 s more)
    for (let i = 0; i < 20 && await shown('.bar'); i++) await page.waitForTimeout(100);
    check('a translation comes under a bar that crosses it, and no bar is left afterwards', sights.bars > 0 && !await shown('.bar')
      && await page.evaluate(() => [...document.querySelectorAll('dz-tr.dz-block')].every((el) => el.style.opacity !== '0')), sights.bars);

    const seen = await page.evaluate(() => {
      const outs = (selector) => [...document.querySelectorAll(`${selector} dz-tr`)];
      const own = (selector) => [...document.querySelectorAll(`${selector} > dz-tr`)];
      const one = (selector) => document.querySelector(`${selector} > dz-tr`);
      const zh = (el) => /\p{Script=Han}/u.test(el?.textContent || '');
      return {
        waiting: document.querySelectorAll('dz-tr.dz-wait, dz-tr.dz-err').length,
        heading: zh(one('#h1')),
        inlineCode: one('#p-inline')?.querySelector('code')?.textContent,
        inlineLink: one('#p-inline')?.querySelector('a')?.getAttribute('href'),
        inlineLinkId: one('#p-inline')?.querySelector('a')?.id,
        inlineStrong: zh(one('#p-inline')?.querySelector('strong')),
        inlineHtml: one('#p-inline')?.innerHTML,
        math: !!one('#p-math')?.querySelector('math'),
        untouched: ['#nav', '#pre', '#p-zh', '#p-short', '#p-url', '#edit', '#fp', '#p-no', '#td2', '#footer'].filter((selector) => outs(selector).length),
        // In a nav an entry's translation is inside its link, not a copy of the link after it.
        navNoRoom: outs('#nav-bar').length === 0 && Math.round(document.querySelector('#nav-bar a').getBoundingClientRect().top - document.querySelector('#nav-bar').getBoundingClientRect().top),
        navSentence: zh(one('#nav-say > a')), toc: zh(one('#toc-1 > a')) && zh(one('#toc-2 > a')), tocLinks: document.querySelectorAll('#toc a').length,
        mixedOwn: own('#mixed').length,
        mixedOrder: own('#mixed')[0]?.nextElementSibling?.id,
        mixedNested: zh(one('#mixed-p')),
        list: own('#li').length === 1 && own('#li')[0].nextElementSibling?.localName === 'ul' && zh(one('#li2')),
        cell: zh(one('#td')),
        breaks: own('#p-br').length,
        breakKept: own('#p-br')[0]?.querySelectorAll('br').length,
        hiddenOne: own('#p-hidden').length === 1 && !/tooltip/.test(one('#p-hidden').textContent),
        anchorDropped: zh(one('#h2')) && !one('#h2').querySelector('a'),
        entities: one('#p-ent')?.textContent,
        look: document.documentElement.dataset.dzStyle,
      };
    });
    check('nothing left waiting or failed', seen.waiting === 0, seen.waiting);
    check('heading translated', seen.heading);
    check('inline code kept as it is', seen.inlineCode === 'fetch()', seen.inlineCode);
    check('link kept, without its id', seen.inlineLink === 'https://example.com/docs' && !seen.inlineLinkId, [seen.inlineLink, seen.inlineLinkId]);
    check('bold kept around translated words', seen.inlineStrong, seen.inlineHtml);
    check('formula kept inside the sentence', seen.math);
    check('a menu (a row of short links), code block, Chinese, short text, URL, editable, Friends Player, notranslate, number, footer untouched', seen.untouched.length === 0, seen.untouched);
    check('in a nav: no translation where a bar of fixed height has no room for one, and its words stay in it', seen.navNoRoom !== false && seen.navNoRoom >= 0, seen.navNoRoom);
    check('in a nav: a sentence is translated, and a table of contents entry by entry, each inside its own link', seen.navSentence && seen.toc && seen.tocLinks === 2, [seen.navSentence, seen.toc, seen.tocLinks]);
    check('text around a nested block: two translations, in place', seen.mixedOwn === 2 && seen.mixedOrder === 'mixed-p' && seen.mixedNested, [seen.mixedOwn, seen.mixedOrder]);
    check('list item translated before its nested list', seen.list);
    check('table cell translated', seen.cell);
    check('two line breaks split a paragraph, one stays inside', seen.breaks === 2 && seen.breakKept === 1, [seen.breaks, seen.breakKept]);
    check('hidden words do not split or enter the sentence', seen.hiddenOne);
    check('heading anchor mark not copied', seen.anchorDropped);
    check('entities come back as characters', /</.test(seen.entities || '') && /&&/.test(seen.entities || '') && !/&lt;|&amp;/.test(seen.entities || ''), seen.entities);
    check('look set on <html>', seen.look === (look || 'muted'), seen.look);

    await sw.evaluate(() => chrome.storage.local.set({ style: 'bar' }));
    await page.waitForFunction(() => document.documentElement.dataset.dzStyle === 'bar', undefined, { timeout: 3000 }).then(() => check('look changes on an open page', true), () => check('look changes on an open page', false));

    // 浅绿底 draws a box: as wide as its words, where the page puts its text, high enough for the
    // words whatever the line height. And it takes no room: every line stands where it does under 淡一点.
    const laidOut = async (style) => {
      await sw.evaluate((value) => chrome.storage.local.set({ style: value }), style);
      await page.waitForFunction((value) => document.documentElement.dataset.dzStyle === value, style, { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(150);
      // The page's own blocks by their boxes, the translations by where their words are (a
      // translation's own box is as wide as its words under 浅绿底: the one thing that differs).
      return page.evaluate(() => [document.documentElement.scrollHeight, ...Array.from(document.querySelectorAll('p, h1, h2, h3, li, td, div, dz-tr.dz-block, dz-tr.dz-inline'), (el) => {
        if (el.localName !== 'dz-tr') return Object.values(el.getBoundingClientRect().toJSON()).slice(0, 4);
        const range = document.createRange();
        range.selectNodeContents(el);
        return Object.values(range.getBoundingClientRect().toJSON()).slice(0, 4);
      })].flat());
    };
    const plain = await laidOut('muted');
    const boxed = await laidOut('tint');
    const moved = plain.map((value, i) => Math.abs(value - boxed[i])).filter((by) => by > 0.5);
    check('浅绿底 takes no room: every box of the page is where and as big as under 淡一点', plain.length === boxed.length && plain.length > 120 && moved.length === 0, [plain.length, boxed.length, moved.slice(0, 5)]);
    const tint = await page.evaluate(() => Object.fromEntries(['h1', 'tight'].map((id) => {
      const block = document.getElementById(id);
      const out = block.querySelector('dz-tr.dz-block');
      const range = document.createRange();
      range.selectNodeContents(out);
      const words = range.getBoundingClientRect(), box = out.getBoundingClientRect(), around = block.getBoundingClientRect();
      // What is seen as the box is ::before: as wide as the element, higher by what it reaches out.
      const drawn = getComputedStyle(out, '::before');
      return [id, {
        spare: Math.round(box.width - words.width), unused: Math.round(around.width - box.width),
        offCentre: Math.round((box.left + box.right - around.left - around.right) / 2),
        high: Math.round((box.height - parseFloat(drawn.top) - parseFloat(drawn.bottom)) / parseFloat(getComputedStyle(out).fontSize) * 100) / 100,
        colour: drawn.backgroundColor,
      }];
    })));
    check('浅绿底: the box is as wide as its words, not as the heading', tint.h1.spare <= 1 && tint.h1.unused > 200, tint.h1);
    check('浅绿底: centred under a centred heading, and higher than its words under a line height of 0.7', Math.abs(tint.tight.offCentre) <= 1 && tint.tight.spare <= 1 && tint.tight.high >= 1.3 && tint.tight.high <= 1.75 && /^rgba\(88, 204, 2, 0\.14\)$/.test(tint.tight.colour), tint.tight);
    await sw.evaluate(() => chrome.storage.local.set({ style: 'bar' }));
    await page.waitForFunction(() => document.documentElement.dataset.dzStyle === 'bar', undefined, { timeout: 3000 }).catch(() => {});

    await toggle();
    await page.waitForTimeout(300);
    check('off: the page is exactly as before', await page.evaluate(() => document.body.innerHTML) === original && await page.evaluate(() => !('dzStyle' in document.documentElement.dataset)));

    const asked = await sw.evaluate(() => self.requests);
    await toggle();
    await settle();
    check('on again: translations come from the cache', await sw.evaluate(() => self.requests) === asked && await page.locator('dz-tr.dz-block, dz-tr.dz-inline').count() > 10, [asked, await sw.evaluate(() => self.requests)]);

    // Selection: drag across a sentence, click the button, read the card.
    const drag = async (selector) => {
      const box = await page.locator(selector).boundingBox();
      await page.mouse.move(box.x + 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(150);
    };
    await toggle();
    await page.evaluate(() => scrollTo(0, 0));
    await drag('#td');
    const pick = await shown('.pick');
    check('selecting a sentence shows the button', !!pick);
    check('the button and the card are out of reach of other extensions', pick?.mode === 'closed' && await page.evaluate(() => document.querySelector('dz-ui').shadowRoot === null), pick?.mode);
    await page.mouse.click(pick.x + pick.width / 2, pick.y + pick.height / 2);
    for (let i = 0; i < 100 && !/\p{Script=Han}/u.test((await shown('.card .body'))?.text || ''); i++) await page.waitForTimeout(300);
    const card = await shown('.card');
    check('the card shows a translation, inside the window', /\p{Script=Han}/u.test((await shown('.card .body'))?.text || '') && card.x >= 0 && card.y >= 0 && card.x + card.width <= 1280 && card.y + card.height <= 900, card);
    // (caret: hiding it, Playwright leaves an empty style attribute on the editable)
    if (shots) await page.screenshot({ path: `${shots}/select-card.png`, caret: 'initial' });
    await page.mouse.click(1200, 850);
    check('a click elsewhere closes the card', !await shown('.card') && !await shown('.pick'));
    await page.dblclick('#h1', { position: { x: 40, y: 20 } }); // on the word, not the empty rest of the line
    await page.waitForTimeout(150);
    check('double-clicking a word shows the button', !!await shown('.pick'));
    await page.mouse.click(1200, 850);
    await drag('#p-zh');
    check('no button on Chinese text', !await shown('.pick'));
    await page.mouse.click(1200, 850);
    await drag('.fp-line');
    check('no button inside Friends Player', !await shown('.pick'));
    await page.mouse.click(1200, 850);
    await sw.evaluate(() => chrome.storage.local.set({ select: false }));
    await page.waitForTimeout(300);
    await drag('#td');
    check('no button once it is switched off in settings', !await shown('.pick'));
    await sw.evaluate(() => chrome.storage.local.set({ select: true }));

    // Names and marks that mean a piece of the page, on what is round all of it: they change nothing.
    await page.goto(`http://127.0.0.1:${server.address().port}/bare`);
    await page.waitForTimeout(500);
    const NAMES = {
      breadcrumbs: { body: 'home avada-has-breadcrumb-mobile-hidden', round: 'page has-breadcrumbs' },
      contents: { html: 'vector-toc-available', body: 'page-with-toc', round: 'page-with-toc' },
      'do not translate': { html: 'notranslate', translate: 'no' },
      'fullPage.js': { html: 'fp-enabled', body: 'fp-viewing-first-0', round: 'section fp-section' },
    };
    const name = (names) => page.evaluate((all) => {
      const { documentElement: root, body } = document;
      for (const [el, value] of [[root, all.html], [body, all.body], [document.getElementById('round'), all.round]]) el.className = value || '';
      root.translate = all.translate !== 'no';
    }, names);
    const done = () => page.evaluate(() => [...document.querySelectorAll('dz-tr')].map((el) => el.closest('[id]').id).join());
    const named = {};
    for (const [which, names] of Object.entries({ none: {}, ...NAMES })) {
      await name(names);
      await toggle();
      await settle();
      named[which] = await done();
      await toggle();
    }
    check('the name of breadcrumbs, a table of contents or fullPage.js, or "do not translate", round the whole page: the heading and both paragraphs translated, not a trail or a single word', Object.values(named).every((ids) => ids === 'head,a,b'), named);
    const all = Object.values(NAMES);
    const every = (key) => all.map((names) => names[key]).filter(Boolean).join(' ');
    await name({ html: every('html'), body: every('body'), round: every('round'), translate: 'no' });
    await page.hover('#a', { position: { x: 30, y: 10 } });
    await page.keyboard.press('Alt');
    await settle();
    const pointed = await done();
    await page.keyboard.press('Alt');
    await drag('#b');
    const offered = await shown('.pick');
    await page.mouse.click(1200, 850);
    await sw.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true }); return chrome.tabs.sendMessage(tab.id, { type: 'full' }); });
    await page.waitForFunction(() => /\p{Script=Han}/u.test(document.getElementById('a').textContent), undefined, { timeout: 15000 }).catch(() => {});
    check('and with all of them at once the hover key, the selection button and 整页中文 work', pointed === 'a' && !!offered && /\p{Script=Han}/u.test(await page.textContent('#a')), [pointed, !!offered, await page.textContent('#a')]);
    await sw.evaluate(() => chrome.storage.local.set({ fullSites: [] }));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);

    }
    if (part('hover') || part('places')) {
    // The hover key: Option pressed and let go on its own over a block, on a page in neither mode.
    await page.mouse.click(1200, 850);
    const over = async (selector) => {
      await page.locator(selector).scrollIntoViewIfNeeded();
      const box = await page.locator(selector).boundingBox();
      await page.mouse.move(box.x + 30, box.y + Math.min(box.height / 2, 12));
    };
    const tap = async (selector, key = 'Alt') => {
      await over(selector);
      await page.keyboard.press(key);
      // (0.35 s is enough for a wrong one to show: a request is on its way 30 ms after the key)
      await page.waitForTimeout(350);
      await page.waitForFunction(() => !document.querySelector('dz-tr.dz-wait'), undefined, { timeout: 60000 });
      for (let i = 0; i < 20 && await shown('.bar'); i++) await page.waitForTimeout(100);
    };
    const outs = () => page.evaluate(() => [...document.querySelectorAll('dz-tr')].map((el) => el.parentElement.id));
    const diff = () => page.evaluate((was) => { const now = document.body.innerHTML; let i = 0; while (now[i] === was[i] && i < now.length) i++; return [was.length, now.length, was.slice(i - 80, i + 60), now.slice(i - 80, i + 60), document.documentElement.outerHTML.slice(0, 80)]; }, original);
    const clean = async () => await page.evaluate(() => document.body.innerHTML) === original && await page.evaluate(() => !('dzStyle' in document.documentElement.dataset));
    check('the page is clean before the hover key', await clean());
    if (part('hover')) {
    await tap('#p-inline');
    check('the hover key translates the block under the pointer and no other', (await outs()).join() === 'p-inline'
      && await page.evaluate(() => /\p{Script=Han}/u.test(document.querySelector('#p-inline dz-tr.dz-block').textContent) && document.querySelector('#p-inline dz-tr a')?.textContent !== '' && 'dzStyle' in document.documentElement.dataset), await outs());
    if (shots) await page.screenshot({ path: `${shots}/hover.png`, caret: 'initial' });
    await tap('#td');
    check('a second block joins the first', (await outs()).sort().join() === 'p-inline,td', await outs());
    await tap('#p-inline');
    check('pressed again over a block, its translation goes and the other stays', (await outs()).join() === 'td', await outs());
    await tap('#td dz-tr');
    check('pressed over the translation too, and then the page is exactly as before', await clean(), await diff());
    await tap('#mixed-p');
    check('of a block inside another, only the inner one', (await outs()).join() === 'mixed-p', await outs());
    await tap('#mixed-p');
    await tap('#footer p');
    check('a footer, which side by side leaves alone, is translated when pointed at', (await outs()).length === 1, await outs());
    await tap('#footer p');
    for (const selector of ['#pre', '#p-zh', '#edit', '#fp', '#p-no', '#td2']) await tap(selector);
    check('nothing on code, Chinese, an editable, Friends Player, notranslate, a number', await clean(), await diff());
    await over('#p-inline');
    await page.keyboard.press('Alt+KeyJ');
    await page.keyboard.press('Alt+ArrowLeft').catch(() => {});
    await page.keyboard.down('Alt');
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await page.evaluate(() => document.getElementById('ta').focus());
    await page.keyboard.press('Alt');
    await page.evaluate(() => document.getElementById('ta').blur());
    await page.waitForTimeout(300);
    check('nothing for Option with another key or a click, or while typing', await clean(), await diff());
    await tap('#p-inline');
    await page.evaluate(() => { document.getElementById('p-inline').firstChild.nodeValue = 'Now call '; });
    await page.waitForTimeout(700);
    check('its translation goes when the site rewrites the block', (await outs()).length === 0, await outs());
    await page.evaluate(() => { document.getElementById('p-inline').firstChild.nodeValue = 'Call '; });
    await tap('#td');
    await toggle();
    await settle();
    check('side by side switched on over it: every block once', await page.locator('#td dz-tr').count() === 1 && (await outs()).length > 10, await outs());
    await tap('#td');
    check('and there the hover key does nothing', await page.locator('#td dz-tr').count() === 1);
    await toggle();
    await page.waitForTimeout(300);
    check('off again: the page is as before', await clean(), await diff());
    await sw.evaluate(() => chrome.storage.local.set({ hoverKey: 'Control' }));
    await page.waitForTimeout(300);
    await tap('#td');
    const withAlt = await outs();
    await tap('#td', 'Control');
    check('another key chosen in settings takes its place', withAlt.length === 0 && (await outs()).join() === 'td', [withAlt, await outs()]);
    await tap('#td', 'Control');
    await sw.evaluate(() => chrome.storage.local.set({ hover: false, hoverKey: 'Alt' }));
    await page.waitForTimeout(300);
    await tap('#td');
    check('nothing once it is switched off in settings', await clean(), await diff());
    await sw.evaluate(() => chrome.storage.local.set({ hover: true }));
    await page.waitForTimeout(300);
    }
    if (part('places')) {
    // A box cut to so many lines: a translation that would be cut goes under it, cut to as many.
    const clamped = () => page.evaluate(() => {
      const box = document.getElementById('p-clamp');
      const out = document.querySelector('#card dz-tr');
      const [a, b] = [box, out].map((el) => el?.getBoundingClientRect());
      const [own, its] = [box, out].map((el) => el && getComputedStyle(el));
      return out && { inside: box.contains(out), under: b.top >= a.bottom, seen: b.height > 10, left: Math.abs(b.left - a.left - 12) < 1, wide: b.right <= a.right - 11,
        lines: Math.round(b.height / parseFloat(its.lineHeight)), like: own.fontSize === its.fontSize && own.color === its.color, box: Math.round(a.height) };
    });
    const high = await page.evaluate(() => Math.round(document.getElementById('p-clamp').getBoundingClientRect().height));
    await tap('#p-clamp');
    const cut = await clamped();
    check('in a box cut to two lines: its translation under the box, set as its words are, two lines at most, the box as high as it was',
      cut && !cut.inside && cut.under && cut.seen && cut.left && cut.wide && cut.like && cut.lines <= 2 && cut.box === high, { ...cut, high });
    if (shots) await page.screenshot({ path: `${shots}/clamp.png`, caret: 'initial' });
    await page.evaluate(() => document.getElementById('p-clamp').classList.add('open'));
    await page.waitForTimeout(200);
    const opened = await clamped();
    check('the box opened: its translation is in it, whole', opened?.inside && await page.evaluate(() => !document.querySelector('#card dz-tr').matches('.dz-clamp')), opened);
    await page.evaluate(() => document.getElementById('p-clamp').classList.remove('open'));
    await page.waitForTimeout(200);
    check('and cut again: under it again', (await clamped())?.inside === false, await clamped());
    await tap('#p-clamp');
    await page.evaluate(() => document.getElementById('p-clamp').className = 'clamp');
    await tap('#p-clamp-short');
    check('a translation that a cut box has room for stays in it', await page.evaluate(() => !!document.querySelector('#p-clamp-short dz-tr')), await outs());
    await tap('#p-clamp-short');
    check('and after them the page is as before', await clean(), await diff());

    // Buttons, and the three places a translation can go.
    const zh = (text) => /\p{Script=Han}/u.test(text || '');
    const box = async () => { for (let i = 0; i < 100; i++) { const seen = await shown('.peek'); if (!seen || seen.text) return seen; await page.waitForTimeout(100); } return null; };
    // (in place of the words nothing stands on the page while the answer is on its way)
    const came = async (selector) => {
      await page.waitForFunction((it) => /\p{Script=Han}/u.test(document.querySelector(it).textContent), selector, { timeout: 15000 }).catch(() => {});
      for (let i = 0; i < 20 && await shown('.bar'); i++) await page.waitForTimeout(100);
    };
    const places = async (text, button) => {
      await sw.evaluate((ways) => chrome.storage.local.set(ways), { hoverText: text, hoverButton: button });
      await page.waitForTimeout(300);
    };
    await tap('#b-follow');
    const small = await box();
    const at = await page.locator('#b-follow').boundingBox();
    check('a button: its translation in a box by it (from the word lists), the page untouched', small?.text === '关注' && small.y >= at.y + at.height && await clean(), small);
    if (shots) await page.screenshot({ path: `${shots}/button-float.png`, caret: 'initial' });
    await page.keyboard.press('Alt');
    check('the key again takes the box away', !await shown('.peek'));
    await tap('#b-role');
    const role = await box();
    await over('#p-ent');
    check('one made of a <div>; the box goes when the pointer leaves', zh(role?.text) && !await shown('.peek') && await clean(), role);
    const icon = await page.locator('#b-icon').boundingBox();
    await page.mouse.move(icon.x + 3, icon.y + 3);
    await page.keyboard.press('Alt');
    await page.waitForTimeout(200);
    const edge = await box();
    check('pointed at on its edge, by the icon: its words, not its count', zh(edge?.text), edge);
    await tap('#b-field');
    const sent = await box();
    check('a submit button that is a field: the box, and what it sends is as it was', zh(sent?.text) && await page.inputValue('#b-field') === 'Send feedback now', sent);
    await over('#p-ent');

    await places('after', 'after');
    await tap('#b-follow');
    check('a button, after its words: in it, on the same line', await page.locator('#b-follow').textContent() === 'Follow关注' && (await page.locator('#b-follow').boundingBox()).height < at.height + 6, [await page.locator('#b-follow').textContent(), at, await page.locator('#b-follow').boundingBox()]);
    await tap('#b-follow');
    await places('after', 'replace');
    await tap('#b-follow');
    check('a button, in place of its words', await page.locator('#b-follow').innerHTML() === '关注', await page.locator('#b-follow').innerHTML());
    await tap('#b-icon');
    await came('#b-icon');
    const swapped = await page.locator('#b-icon').innerHTML();
    check('one with an icon and a count: both stay', /^<svg/.test(swapped) && zh(swapped) && swapped.includes('<span>82.3k</span>'), swapped);
    if (shots) await page.screenshot({ path: `${shots}/button-replace.png`, caret: 'initial' });
    await tap('#b-icon');
    await page.evaluate(() => { document.getElementById('b-follow').firstChild.nodeValue = 'Following'; });
    await page.waitForTimeout(700);
    check('a site that rewrites the button has its own words there', await page.locator('#b-follow').innerHTML() === 'Following', await page.locator('#b-follow').innerHTML());
    await page.evaluate(() => { document.getElementById('b-follow').firstChild.nodeValue = 'Follow'; });
    check('and the page is as before', await clean(), await diff());

    await places('replace', 'float');
    await tap('#p-inline');
    await came('#p-inline');
    const now = await page.locator('#p-inline').innerHTML();
    check('a paragraph, in place of its words: code and link still there, nothing added', zh(now) && now.includes('<code>fetch()</code>') && now.includes('id="lnk"') && !now.includes('dz-tr'), now);
    await tap('#p-inline');
    check('and its own words back', await clean(), await diff());
    await tap('#p-inline');
    await toggle();
    await settle();
    check('side by side switched on over it: the original with its translation after it', await page.evaluate(() => document.querySelector('#p-inline').textContent.startsWith('Call fetch()')) && await page.locator('#p-inline dz-tr').count() === 1);
    await toggle();
    await page.waitForTimeout(300);
    check('off: as before', await clean(), await diff());
    await places('float', 'float');
    await tap('#p-inline');
    const card = await box();
    check('a paragraph in the box: its translation with the code in it, the page untouched', zh(card?.text) && card.text.includes('fetch()') && await clean(), card);
    if (shots) await page.screenshot({ path: `${shots}/text-float.png`, caret: 'initial' });
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(200);
    check('a scroll takes it away', !await shown('.peek'));
    await places('after', 'float');
    }
    }
    if (part('page')) {
    await sw.evaluate(() => chrome.storage.local.set({ sites: ['127.0.0.1'] }));
    await page.reload();
    await settle();
    check('a listed site is translated on load', await page.locator('dz-tr.dz-block').count() > 5);

    }
    if (part('app')) {
    // --- Whole-page mode (整页中文), on a page built like an app ---
    await sw.evaluate(() => chrome.storage.local.set({ sites: [] }));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message.slice(0, 160)));
    await page.goto(`http://127.0.0.1:${server.address().port}/app`);
    await page.waitForTimeout(600);
    const tell = (type) => sw.evaluate(async (what) => {
      const [tab] = await chrome.tabs.query({ active: true });
      return chrome.tabs.sendMessage(tab.id, { type: what });
    }, type);
    // (nothing on the page says a block is waiting in this mode: the content script is asked)
    const calm = async () => {
      await page.waitForTimeout(700);
      for (let i = 0; i < 200 && (await tell('state')).waiting; i++) await page.waitForTimeout(300);
      await page.waitForTimeout(300);
    };
    const zh = /\p{Script=Han}/u;
    const read = () => page.evaluate(() => {
      const text = (id) => document.getElementById(id)?.textContent.replace(/\s+/g, ' ').trim();
      const ids = ['home', 'pricing', 'dir', 'user', 'author', 'signin', 'signup', 'tracked', 'counted', 'counted-n', 'stars', 'file', 'icon', 'title', 'sentence', 'link', 'bold',
        'count', 'n', 'code', 'named', 'named-link', 'big', 'row-1', 'row-2', 'card', 'tip', 'lab', 'opt1', 'opt2', 'pre', 'edit', 'zh', 'no', 'fp',
        'live', 'clicker', 'privacy', 'rights', 'order', 'o1', 'o2', 't1', 't2', 't3', 't4', 'tab-text', 'chip', 'chip-say', 'likes', 'built', 'front', 'handed', 'lang-now-text', 'lang-1', 'lang-1e', 'lang-3', 'lang-3e', 'new-act', 'new-tab', 'new-mark', 'new-card'];
      return {
        ...Object.fromEntries(ids.map((id) => [id, text(id)])),
        outs: document.querySelectorAll('dz-tr').length, look: 'dzStyle' in document.documentElement.dataset,
        svg: !!document.querySelector('#signin > svg'), linkHref: document.getElementById('link')?.getAttribute('href'),
        linkIn: document.getElementById('link')?.parentElement.id, orderKids: [...document.getElementById('order').children].map((el) => el.id).join(),
        placeholder: document.getElementById('q').placeholder, taPlaceholder: document.getElementById('ta').placeholder, taValue: document.getElementById('ta').value,
        go: document.getElementById('go').value, body: document.body.innerHTML, tabCopy: document.getElementById('tab-text').dataset.content,
        tabGap: (() => { const range = document.createRange(); range.selectNodeContents(document.getElementById('tab-text')); return document.getElementById('tab').getBoundingClientRect().width - range.getBoundingClientRect().width; })(),
      };
    });
    const first = await read();
    const posts = await sw.evaluate(() => self.requests);
    const onState = await tell('full');
    check('整页中文: switches on, and not as side by side', onState.full === true && onState.on === false, onState);
    const motion = { pill: new Set(), bars: 0 };
    for (let i = 0; i < 45; i++) {
      const pill = await shown('.pill');
      if (pill) motion.pill.add(pill.text.replace(/\d+/g, 'N'));
      if (await shown('.bar')) motion.bars++;
      await page.waitForTimeout(40);
    }
    await calm();
    // (a slow engine is not done within those looks: what the notice says at the end is read when it is)
    const atEnd = await shown('.pill');
    if (atEnd) motion.pill.add(atEnd.text.replace(/\d+/g, 'N'));
    await page.waitForTimeout(500);
    check('整页中文: the words change under bars that cross them, one notice says so and that the site is remembered, and no bar is left', motion.bars > 0 && !await shown('.bar')
      && [...motion.pill].some((text) => text.startsWith('正在翻译')) && [...motion.pill].some((text) => text.includes('已记住 N.N.N.N')), [motion.bars, [...motion.pill]]);
    const now = await read();
    check('整页中文: nothing is added to the page, no look is set', now.outs === 0 && !now.look, [now.outs, now.look]);
    check('整页中文: labels get the word lists\' words, an icon beside one stays', now.home === '首页' && now.pricing === '价格' && now.signin === '登录' && now.svg && now.signup === '注册' && now.privacy === '隐私政策' && now.rights === '保留所有权利',
      [now.home, now.pricing, now.signin, now.signup, now.privacy, now.rights]);
    check('整页中文: a link that carries its own words in a tracking parameter is a label; a label with a count beside it gets the lists\' word', now.tracked === '注册' && now.counted === '12 评论' && now['counted-n'] === '12', [now.tracked, now.counted]);
    check('整页中文: one label written three ways (another case, a count beside it) says one thing', zh.test(now.t1) && now.t2 === now.t1 && now.t3 === `12 ${now.t1}`, [now.t1, now.t2, now.t3]);
    const names = ['dir', 'user', 'author', 'stars', 'file', 'icon'];
    check('整页中文: a file, a person, a short number and an icon font\'s name stay as they are', names.every((id) => now[id] === first[id]), names.map((id) => now[id]));
    check('整页中文: a sentence is replaced where it stands, its link and bold still the page\'s own', zh.test(now.title) && zh.test(now.sentence) && zh.test(now.link) && zh.test(now.bold)
      && now.linkHref === '/settings' && now.linkIn === 'sentence' && !/settings page/.test(now.sentence), [now.title, now.sentence]);
    check('整页中文: a number and code inside a sentence stay, placed by the translation', zh.test(now.count) && now.n === '3' && now.code === 'inbox', [now.count, now.n, now.code]);
    check('整页中文: a file name inside a sentence stays', zh.test(now.named) && now['named-link'] === 'CONTRIBUTING.md', now.named);
    check('整页中文: 252k is still 252k in a translated sentence', now.big.includes('252k') && zh.test(now.big), now.big);
    check('整页中文: a row of links is taken link by link', zh.test(now['row-1']) && zh.test(now['row-2']), [now['row-1'], now['row-2']]);
    check('整页中文: a copy of a tab\'s words kept for its width follows them, so the tab is as wide as its new words', zh.test(now['tab-text']) && now.tabCopy === now['tab-text'] && now.tabGap < 2, [now['tab-text'], now.tabCopy, now.tabGap]);
    check('整页中文: words in a monospaced chip (a search\'s syntax) stay, what they mean beside them does not', now.chip === 'environment:' && zh.test(now['chip-say']), [now.chip, now['chip-say']]);
    check('整页中文: New is 新建 on a button, 最新 on a tab, 新 as a badge (also inside a card that is one link)', now['new-act'] === '新建' && now['new-tab'] === '最新' && now['new-mark'] === '新' && now['new-card'] === '新', [now['new-act'], now['new-tab'], now['new-mark'], now['new-card']]);
    check('整页中文: a language picker stays as it is, and so does the button that names the language', now['lang-now-text'] === 'English' && now['lang-1'] === 'shqip' && now['lang-1e'] === 'Albanian' && now['lang-3'] === 'español' && now['lang-3e'] === 'Spanish',
      [now['lang-now-text'], now['lang-1'], now['lang-1e'], now['lang-3'], now['lang-3e']]);
    check('整页中文: elements a translation puts in another order are still the same elements in the same parent', zh.test(now.order) && now.orderKids.split(',').sort().join() === 'o1,o2', [now.order, now.orderKids]);
    console.log(`      (the engine ${now.orderKids === first.orderKids ? 'kept' : 'changed'} the order of the two: ${now.orderKids})`);
    check('整页中文: a field\'s placeholder, a select\'s choices and a button\'s words; what was typed stays', zh.test(now.lab) && zh.test(now.placeholder) && zh.test(now.taPlaceholder) && now.taValue === first.taValue
      && zh.test(now.opt1) && zh.test(now.opt2) && now.go === '保存更改', [now.placeholder, now.taPlaceholder, now.opt1, now.go]);
    const still = ['pre', 'edit', 'zh', 'no', 'fp'];
    check('整页中文: code, editable text, Chinese, notranslate, Friends Player untouched', still.every((id) => now[id] === first[id]), still.filter((id) => now[id] !== first[id]));
    await page.click('#clicker');
    check('整页中文: a translated button still does what the site made it do', zh.test(now.clicker) && await page.evaluate(() => window.clicks) === 1, now.clicker);
    // A form sends what it sent before: a choice without a `value` sends its text and a named
    // submit button its words, and both are shown in Chinese.
    await page.click('#go');
    await page.waitForTimeout(200);
    const sent = await page.evaluate(() => ({ ...window.sent, shown: document.getElementById('go').value }));
    check('整页中文: a form still sends the site\'s own values, though its choices and button read Chinese', sent.order === 'Newest first' && sent.go === 'Save changes' && sent.shown === '保存更改', sent);
    // (caret: Playwright hides the text caret for a screenshot with an inline style on every field, and leaves `style=""` behind)
    if (shots) await page.screenshot({ path: `${shots}/full-app.png`, fullPage: true, caret: 'initial' });

    // What it said: Option held, the pointer over a translated sentence.
    const box = await page.locator('#title').boundingBox();
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
    await page.keyboard.down('Alt');
    await page.mouse.move(box.x + 70, box.y + box.height / 2);
    await page.waitForTimeout(150);
    const peek = await shown('.peek');
    check('整页中文: with Option held, the page\'s own words for what is under the pointer', peek?.text.startsWith(first.title) && peek.text.includes('改'), peek?.text);
    if (shots) await page.screenshot({ path: `${shots}/full-peek.png`, caret: 'initial' });
    await page.keyboard.up('Alt');
    await page.waitForTimeout(100);
    check('整页中文: and gone when Option is let go', !await shown('.peek'));

    check('整页中文: the site is remembered', (await sw.evaluate(() => chrome.storage.local.get('fullSites'))).fullSites?.join() === '127.0.0.1');
    await tell('full');
    await page.waitForTimeout(300);
    const off = await read();
    const differs = [...first.body].findIndex((char, i) => char !== off.body[i]);
    check('整页中文 off: the page is exactly as before', off.body === first.body && off.placeholder === first.placeholder && off.go === first.go,
      [first.body.slice(Math.max(0, differs - 60), differs + 60), off.body.slice(Math.max(0, differs - 60), differs + 60)]);
    check('整页中文 off: the site is no longer remembered', (await sw.evaluate(() => chrome.storage.local.get('fullSites'))).fullSites?.length === 0);

    // The site changes the start of three texts, hands an icon on from one text to another, and takes the form out and puts it back.
    const restart = async () => {
      await page.evaluate(() => { window.restart(); window.takeOut(); });
      await page.waitForTimeout(500);
      await page.evaluate(() => window.putBack());
      await calm();
      await page.evaluate(() => window.handOn());
      await calm();
      const { likes, built, front, handed, lab, go } = await read();
      return [likes, built, front, handed, lab, go];
    };

    // On again: from the cache. Then the site changes its own page, as an app does all day.
    const asked2 = await sw.evaluate(() => self.requests);
    await tell('full');
    await calm();
    check('整页中文 on again: translations come from the cache', await sw.evaluate(() => self.requests) === asked2 && zh.test((await read()).title), [asked2, await sw.evaluate(() => self.requests)]);
    await page.evaluate(() => window.rewrite('The deploy has finished on the backup server.'));
    await page.evaluate(() => window.addItem('A new member joined the design team today.'));
    await page.evaluate(() => window.rerender());
    const restarted = await restart();
    const later = await page.evaluate(() => ({ live: document.getElementById('live').textContent, item: document.querySelector('#list li').textContent, sentence: document.getElementById('sentence').textContent }));
    check('整页中文: words the site writes into a translated text are translated in their turn', zh.test(later.live) && later.live !== now.live
      && restarted.every((text) => zh.test(text) && !/[a-z]{3}/i.test(text)) && /13/.test(restarted[0]) && !/12/.test(restarted[0]), [now.live, later.live, restarted]);
    // Of two texts with the same words one is sent and the other waits for it: also when the site changes the first before its turn.
    const asked3 = await sw.evaluate(() => self.requests);
    await page.evaluate(() => window.addMany());
    for (let i = 0; i < 50 && await sw.evaluate(() => self.requests) < asked3 + 3; i++) await page.waitForTimeout(20);
    await page.evaluate(() => window.pair[0].prepend(document.createElementNS('http://www.w3.org/2000/svg', 'svg')));
    await calm();
    const pair2 = await page.evaluate(() => window.pair.map((el) => el.textContent));
    check('整页中文: so is what the site adds, more than fits the first requests and changed before its turn', zh.test(later.item) && pair2.every((text) => zh.test(text)), [later.item, pair2]);
    check('整页中文: a sentence the site rewrote in part is translated whole again', zh.test(later.sentence) && !/[a-z]{4,} [a-z]{4,} [a-z]{3,}/.test(later.sentence) && later.sentence !== now.sentence, [now.sentence, later.sentence]);

    await page.evaluate(() => window.newBody());
    await calm();
    check('整页中文: a new <body> put in place of the old is translated too', zh.test(await page.evaluate(() => document.getElementById('fresh').textContent)), await page.evaluate(() => document.getElementById('fresh').textContent));

    await page.reload();
    await calm();
    const loaded = await tell('state');
    check('整页中文: a remembered site opens in it', loaded.full === true && (await read()).home === '首页', loaded);
    // The site's own words: what a label was translated as the first time is kept apart from
    // the cache. Put another word in its place and empty the cache: the page says that word.
    const who = process.env.ENGINE === 'deepseek' ? 'deepseek' : 'google';
    const termRows = () => sw.evaluate(async () => {
      const open = indexedDB.open('duizhao');
      const made = await new Promise((done) => { open.onsuccess = () => done(open.result); });
      const rows = await new Promise((done) => { const all = made.transaction('terms').objectStore('terms').getAll(); all.onsuccess = () => done(all.result); });
      made.close();
      return rows.map((row) => [row.k.split('\n').slice(1).join(' / '), row.t]);
    });
    const kept = await termRows();
    check('整页中文: a label\'s first translation is kept as the site\'s word', kept.some(([k, t]) => k === `${who} / team members` && t === now.t1), kept.slice(0, 6));
    await sw.evaluate(async (engine) => {
      await learn({ engine, terms: [] }, { url: 'http://127.0.0.1/' });
      const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
      store.put({ k: `127.0.0.1\n${engine}\nteam members`, t: '组员' });
      await finished(store.transaction);
      await cacheClear();
      self.bodies = [];
      const real = self.fetch;
      self.fetch = (...args) => (typeof args[1]?.body === 'string' && self.bodies.push(args[1].body), real(...args));
    }, who);
    await page.reload();
    await calm();
    const worded = await read();
    check('整页中文: the site\'s word outlives the cache, in every way the label is written', worded.t1 === '组员' && worded.t2 === '组员' && worded.t3 === '12 组员', [worded.t1, worded.t2, worded.t3]);
    if (who === 'deepseek') {
      const told = await sw.evaluate(() => self.bodies.some((body) => body.includes('team members => 组员')));
      check('整页中文: DeepSeek is given the site\'s words for a sentence, and follows them', told && worded.t4.includes('组员'), [told, worded.t4]);
    }

    // Setting one right: Option held, a click on the label, a form; what is typed is the site's
    // word from then on, everywhere it stands. The click is not the site's.
    const mend = async () => {
      const at = await page.locator('#t1').boundingBox();
      await page.mouse.move(at.x + 20, at.y + at.height / 2);
      await page.keyboard.down('Alt');
      await page.mouse.move(at.x + 30, at.y + at.height / 2);
      await page.waitForTimeout(120);
      await page.mouse.click(at.x + 30, at.y + at.height / 2);
      await page.keyboard.up('Alt');
      await page.waitForTimeout(150);
      return shown('.fix');
    };
    const form = await mend();
    check('整页中文: Option and a click open a form with what the label said; the site does not get the click', form?.text.includes('Team members') && await page.evaluate(() => window.titleClicks) === 0, form?.text);
    if (shots) await page.screenshot({ path: `${shots}/full-mend.png`, caret: 'initial' });
    await page.keyboard.type('小组成员');
    await page.keyboard.press('Enter');
    await calm();
    const mended = await read();
    check('整页中文: the reader\'s word takes the label\'s place wherever it stands', mended.t1 === '小组成员' && mended.t2 === '小组成员' && mended.t3 === '12 小组成员' && !await shown('.fix'), [mended.t1, mended.t2, mended.t3]);
    await page.reload();
    await calm();
    check('整页中文: and is still there when the page is opened again', (await read()).t1 === '小组成员' && (await termRows()).some(([k, t]) => k === 'me / team members' && t === '小组成员'), (await read()).t1);
    const again = await mend();
    const auto = await shown('.fix .plain');
    await page.mouse.click(auto.x + auto.width / 2, auto.y + auto.height / 2);
    await calm();
    check('整页中文: 恢复自动 gives the label back to the site\'s learned word', !!again && (await read()).t1 === '组员' && !(await termRows()).some(([k]) => k.startsWith('me /')), (await read()).t1);

    // A review, begun as the page opens once thirty labels are new: what it would send, caught on its way.
    const reviewAsks = await (async () => {
      const own = await sw.evaluate(async (engine) => {
        const from = { url: 'http://127.0.0.1/' };
        await learn({ engine, terms: [...Array.from({ length: 30 }, (_, i) => [`made up ${i}`, `编的 ${i}`]), ['明日の会議は中止します。', '编的一句。']] }, from);
        await fix({ source: 'made up too', t: '也是编的' }, from);
        await fix({ source: 'a whole sentence the reader once set right.', t: '改好的一句。' }, from);
        await fix({ source: '来週の予定はまだ決まっていません。', t: '改好的一句。' }, from);
        const { deepseekKey } = await chrome.storage.local.get('deepseekKey');
        if (!deepseekKey) await chrome.storage.local.set({ deepseekKey: 'none' });
        tried.clear();
        const real = self.fetch;
        self.fetch = (...args) => {
          if (!args[1]?.body?.includes('待核查：')) return real(...args);
          self.fetch = real;
          self.caught = JSON.parse(args[1].body).messages.at(-1).content;
          return Promise.reject(new TypeError('caught'));
        };
        return !!deepseekKey;
      }, who);
      await page.reload();
      await calm();
      return sw.evaluate(async ([engine, had]) => {
        const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
        for (const k of await settled(store.getAllKeys())) if (/\n(made up |a whole sentence |明日|来週)/.test(k)) store.delete(k);
        await finished(store.transaction);
        if (!had) await chrome.storage.local.remove('deepseekKey');
        return self.caught || '';
      }, [who, own]);
    })();
    // Its suggestion: put to the reader in a card, and nothing changes without a yes.
    const suggest = (better) => sw.evaluate(async ([engine, t]) => {
      const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
      store.put({ k: '127.0.0.1\nask\nteam members', t, was: '组员', why: '这里指团队里的人', by: engine });
      await finished(store.transaction);
      for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, { type: 'asks', host: '127.0.0.1' }).catch(() => {});
    }, [who, better]);
    const press = async (selector) => {
      const at = await shown(selector);
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await calm();
    };
    await suggest('团队成员');
    await page.waitForTimeout(500);
    const reviewCard = await shown('.asks');
    check('整页中文: a review is sent the site\'s name, labels and their words, no title and no sentence; what it would change is put to the reader: the label, its word now, the better one, why',
      ['127.0.0.1', 'made up 7 => 编的 7', 'made up too => 也是编的'].every((part) => reviewAsks.includes(part)) && !/duizhao test app|a whole sentence|明日|来週/.test(reviewAsks)
      && ['team members', '组员', '团队成员', '这里指团队里的人'].every((part) => reviewCard?.text.includes(part)) && (await read()).t1 === '组员', [reviewAsks, reviewCard?.text]);
    const askItem = await shown('.asks li');
    await page.mouse.move(askItem.x + askItem.width / 2, askItem.y + 8);
    await page.waitForTimeout(150);
    const spotted = [await shown('.spots i'), await shown('.asks .where')];
    check('整页中文: resting on a suggestion outlines where it stands on the page', !!spotted[0] && /此页 \d+ 处/.test(spotted[1]?.text || ''), spotted[1]?.text);
    if (shots) await page.screenshot({ path: `${shots}/full-asks.png`, caret: 'initial' });
    await page.mouse.move(5, 5);
    await page.waitForTimeout(100);
    check('整页中文: and the outline goes when the pointer leaves', !await shown('.spots i'));
    await press('.asks li .plain');
    check('整页中文: 不改 leaves the word and does not ask again', (await read()).t1 === '组员' && !await shown('.asks') && !(await termRows()).some(([k]) => k.startsWith('ask /')), (await read()).t1);
    await suggest('团队成员');
    await page.waitForTimeout(500);
    await press('.asks li .go');
    const agreed = await read();
    check('整页中文: 改 makes the better word the reader\'s own, wherever the label stands', agreed.t1 === '团队成员' && agreed.t3 === '12 团队成员' && !await shown('.asks')
      && (await termRows()).some(([k, t]) => k === 'me / team members' && t === '团队成员'), [agreed.t1, agreed.t3]);
    if (who === 'deepseek') {
      // The review itself, for once with the engine: labels that are plainly wrong, read as a list.
      const reviewed = await sw.evaluate(async () => {
        await learn({ engine: 'deepseek', terms: [['press', '按'], ['build', '建造'], ['shipped', '发货'], ['settings page', '设置页面'], ['open source program', '开源程序']] }, { url: 'http://127.0.0.1/' });
        const result = await review('127.0.0.1', 'deepseek', true);
        const named = await termsOf('127.0.0.1', 'ask');
        return { result, asked: named.rows.map((row) => [row.k.split('\n')[2], row.was, row.t]) };
      });
      check('整页中文: DeepSeek, reading a site\'s labels as a list, names the wrong ones and leaves a right one', reviewed.result.found >= 2 && reviewed.asked.some(([source]) => source === 'press' || source === 'build')
        && !reviewed.asked.some(([source]) => source === 'settings page'), reviewed);
      console.log(`      (the review read ${reviewed.result.read} labels and named: ${reviewed.asked.map(([source, was, t]) => `${source} ${was} → ${t}`).join('; ')})`);
    }

    // The side-by-side key on such a page: side by side, and the page's own words back under it,
    // what the site has changed since among them.
    await restart();
    const pair = await toggle();
    await settle();
    const paired = await read();
    check('对照 from 整页中文: the page\'s words are back, with translations under them', pair.on === true && pair.full === false && paired.title.startsWith(first.title) && paired.outs > 3
      && paired.likes.startsWith('13 people like this page') && paired.built.startsWith('your build is running') && paired.front.startsWith('The whole project has a new home. The work on it is done now.')
      && paired.lab.startsWith(first.lab) && paired.go === first.go, [pair, paired.title, paired.outs, paired.likes, paired.built, paired.front, paired.lab, paired.go]);
    await toggle();
    await sw.evaluate(() => chrome.storage.local.set({ fullSites: [] }));
    check('整页中文: no script errors on the page', errors.length === 0, errors);
    console.log(`      (whole-page mode asked the engine ${asked2 - posts} time(s) for the page)`);
    }
    console.log(failed ? `\n${failed} failed` : '\nall passed');
  }
} finally {
  await context.close();
  server?.close();
  fake?.close();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
