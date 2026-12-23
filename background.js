// Friends Reader — background service worker. Translates the text blocks content.js sends (Google
// or DeepSeek, whose reply is passed on paragraph by paragraph as it is written),
// makes a page's glossary, keeps the translation cache, hands pages their settings, runs the two
// shortcuts, and keeps the list of sites that open in whole-page mode and each such site's own
// words (what a label was translated as the first time, and what the reader set right). The
// engines' keys are read here and nowhere else.

importScripts('builtin.js');

// Google: its Cloud Translation API with the reader's own key, or without one what this copy
// brings along for it (builtin.js), if anything.
const GOOGLE_CLOUD = 'https://translation.googleapis.com/language/translate/v2';
const DEEPSEEK_URL = 'https://api.deepseek.com';
const MODEL = 'deepseek-flash';
const TARGET = 'zh-CN';

// sites: opened in the side-by-side mode. fullSites: opened in whole-page mode (整页中文). (The engine is
// written down at the install, below.)
const DEFAULTS = { engine: 'google', style: 'muted', sites: [], fullSites: [], select: true, hover: true, hoverKey: 'Alt', hoverText: 'after', hoverButton: 'float' };
const ENGINES = ['google', 'deepseek'];

// What one translate message may carry; content.js sends far less (its own limits are per engine).
const MAX_ITEMS = 60;
const MAX_ITEM_CHARS = 8000;

const CACHE_MAX = 50000; // rows; past it the oldest CACHE_DROP go
const CACHE_DROP = 10000;

// Content scripts get their settings by message, so storage (the key lives there) stays out of
// their reach.
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

const ours = (sender) => sender.id === chrome.runtime.id;
// The settings page (it opens in a tab, so it has a sender.tab like any page: its URL tells it apart).
const fromOurPage = (sender) => ours(sender) && !!sender.url?.startsWith(chrome.runtime.getURL(''));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!ours(sender)) return;
  const pageOnly = { about, testKey, testGoogle, cacheInfo, cacheClear, termsInfo, termsClear, reviewNow };
  const handler = { hello, translate, glossary, warm, badge, remember, siteTerms, learn, fix, decide, openOptions }[message?.type] || (fromOurPage(sender) && pageOnly[message?.type]);
  if (!handler) return;
  Promise.resolve(handler(message, sender)).then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true;
});

// The engine to begin with: Google where it works without a key or has the reader's, else DeepSeek. Written down
// once, before any page asks. A first install then opens the guide; an update or a reload does not.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const { engine, googleKey } = await chrome.storage.local.get(['engine', 'googleKey']);
  if (!engine) await chrome.storage.local.set({ engine: BUILTIN.google || googleKey ? 'google' : 'deepseek' });
  if (reason === 'install') chrome.tabs.create({ url: 'welcome.html' });
});

// toggle: side by side on and off. full: whole-page mode on and off.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle' && command !== 'full') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id != null) chrome.tabs.sendMessage(tab.id, { type: command }).catch(() => {});
});

// Engine, look, selection-button and hover-key changes reach every open page at once.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !(changes.engine || changes.style || changes.select || changes.hover || changes.hoverKey || changes.hoverText || changes.hoverButton)) return;
  const { engine, style, select, hover, hoverKey, hoverText, hoverButton } = await chrome.storage.local.get(DEFAULTS);
  const config = { type: 'config', engine, style, select, hoverKey: hover ? hoverKey : '', hoverText, hoverButton };
  for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, config).catch(() => {});
  // tabs.sendMessage reaches content scripts only; the PDF reader is one of our own pages.
  chrome.runtime.sendMessage(config).catch(() => {});
});

const hostOf = (sender) => {
  try {
    const url = new URL(sender.url);
    return /^https?:$/.test(url.protocol) ? url.hostname : '';
  } catch {
    return '';
  }
};

async function hello(message, sender) {
  const { engine, style, sites, fullSites, select, hover, hoverKey, hoverText, hoverButton } = await chrome.storage.local.get(DEFAULTS);
  const host = hostOf(sender);
  return { engine, style, select, hoverKey: hover ? hoverKey : '', hoverText, hoverButton, auto: sites.includes(host), full: !!host && fullSites.includes(host) };
}

// Whole-page mode was switched on or off on a page: its site opens in it from now on, or no longer.
async function remember({ full }, sender) {
  const host = hostOf(sender);
  if (!host) return {};
  const { fullSites } = await chrome.storage.local.get(DEFAULTS);
  const rest = fullSites.filter((site) => site !== host);
  if (!!full !== (rest.length !== fullSites.length)) await chrome.storage.local.set({ fullSites: full ? [...rest, host] : rest });
  return {};
}

function badge({ on, full }, sender) {
  if (sender.tab?.id == null) return {};
  chrome.action.setBadgeBackgroundColor({ color: '#58cc02' });
  chrome.action.setBadgeText({ tabId: sender.tab.id, text: !on ? '' : full ? '中' : '译' });
  return {};
}

function openOptions() {
  chrome.runtime.openOptionsPage();
  return {};
}

// --- Translate ---

// items: HTML fragments, one per block; `<span i=N>…</span>` marks an inline element of the page
// (see content.js). emit(i, text) is called for each item as soon as its translation is there:
// from the cache at once, from Google when its answer is back, from DeepSeek paragraph by
// paragraph while the reply is still being written. Resolves to {} or { error, nokey }; an item
// that got nothing was never emitted. salt: what else the translation depends on (the sentence
// around a selected word), so the cache keeps such answers apart. glossary: the page's terms.
// ui: the host of a page in whole-page mode, where blocks are labels as much as sentences.
// terms: the site's own words that occur in these blocks, `source => translation` a line (DeepSeek
// follows them; they are no part of what an answer is kept by, so what was said once stays said).
async function translateItems({ engine, items, title, before, salt, glossary, ui, terms }, emit, signal) {
  if (!ENGINES.includes(engine) || !Array.isArray(items) || !items.length || items.length > MAX_ITEMS
    || items.some((item) => typeof item !== 'string' || !item || item.length > MAX_ITEM_CHARS)) return { error: '请求无效' };
  // (DeepSeek is told the site and answers by it, so its answers are kept by site; Google's are the same everywhere)
  const site = engine === 'deepseek' && typeof ui === 'string' ? clip(ui, 100) : '';
  const extra = (typeof salt === 'string' && salt ? `\n${clip(salt, 600)}` : '') + (site ? `\nui:${site}` : '');
  const keys = await Promise.all(items.map((item) => sha1(`${engine}\n${TARGET}\n${item}${extra}`)));
  const cached = await cacheGet(keys).catch(() => items.map(() => null));
  const missing = [];
  cached.forEach((text, i) => (text == null ? missing.push(i) : emit(i, text)));
  if (!missing.length) return {};

  const asked = missing.map((i) => items[i]);
  const rows = [];
  const got = (n, text) => {
    rows.push({ k: keys[missing[n]], t: text });
    emit(missing[n], text);
  };
  const context = {
    title: clip(String(title || ''), 200),
    before: (Array.isArray(before) ? before : []).slice(-3).map((line) => clip(String(line), 300)),
    glossary: typeof glossary === 'string' ? clip(glossary, 4000) : '',
    site,
    terms: site && typeof terms === 'string' ? clip(terms, 3000) : '',
  };
  const result = await (engine === 'deepseek' ? deepseekItems(asked, context, got, signal) : googleItems(asked, got, signal))
    .catch((e) => ({ error: e?.name === 'TimeoutError' ? '翻译超时，请稍后重试' : e?.name === 'AbortError' ? '已取消' : '翻译请求失败，请检查网络' }));
  await cachePut(rows).catch(() => {});
  return result.error ? { error: result.error, nokey: result.nokey } : {};
}

// One answer for the whole request: the selection card.
async function translate(message) {
  const texts = new Array(Array.isArray(message.items) ? message.items.length : 0).fill(null);
  const result = await translateItems(message, (i, text) => { texts[i] = text; });
  return texts.some((text) => text != null) ? { texts, ...result } : result.error ? result : { texts };
}

// A page's blocks: answered piece by piece over a port, { i, text } for each as it comes and
// { done, error, nokey } at the end. The page closing the port (switched off, gone) stops the request.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'translate' || !ours(port.sender)) return;
  const stop = new AbortController();
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
    stop.abort();
  });
  port.onMessage.addListener(async (message) => {
    const result = await translateItems(message, (i, text) => open && port.postMessage({ i, text }), stop.signal)
      .catch((e) => ({ error: String(e?.message || e) }));
    if (open) port.postMessage({ done: true, ...result });
  });
});

const within = (signal, ms) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));

// One request whatever the number of blocks: its answer takes about as long for one as for forty.
async function googleItems(items, got, signal) {
  const { googleKey } = await chrome.storage.local.get({ googleKey: '' });
  if (!googleKey && !BUILTIN.google) return { error: '未填写 Google API Key', nokey: true };
  const res = await (googleKey ? fetch(GOOGLE_CLOUD, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': googleKey },
    body: JSON.stringify({ q: items, target: TARGET, format: 'html' }),
    signal: within(signal, 30000),
  }) : BUILTIN.google.ask(items, TARGET, within(signal, 30000)));
  if (!res.ok) {
    const said = googleKey ? JSON.stringify(await res.json().catch(() => '')) : '';
    if (/API_KEY_INVALID|API key not valid/.test(said)) return { error: 'Google API Key 无效，请在设置页重新填写', nokey: true };
    if (res.status === 403) return { error: 'Google 拒绝了请求：请确认已启用 Cloud Translation API，且 Key 的限制与额度允许使用', nokey: !!googleKey };
    return { error: res.status === 429 ? 'Google 翻译请求过于频繁，请稍后重试' : `Google 翻译 HTTP ${res.status}` };
  }
  const reply = await res.json();
  const texts = googleKey ? reply?.data?.translations?.map((one) => one.translatedText) : BUILTIN.google.texts(reply);
  if (!Array.isArray(texts) || texts.length !== items.length) return { error: 'Google 翻译返回的数据格式有误' };
  texts.forEach((text, n) => typeof text === 'string' && text.trim() && got(n, text));
  return {};
}

// With a way to Google of this copy's own, nothing is asked of the reader.
const about = () => ({ builtin: !!BUILTIN.google });

// Can Google be reached from here, and does it take the key? One word, past the cache.
async function testGoogle() {
  const reply = await googleItems(['Hello'], () => {}, AbortSignal.timeout(8000)).catch(() => ({ error: '无法连接 Google 翻译' }));
  return reply.error ? reply : { ok: true };
}

const SYSTEM = [
  '你是网页翻译引擎，把给出的段落译成简体中文。',
  '规则：',
  '1. 输入是若干编号段落，每段一行，格式是 `[n] 内容`。逐段翻译，输出同样的编号和格式，每段一行；不要合并、拆分或漏掉段落，不要输出别的内容。',
  '2. 内容是 HTML 片段。`<span i=数字>…</span>` 是原文的格式标记（链接、加粗、斜体等）：译文里要保留每一个标记和它的编号；标记里的文字和别的文字一样要译成中文，译好后让标记包住对应的中文词，位置按中文语序调整。空的 `<span i=数字></span>` 代表公式、图片或换行，原样放在对应位置。不要增加别的标签。`&lt;`、`&amp;` 这类实体原样保留。',
  '3. 只有代码、命令、变量名、网址、人名、产品名保持原文，其余都要翻译。',
  '4. 「页面」和「上文」只用来理解语境、统一术语，不要翻译它们。',
  '5. 已经是中文的段落原样输出。',
].join('\n');

// Whole-page mode: the blocks are a site's interface as much as its text. In the register of the word lists: names and
// labels as mature software has them, not colloquial.
const UI_RULE = '6. 这些内容来自网站 {site} 的整个页面，其中很多是界面文字（菜单、按钮、标签、提示）。界面文字采用成熟简体中文软件（如 VS Code、GitHub 中文文档、阿里云）中性、克制的书面产品用语，简短，避免口语化、港台用词和生硬直译，例如 Account 译「账号」、Sign out 译「退出登录」、Repository 译「仓库」、Issue 译「议题」、Pull request 译「拉取请求」、Deploy 译「部署」；多义的短词按所在控件和上下文定译（按钮 New 译「新建」而排序标签译「最新」，翻页 Next 译「下一页」而向导按钮译「下一步」）；用户名、仓库名、包名、文件名（含 README）、分支名、标签名、编程语言名、快捷键和通用技术缩写（如 API、SDK、CLI、SSH、JSON）保持原文；版本号、提交哈希、数字和它的单位（如 v2.4.0、51.9k、3.2M）原样保留，不要换算。';

// The reply is read while it is being written, and a paragraph is handed over the moment the next
// one's number begins (or the reply ends): the first translation is on the page in half a second
// instead of when the whole batch is done. A reply may leave paragraphs out: those are asked for
// once more, on their own. Still missing, they are never handed over and content.js offers a retry.
async function deepseekItems(items, { title, before, glossary, site, terms }, got, signal) {
  // The glossary sits at the end of the system message, the same for every request of a page:
  // DeepSeek's cache answers for it from the second request on.
  const rules = site ? `${SYSTEM}\n${UI_RULE.replace('{site}', site)}` : SYSTEM;
  const system = glossary ? `${rules}\n${site ? 7 : 6}. 术语按下面的术语表翻译，全文保持一致：\n${glossary}` : rules;
  const have = new Array(items.length).fill(false);

  const ask = async (ids) => {
    const user = [
      ...(title ? [`页面：${title}`] : []),
      ...(before.length ? ['上文：', ...before.map((line) => `- ${line}`)] : []),
      ...(terms ? ['本站已定的译法（待译内容里出现这些词时照此翻译，写成「X => X」的保持原文）：', terms] : []),
      '待译：',
      ...ids.map((i) => `[${i + 1}] ${items[i]}`),
    ].join('\n');
    const chars = ids.reduce((sum, i) => sum + items[i].length, 0);
    const reply = await deepseekFetch('/chat/completions', {
      model: MODEL, thinking: { type: 'disabled' }, temperature: 0.3, max_tokens: Math.min(8000, chars + 400), stream: true,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }, within(signal, 90000));
    if (reply.error) return reply;

    let now = null; // the paragraph being written: { i, text }
    const hand = () => {
      const text = now?.text.trim();
      if (text && !have[now.i]) {
        have[now.i] = true;
        got(now.i, text);
      }
      now = null;
    };
    const line = (written) => {
      const m = written.match(/^\s*\[(\d+)\]\s?(.*)$/);
      if (m && m[1] >= 1 && m[1] <= items.length && !have[m[1] - 1]) {
        hand();
        now = { i: m[1] - 1, text: m[2] };
      } else if (now && written.trim()) {
        now.text += ` ${written.trim()}`;
      }
    };
    let events = ''; // the stream so far, not yet split into events
    let text = ''; // the reply's current, unfinished line
    let cut = false;
    const reader = reply.res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      events += decoder.decode(value, { stream: true });
      const rows = events.split('\n');
      events = rows.pop();
      for (const row of rows) {
        if (!row.startsWith('data:') || row.includes('[DONE]')) continue;
        let choice;
        try { choice = JSON.parse(row.slice(5)).choices?.[0]; } catch { continue; }
        if (choice?.finish_reason === 'length') cut = true;
        text += choice?.delta?.content || '';
        const written = text.split('\n');
        text = written.pop();
        written.forEach(line);
        // The next paragraph's number has begun: the one before it is whole.
        if (now && /^\s*\[\d+\]/.test(text)) hand();
      }
    }
    line(text);
    // A reply cut off at max_tokens ends mid-paragraph: that one is asked for again.
    if (cut) now = null;
    hand();
    return {};
  };

  const all = items.map((_, i) => i);
  const first = await ask(all);
  if (first.error) return first;
  const left = all.filter((i) => !have[i]);
  if (left.length && left.length < items.length) await ask(left).catch(() => ({}));
  return have.some(Boolean) ? {} : { error: 'DeepSeek 返回的数据格式有误' };
}

// The key terms of a page and one translation for each, made once from its text and kept by the
// text. Sent along with every request of the page afterwards, so that a term is not 转导 in one
// batch and 转换 in the next (measured: three paragraphs of eight without it, none with it).
async function glossary({ text, title }) {
  if (typeof text !== 'string' || text.length < 2000) return { glossary: '' };
  const source = text.slice(0, 24000);
  const k = `glossary:${await sha1(source)}`;
  const [kept] = await cacheGet([k]).catch(() => [null]);
  if (kept != null) return { glossary: kept };
  const reply = await deepseek('/chat/completions', {
    model: MODEL, thinking: { type: 'disabled' }, temperature: 0.2, max_tokens: 700,
    messages: [
      { role: 'system', content: '你是术语整理助手。' },
      { role: 'user', content: `下面是一篇文章${title ? `（${clip(String(title), 200)}）` : ''}的正文。列出其中 25 个左右最关键、最容易译得前后不一致的专业术语，给每个定一个简体中文译法。每行一个，格式「英文 => 中文」，不要别的内容。\n\n${source}` },
    ],
  }, 8000).catch(() => ({ error: '未能获取术语表' }));
  if (reply.error) return { glossary: '', error: reply.error };
  const made = (reply.data.choices?.[0]?.message?.content || '').split('\n').map((row) => row.trim())
    .filter((row) => /\S\s*=>\s*\S/.test(row) && row.length < 120).slice(0, 40).join('\n');
  if (made) await cachePut([{ k, t: made }]).catch(() => {});
  return { glossary: made };
}

// A connection made ahead of the first request. Measured from here: the first request to Google
// after a pause takes 1.2–1.4 s, the next on the same connection 0.25 s; DeepSeek 0.2 s and 0.1 s.
// Nothing of the page is sent: a bare HEAD to the engine's host.
function warm({ engine }) {
  fetch(engine === 'deepseek' ? `${DEEPSEEK_URL}/` : new URL('/', BUILTIN.google?.url || GOOGLE_CLOUD), { method: 'HEAD', signal: AbortSignal.timeout(8000) }).catch(() => {});
  return {};
}

async function deepseekFetch(path, body, signal) {
  const { deepseekKey } = await chrome.storage.local.get({ deepseekKey: '' });
  if (!deepseekKey) return { error: '未填写 DeepSeek API Key', nokey: true };
  const res = await fetch(DEEPSEEK_URL + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deepseekKey}` },
    body: body && JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    // DeepSeek's error bodies are not always JSON (401 is plain text).
    const reasons = { 401: 'DeepSeek API Key 无效，请在设置页重新填写', 402: 'DeepSeek 账户余额不足', 429: 'DeepSeek 请求过于频繁，请稍后重试' };
    return { error: reasons[res.status] || `DeepSeek HTTP ${res.status}`, nokey: res.status === 401 };
  }
  return { res };
}

// A request answered in one piece: the key's test, the glossary.
async function deepseek(path, body, ms = body ? 90000 : 15000) {
  const reply = await deepseekFetch(path, body, AbortSignal.timeout(ms));
  return reply.error ? reply : { data: await reply.res.json() };
}

// The settings page's 测试: listing the models is free.
async function testKey() {
  const reply = await deepseek('/models').catch(() => ({ error: '无法连接 DeepSeek，请检查网络' }));
  return reply.error ? reply : { ok: true };
}

// (never half of a character that is two units long, like 𝑁: DeepSeek refuses the whole request)
const clip = (text, max) => (text.length > max ? `${text.slice(0, max).replace(/[\ud800-\udbff]$/, '')}…` : text);

async function sha1(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// --- Cache: IndexedDB store `tr`, rows { k: sha1(engine, target, source), t: translation, at } ---
// (the same database's store `terms` holds the sites' own words: see below)

let dbOpening;
function db() {
  return (dbOpening ||= new Promise((resolve, reject) => {
    const open = indexedDB.open('duizhao', 2);
    open.onupgradeneeded = () => {
      const made = open.result;
      if (!made.objectStoreNames.contains('tr')) made.createObjectStore('tr', { keyPath: 'k' }).createIndex('at', 'at');
      if (!made.objectStoreNames.contains('terms')) made.createObjectStore('terms', { keyPath: 'k' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  }));
}

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () => reject(tx.error);
});

// What is read stays: a row that was last dated more than a week ago is dated anew when it is
// read, so that trimming takes what nobody opens any more and not what was written first (the
// pages of a site read every day were written long ago).
const WEEK = 7 * 24 * 3600 * 1000;
async function cacheGet(keys) {
  const store = (await db()).transaction('tr').objectStore('tr');
  const rows = await Promise.all(keys.map((k) => settled(store.get(k))));
  const now = Date.now();
  const old = rows.filter((row) => row && now - row.at > WEEK);
  if (old.length) {
    db().then((made) => {
      const again = made.transaction('tr', 'readwrite').objectStore('tr');
      for (const row of old) again.put({ ...row, at: now });
    }).catch(() => {});
  }
  return rows.map((row) => row?.t ?? null);
}

let writes = 0;
async function cachePut(rows) {
  if (!rows.length) return;
  const tx = (await db()).transaction('tr', 'readwrite');
  const at = Date.now();
  for (const row of rows) tx.objectStore('tr').put({ ...row, at });
  await finished(tx);
  if ((writes += rows.length) >= 500) {
    writes = 0;
    await cacheTrim();
  }
}

async function cacheTrim() {
  const tx = (await db()).transaction('tr', 'readwrite');
  const store = tx.objectStore('tr');
  if (await settled(store.count()) > CACHE_MAX) {
    let left = CACHE_DROP;
    await new Promise((resolve, reject) => {
      const walk = store.index('at').openCursor();
      walk.onerror = () => reject(walk.error);
      walk.onsuccess = () => {
        const cursor = walk.result;
        if (!cursor || !left--) return resolve();
        cursor.delete();
        cursor.continue();
      };
    });
  }
  await finished(tx);
}

async function cacheInfo() {
  return { count: await settled((await db()).transaction('tr').objectStore('tr').count()) };
}

async function cacheClear() {
  const tx = (await db()).transaction('tr', 'readwrite');
  tx.objectStore('tr').clear();
  await finished(tx);
  return { count: 0 };
}

// --- A site's own words (whole-page mode): store `terms`, rows { k: host \n who \n source, t }.
// `who` is the engine that translated the label the first time it was met on the site, or `me`
// for a translation the reader set right. The cache above forgets (it is trimmed, it can be
// emptied) and DeepSeek asked again says a tenth of all labels another way; these rows are
// never trimmed, so a site read every day keeps its words. ---

const ME = 'me';
const ASK = 'ask'; // what a review would change: { t: the better word, was, why, by: the engine whose word it is }
const MAX_TERMS = 4000; // learned ones a site and engine
const REVIEW_FROM = 30; // labels learned since the last review: then the next one is due
const REVIEW_MAX = 150; // labels a review reads at once
const termKey = (host, who, source) => `${host}\n${who}\n${source}`;
const termsOf = async (host, who, mode = 'readonly') => {
  const store = (await db()).transaction('terms', mode).objectStore('terms');
  return { store, rows: await settled(store.getAll(IDBKeyRange.bound(`${host}\n${who}\n`, `${host}\n${who}\n\uffff`))) };
};
const sourceOf = (row) => row.k.slice(row.k.indexOf('\n', row.k.indexOf('\n') + 1) + 1);
const word = (value, max) => (typeof value === 'string' && value.length <= max ? value.replace(/\s+/g, ' ').trim() : '');

// The words of the page's site: the reader's own, the engine's, and what a review would change
// and the reader has not yet said yes or no to. Asking for them is also when a review is begun,
// if enough labels have been learned since the last one.
async function siteTerms({ engine }, sender) {
  const host = hostOf(sender);
  if (!host || !ENGINES.includes(engine)) return { fixed: [], learned: [], asks: [] };
  const [mine, said, asked] = await Promise.all([termsOf(host, ME), termsOf(host, engine), termsOf(host, ASK)]);
  const own = new Set(mine.rows.map(sourceOf));
  const now = new Map(said.rows.map((row) => [sourceOf(row), row.t]));
  if (said.rows.filter((row) => !row.r && isLabel(sourceOf(row))).length >= REVIEW_FROM) review(host, engine).catch(() => {});
  return {
    fixed: mine.rows.map((row) => [sourceOf(row), row.t]),
    learned: [...now],
    // (only what still stands as it was reviewed, and the reader has not set right since)
    asks: asked.rows.filter((row) => row.by === engine && !own.has(sourceOf(row)) && now.get(sourceOf(row)) === row.was)
      .map((row) => ({ source: sourceOf(row), was: row.was, t: row.t, why: row.why })),
  };
}

// A label met for the first time and what the engine made of it: kept, unless the site has it already.
async function learn({ engine, terms }, sender) {
  const host = hostOf(sender);
  if (!host || !ENGINES.includes(engine) || !Array.isArray(terms) || terms.length > 80) return {};
  const { store, rows } = await termsOf(host, engine, 'readwrite');
  const known = new Set(rows.map((row) => row.k));
  let room = MAX_TERMS - rows.length;
  for (const pair of terms) {
    const source = word(pair?.[0], 80), t = word(pair?.[1], 200);
    const k = termKey(host, engine, source);
    if (!source || !t || known.has(k) || room-- <= 0) continue;
    known.add(k);
    store.put({ k, t });
  }
  await finished(store.transaction);
  return {};
}

// The reader's own translation for a text on this site; an empty one takes it back.
async function fix({ source, t }, sender) {
  const host = hostOf(sender);
  const key = word(source, 300);
  if (!host || !key || typeof t !== 'string') return { error: '请求无效' };
  const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
  const said = word(t, 600);
  if (said) store.put({ k: termKey(host, ME, key), t: said });
  else store.delete(termKey(host, ME, key));
  await finished(store.transaction);
  return {};
}

// For the settings page: how many words each site has, the reader's own counted apart.
async function termsInfo() {
  const rows = await settled((await db()).transaction('terms').objectStore('terms').getAllKeys());
  const sites = {};
  for (const k of rows) {
    const [host, who] = k.split('\n');
    sites[host] ||= { learned: 0, fixed: 0, asks: 0 };
    sites[host][who === ME ? 'fixed' : who === ASK ? 'asks' : 'learned']++;
  }
  return { sites };
}

// A site's learned words go (they are learned anew as the site is read); the reader's own stay.
async function termsClear({ host }) {
  if (typeof host !== 'string' || !host) return {};
  const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
  for (const k of await settled(store.getAllKeys(IDBKeyRange.bound(`${host}\n`, `${host}\n\uffff`)))) {
    if (k.split('\n')[1] !== ME) store.delete(k);
  }
  await finished(store.transaction);
  return {};
}


// --- A review of a site's learned words. An engine translates a label with nothing to go by,
// and the first answer is kept for good: Google's Build → 建造, Press → 按, Shipped → 发货 would stay
// for ever. So when a site has learned thirty labels since its last review, DeepSeek reads them
// as one list, thinking, and names the ones that are wrong. Nothing is changed by that: each is
// put to the reader on the page (content.js), who says yes or no. Measured on 82 labels Google
// had given vercel.com: 25 named with thinking (74 s, 10,800 tokens written), 19 without
// (2 s, 280 tokens); the six more were right, and a review runs once in a long while. Only the
// labels, their translations and the site's name are sent: no page's title, no sentence. ---

const reviewing = new Set(); // hosts being reviewed now
const tried = new Map(); // host → when a review was last begun: one that fails is not begun again at once

// A label: up to three words. Not every row is one: the reader can set a whole sentence right too, and content.js,
// which goes by the spaces, learns a short sentence in Japanese or Thai as if it were one word. There the words are counted.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
const wordsIn = (part) => (UNSPACED.test(part) ? [...segmenter.segment(part)].filter((one) => one.isWordLike).length : 1);
const isLabel = (source) => source.length <= 40 && source.split(' ').reduce((sum, part) => sum + wordsIn(part), 0) <= 3;

async function review(host, engine, force = false) {
  const { deepseekKey } = await chrome.storage.local.get({ deepseekKey: '' });
  if (!deepseekKey) return { error: '未填写 DeepSeek API Key', nokey: true };
  if (reviewing.has(host) || (!force && Date.now() - (tried.get(host) || 0) < 600000)) return { busy: true };
  reviewing.add(host);
  tried.set(host, Date.now());
  // (a worker with nothing happening for thirty seconds is put to sleep, and this takes a minute)
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  try {
    const [said, mine] = (await Promise.all([termsOf(host, engine), termsOf(host, ME)])).map(({ rows }) => rows.filter((row) => isLabel(sourceOf(row))));
    const fresh = said.filter((row) => !row.r).slice(0, REVIEW_MAX);
    if (!fresh.length) return { read: 0, found: 0 };
    const settledWords = [...mine, ...said.filter((row) => row.r)].slice(0, 150);
    const lines = (rows) => rows.map((row) => `${sourceOf(row)} => ${row.t}`).join('\n');
    const user = [
      `下面是网站 ${host} 界面上的短标签和它们现在的中文译法，每行一个，格式「原文 => 译法」（原文都写成了小写）。这些译法会长期固定用在这个网站上。`,
      '请只挑出确实有问题的：意思译错的（比如把界面用语按字面翻成了别的意思）、产品名或套餐名不该翻却翻了的、同一个概念前后译法不一致的。译得普通但没有错的不要挑。中文与英文、数字之间留一个半角空格是有意的排版（如「12 月 15 日」「使用 GitHub」），不要因为空格的有无提建议。',
      '每个问题一行，格式「原文 => 建议译法 | 一句话原因」，原文照抄；不该翻的，建议译法就写它本来的写法。没有问题就只输出「无」。不要输出别的内容。',
      ...(settledWords.length ? ['', '已经定下来的译法（不用核查，只用来保持一致）：', lines(settledWords)] : []),
      '', '待核查：', lines(fresh),
    ].join('\n');
    const reply = await deepseekFetch('/chat/completions', {
      model: MODEL, thinking: { type: 'enabled' }, max_tokens: 16000, stream: true,
      messages: [{ role: 'system', content: '你是网站中文化的审校。' }, { role: 'user', content: user }],
    }, AbortSignal.timeout(240000));
    if (reply.error) return reply;
    // The answer comes after the thinking; only the answer is read.
    let events = '';
    let answer = '';
    const reader = reply.res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      events += decoder.decode(value, { stream: true });
      const rows = events.split('\n');
      events = rows.pop();
      for (const row of rows) {
        if (!row.startsWith('data:') || row.includes('[DONE]')) continue;
        try { answer += JSON.parse(row.slice(5)).choices?.[0]?.delta?.content || ''; } catch {}
      }
    }
    if (!answer.trim()) return { error: 'DeepSeek 未返回核查结果' };
    const current = new Map(fresh.map((row) => [sourceOf(row), row.t]));
    const found = [];
    for (const line of answer.split('\n')) {
      const m = line.match(/^\s*[-•]?\s*(.+?)\s*=>\s*(.+?)\s*(?:[|｜]\s*(.*))?$/);
      const source = m && word(m[1], 80).toLowerCase();
      const better = m && word(m[2], 200);
      if (!source || !better || !current.has(source) || better === current.get(source)) continue;
      found.push({ k: termKey(host, ASK, source), t: better, was: current.get(source), why: word(m[3] || '', 200), by: engine });
    }
    const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
    for (const row of fresh) store.put({ ...row, r: 1 });
    for (const row of found) store.put(row);
    await finished(store.transaction);
    // Pages of the site that are open hear of it now; others when they next ask for the site's words.
    if (found.length) for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, { type: 'asks', host }).catch(() => {});
    return { read: fresh.length, found: found.length };
  } finally {
    clearInterval(awake);
    reviewing.delete(host);
  }
}

// The reader's yes or no to one thing a review would change. Yes makes it the reader's own word.
async function decide({ source, accept }, sender) {
  const host = hostOf(sender);
  const key = word(source, 80);
  if (!host || !key) return {};
  const store = (await db()).transaction('terms', 'readwrite').objectStore('terms');
  const row = await settled(store.get(termKey(host, ASK, key)));
  if (row) {
    store.delete(row.k);
    if (accept) store.put({ k: termKey(host, ME, key), t: row.t });
  }
  await finished(store.transaction);
  return {};
}

// The settings page's 核查: a site's unreviewed words now, however few.
async function reviewNow({ host }) {
  if (typeof host !== 'string' || !host) return {};
  const { engine } = await chrome.storage.local.get(DEFAULTS);
  return review(host, engine, true).catch((e) => ({ error: e?.name === 'TimeoutError' ? '核查超时，请稍后重试' : '核查请求失败，请检查网络' }));
}
