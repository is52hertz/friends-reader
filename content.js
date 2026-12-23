// Friends Reader — content script (isolated world, top frame). When switched on it finds the page's text
// blocks, asks background.js for their translations a screenful at a time and puts each one right
// after its block in a <dz-tr> element; switched off, it removes them all and the page is as before.
//
// A block ("unit") is a run of sibling nodes that sit on one line of text: text nodes and inline
// elements inside a block-level container, bounded by the container's block-level children. It is
// sent as an HTML fragment in which every inline element is `<span i=N>…</span>`: both engines
// keep those marks and move them to where the words went, and build() turns them back into copies
// of the page's own elements (links, bold…) or, for code, formulas and images, into the untouched
// originals' clones. Engine output is never parsed as HTML.
//
// The whole-page mode (整页中文) is the other way to switch a page on: there everything that is
// language is translated, menus and buttons too, and a translation is written into the page's own
// text nodes in place of the original, which is kept to put back. No element of the page is
// replaced or wrapped, so the site's own scripts go on finding what they made.
//
// On a page in neither mode, the hover key (Option, unless the settings page says otherwise) pressed
// and let go on its own translates the one block under the pointer, side by side; again takes it away.
//
// Whether or not the page is switched on, selecting text shows a small button; clicking it opens a
// card with the selection's translation.
//
// reader.html (our PDF reader) loads this file too: its paragraphs are translated like a page's.

(() => {
  if (window.top !== window || !(document.documentElement instanceof HTMLHtmlElement)) return;

  // What holds the page's content. The rules that go by a class, a label or a mark mean a piece of the page
  // by it; sites have the same names on what is round all of it ("has-breadcrumb" on <body> with Avada,
  // "toc-available" on <html> on Wikipedia), and there they say nothing about the text inside.
  const PAGE = 'html,body,main,[role="main"],:has(main,article,[role="main"],[role="feed"])';
  // Never walked into.
  const SKIP = [
    'script', 'style', 'noscript', 'template', 'textarea', 'input', 'select', 'option', 'button', 'pre', 'code', 'kbd',
    'samp', 'var', 'tt', 'svg', 'math', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'footer',
    'dz-tr', 'dz-ui', '[contenteditable=""]', '[contenteditable="true"]', '[contenteditable="plaintext-only"]',
    '[aria-hidden="true"]', '[role="banner"]',
    '[role="contentinfo"]', '[role="menu"]', '[role="menubar"]', '[role="toolbar"]', '[role="tablist"]',
    '[role="button"]', '[role="search"]', '[role="textbox"]',
    '.katex', '.MathJax', '.MathJax_Preview', 'mjx-container',
    // Friends Player's own UI on the video sites, where it leaves its address on <html>. Anywhere else `fp-`
    // is the site's own (fullPage.js has it on <html>, <body> and every section).
    'html[data-fp-base] [class^="fp-"]', 'html[data-fp-base] [class*=" fp-"]',
  ].join(',');
  // Navigation is walked into, but its entries are no sentences: there only a run of BLOCK_FROM.words
  // words under at most one link is translated (the announcement a site put in its <nav>; a row of
  // links adds up to as many words and is still a menu).
  const MENUS = 'nav,[role="navigation"]';
  // A table of contents, in a <nav> or not: its entries are translated as headings are, from one word up.
  const TOC = [
    '[class~="toc" i]', '[class*="toc-" i]', '[class*="-toc" i]', '[class*="_toc" i]', '[class*="TOC"]',
    '[class*="table-of-contents" i]', '[class*="tableofcontents" i]', '[id="toc" i]', '[id*="table-of-contents" i]',
    '[id*="tableofcontents" i]', '[aria-label*="table of contents" i]', '[aria-label*="on this page" i]',
  ].join(',');
  // A trail of breadcrumbs: never walked into either. (An article is none.)
  const TRAIL = '[class*="breadcrumb" i]:not(article),[aria-label*="breadcrumb" i]:not(article)';
  // (two paragraphs that say a sentence, links not counted, are no entries: they are a page that has no <main>)
  const isPage = (el) => {
    if (!wholes.has(el)) {
      const words = (part) => count(part.textContent, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}|\p{L}+/gu);
      const sentence = (p) => Array.prototype.reduce.call(p.querySelectorAll('a'), (left, link) => left - words(link), words(p)) >= BLOCK_FROM.words;
      wholes.set(el, el.matches(PAGE) || Array.prototype.filter.call(el.querySelectorAll('p'), sentence).length > 1);
    }
    return wholes.get(el);
  };
  const inToc = (el) => {
    const list = el.closest(TOC);
    return !!list && !isPage(list);
  };
  const isTrail = (el) => !!el && el.matches(TRAIL) && !isPage(el);
  // The page's own "do not translate". Honoured on a piece of the page, but not on a root that holds
  // the page's content: web apps put it there to keep Chrome's translator, which rewrites text
  // nodes, away from their framework, and we add an element instead.
  const NO = '.notranslate,[translate="no"]';
  // (in whole-page mode a root is told by its size: an app has no <main> to go by)
  const wide = (el) => {
    const box = el.getBoundingClientRect();
    return box.width * box.height > innerWidth * innerHeight / 3;
  };
  const marked = (el) => el.matches(NO) && !el.matches('html,body') && (full ? !wide(el) : !el.matches(PAGE));
  // Inline elements that stay as they are inside a translated sentence (their clone goes into the translation).
  const KEEP = 'code,kbd,samp,var,tt,sub,sup,img,picture,math,br,wbr,.katex,.MathJax,mjx-container,.notranslate,[translate="no"]';
  // Inline elements that are no part of the sentence at all.
  const DROP = 'svg,button,input,select,textarea,canvas,video,audio,iframe,object,embed,script,style,template,noscript,[aria-hidden="true"],dz-tr,dz-ui';
  // An "inline" element holding one of these, laid out as a block, is a container and not part of a
  // run. (Laid out inline they are part of the line: some sites build sentences out of <div>s.)
  const BLOCKS = 'address,article,aside,blockquote,dd,details,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,summary,table,ul';
  const HEADINGS = 'h1,h2,h3,h4,h5,h6';

  // Per-site additions: `skip` joins SKIP, `only` limits translation to what is inside it.
  const SITES = {
    // (`keep` and `plain` are for whole-page mode: what stays as it is there, and that this
    // site's links are words even when a link says what its address ends in)
    'news.ycombinator.com': { skip: '.subtext,.comhead,.reply,.navs,.pagetop,.yclinks,.morelink,.hnmore,.subline', plain: true },
    'arxiv.org': { skip: '.ltx_bibliography,.ltx_authors,.ltx_dates,.ltx_role_affiliation,.ltx_page_footer,.ltx_page_header' },
    // An app more than a page: only what people wrote (READMEs, issues, comments, titles, the About line).
    'github.com': {
      only: '.markdown-body,h1:has(.markdown-title),.BorderGrid .f4.my-3',
      // Branches, languages, people: names, and nothing in their markup says so.
      keep: '[class*="RefSelector"],.branch-name,.commit-ref,a[href*="/search?l="],.user-mention,.author,[data-hovercard-type="user"],[data-hovercard-type="organization"],.repo-language-color + span,[itemprop="programmingLanguage"]',
    },
  };
  const site = SITES[location.hostname] || SITES[location.hostname.replace(/^www\./, '')] || {};
  const skipSelector = site.skip ? `${SKIP},${site.skip}` : SKIP;

  // Whole-page mode. Never walked into there: code and formulas, what the reader types, other
  // programs' parts. Menus, buttons, footers and the like are, unlike above.
  const FULL_SKIP = [
    'script', 'style', 'noscript', 'template', 'textarea', 'input', 'pre', 'code', 'kbd', 'samp', 'var', 'tt', 'svg',
    'math', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'dz-tr', 'dz-ui', '[contenteditable=""]',
    '[contenteditable="true"]', '[contenteditable="plaintext-only"]', '[role="textbox"]',
    '.katex', '.MathJax', '.MathJax_Preview', 'mjx-container', 'html[data-fp-base] [class^="fp-"]', 'html[data-fp-base] [class*=" fp-"]',
    // (its words are drawn in its shadow root, in the language of its `lang`: see dates())
    'relative-time',
  ].join(',');
  const fullSkip = site.keep ? `${FULL_SKIP},${site.keep}` : FULL_SKIP;
  // Inline elements that are no part of a sentence there.
  const FULL_DROP = 'svg,input,textarea,select,canvas,video,audio,iframe,object,embed,script,style,template,noscript,dz-tr,dz-ui';
  // What is written in a field and is the site's, not the reader's.
  const FIELDS = 'input[placeholder],textarea[placeholder],input[type="submit" i][value],input[type="button" i][value],input[type="reset" i][value]';
  // The words every site uses, and a site's own, with the translation a Chinese site would use
  // (labels.js): no engine is asked for these.
  const WORDS = globalThis.DZ_LABELS || { common: {}, sites: {} };
  const siteWords = WORDS.sites[location.hostname] || WORDS.sites[location.hostname.replace(/^www\./, '')] || {};

  // Names of languages, as each calls itself and in English. A language picker lists them (OpenAI's
  // help centre: "shqip / Albanian", "español España / Spanish Spain"), and translated they are no
  // use: the reader looks for their own language under its own name.
  const ENDONYMS = new Set('english|deutsch|español|français|italiano|português|nederlands|polski|русский|українська|türkçe|日本語|한국어|中文|简体中文|繁體中文|繁体中文|العربية|עברית|हिन्दी|বাংলা|ไทย|tiếng việt|bahasa indonesia|bahasa melayu|svenska|norsk|norsk bokmål|dansk|suomi|čeština|slovenčina|magyar|română|ελληνικά|български|српски|srpski|hrvatski|bosanski|slovenščina|eesti|latviešu|lietuvių|shqip|català|euskara|galego|filipino|kiswahili|தமிழ்|తెలుగు|मराठी|ગુજરાતી|ಕನ್ನಡ|മലയാളം|ਪੰਜਾਬੀ|اردو|فارسی|հայերեն|ქართული|azərbaycan|қазақ тілі|монгол|မြန်မာ|ខ្មែរ|ລາວ|नेपाली|සිංහල|አማርኛ|íslenska|gaeilge|cymraeg|malti|македонски|беларуская|oʻzbek|o\'zbek|afrikaans|isizulu|yorùbá'.split('|'));
  const EXONYMS = new Set(('english german spanish french italian portuguese dutch polish russian ukrainian turkish japanese korean chinese arabic hebrew hindi bengali bangla '
    + 'thai vietnamese indonesian malay swedish norwegian danish finnish czech slovak hungarian romanian greek bulgarian serbian croatian bosnian slovenian estonian latvian '
    + 'lithuanian albanian catalan basque galician filipino tagalog swahili tamil telugu marathi gujarati kannada malayalam punjabi urdu persian farsi armenian georgian '
    + 'azerbaijani kazakh mongolian burmese khmer lao nepali sinhala amharic icelandic irish welsh maltese macedonian belarusian uzbek afrikaans zulu yoruba hausa igbo somali').split(' '));
  // (a region after it, in brackets or not, is part of the name: "Português (Brasil)", "Chinese Simplified")
  const tongue = (text) => text.toLowerCase().replace(/[（(].*?[)）]/g, ' ').replace(/\s+/g, ' ').trim();
  const LANGUAGE_WORDS = new Set(['simplified', 'traditional', 'brasil', 'brazil', 'portugal', 'españa', 'spain', 'latinoamérica', 'latin', 'america', 'mexico', 'méxico', 'uk', 'us', 'canada', 'canadá', 'taiwan', 'hong', 'kong', '简体', '繁體', '繁体']);
  function languageName(text) {
    const words = tongue(text);
    if (!words || words.length > 40) return '';
    // (without the words that say which variety: "Chinese Simplified", "español España")
    const name = words.split(' ').filter((word) => !LANGUAGE_WORDS.has(word)).join(' ');
    return ENDONYMS.has(name) ? 'own' : EXONYMS.has(name) ? 'english' : '';
  }
  // A list of four or more whose entries mostly begin with a language's name.
  const PICKERS = '[role="listbox"],[role="menu"],[role="list"],ul,ol,select,datalist';
  const pickers = new WeakMap();
  function picker(el) {
    if (!el.matches(PICKERS)) return false;
    if (pickers.has(el)) return pickers.get(el);
    const items = Array.prototype.filter.call(el.children, (child) => child.textContent.trim());
    let named = 0;
    for (const item of items) {
      const first = document.createTreeWalker(item, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) }).nextNode();
      if (first && languageName(first.nodeValue)) named++;
    }
    const is = items.length >= 4 && named >= items.length * 0.6;
    pickers.set(el, is);
    return is;
  }

  // Whole blocks that are no sentence: an address, a path, a time.
  const NOT_TEXT = [
    /^(https?:\/\/|www\.)\S+$/i,
    /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/,
    /^[~.]?\/?[\w.@-]+(\/[\w.@-]+)+\/?$/,
    /^(about\s+)?\d+\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?|mo|months?|y|yrs?|years?)(\s+ago)?$/i,
  ];

  // Google answers forty blocks as fast as one, so its requests are big. DeepSeek writes its answer
  // out, and six short answers written side by side are done in half the time of one long one.
  const LIMITS = { google: { items: 40, chars: 9000, parallel: 3 }, deepseek: { items: 6, chars: 1300, parallel: 6 } };
  // Whole-page mode sends labels by the dozen: a few words each, and DeepSeek writes thirty of them
  // as fast as six paragraphs (the limit in characters is the same, so paragraphs still go six at a time).
  // One block asked for with the hover key: the reader points at it, so what it stands in (a menu, a
  // footer, a button) and how short it is do not matter.
  const HOVER_SKIP = FULL_SKIP;
  const BUTTONS = 'button,[role="button"]';
  const BUTTON_FIELDS = 'input[type="submit" i],input[type="button" i],input[type="reset" i]';
  const BUTTON_CHARS = 60; // with more words than this in it, it is a card one can click, and its text is text
  const FULL_LIMITS = { google: LIMITS.google, deepseek: { items: 30, chars: 1300, parallel: 6 } };
  const MAX_UNIT_CHARS = 7000;
  // A block this long gets its translation on a line of its own; a shorter one's follows it on the same line.
  const BLOCK_FROM = { words: 6, chars: 40 };
  // A number cut short with a letter: 51.9k, 3.2M, 1B.
  const SHORT_NUMBER = /\d[\d.,]*[kKMB]\b/g;

  const OWN = location.origin === new URL(chrome.runtime.getURL('')).origin; // one of the extension's own pages: no site to remember

  let on = false;
  let full = false; // on, and in whole-page mode
  let pending = false; // whole-page mode is to start once the page has settled
  let run = 0; // bumped at every start and stop: answers of an older run are dropped
  let engine = 'google';
  let style = 'muted';
  let units = new Set();
  let unitOf = new WeakMap(); // a unit's first node (whole-page mode: any node of its run) → the unit
  let byContainer = new WeakMap(); // container → Set of its units
  let queue = [];
  let flying = 0;
  let pumpTimer = 0;
  let scanTimer = 0;
  const dirty = new Set();
  let styles = new Map(); // computed styles, for one scan
  let wholes = new Map(); // element with a contents list's or breadcrumbs' name → whether it holds the whole page, for one scan (looked up for every block)
  let aimed = null; // the text node the hover key was pressed over, while its block is being found
  let way = 'after'; // where that block's translation goes: 'after' it, in a box that floats by it ('float'), or in its place ('replace')
  let pressed = null; // the button it is the label of, if it is one
  let warned = false; // one toast per run, not one per failed batch
  let glossary = ''; // the page's terms for DeepSeek, once they have come
  let held = false; // no request goes out yet: the PDF reader is waiting for the terms
  const ports = new Set(); // the requests under way
  // Whole-page mode:
  let memo = new Map(); // a block's HTML → its translation, on this page: a label standing in forty places is asked for once
  let waiting = new Map(); // a block's HTML → the blocks with the same words, waiting for the one that was sent
  let fieldOf = new WeakMap(); // a field → the unit of its placeholder or value
  let ownerOf = new WeakMap(); // a text node we wrote into, or made → its unit
  const dated = new Set(); // the date elements we gave a language
  let churn = new WeakMap(); // container → how often the site changed a translated run in it of late
  let restless = new WeakSet(); // containers whose words the site keeps changing: left as they are
  // The site's own words, kept by background.js for good: what the reader set right, and what
  // the engine made of each label the first time it was met here.
  let fixed = new Map();
  let learned = new Map();
  let fresh = []; // labels learned just now, on their way to background.js
  let freshTimer = 0;
  let asks = []; // what a review would change on this site and the reader has not answered: { source, was, t, why }

  const send = (message) => chrome.runtime.sendMessage(message).catch(() => ({ error: '扩展已更新，请刷新页面后重试', stale: true }));

  const css = (el) => {
    let value = styles.get(el);
    if (!value) styles.set(el, value = getComputedStyle(el));
    return value;
  };
  const mono = (el) => /mono|courier|consolas|menlo|monaco/i.test(css(el).fontFamily.split(',')[0]);
  // Part of a line of text: anything not laid out as a block and holding no block. That takes in
  // `math` (MathML's own display) and hidden elements, which must not cut a sentence in two.
  const BLOCKISH = /^(block|flex|grid|table|list-item|flow-root|-webkit-box)/;
  const inline = (el) => !BLOCKISH.test(css(el).display)
    && !Array.prototype.some.call(el.querySelectorAll(BLOCKS), (inner) => BLOCKISH.test(css(inner).display));
  const blank = (node) => node.nodeType === Node.TEXT_NODE && !node.nodeValue.trim();
  const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const clip = (text, max) => (text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, '') : text);
  const count = (text, re) => (text.match(re) || []).length;
  const skipping = () => (full ? fullSkip : aimed ? HOVER_SKIP : skipSelector);
  // An icon drawn with a font: its "text" (`home`, `arrow_back`) is the icon's name and must stay.
  const iconFont = (own) => /icon|symbol|awesome|glyph|icomoon|fontello/i.test(own.fontFamily.split(',')[0]);

  // --- Finding the units ---

  function walk(container) {
    if (container.matches(skipping()) || (!full && !aimed && isTrail(container)) || marked(container) || (mono(container) && /^pre/.test(css(container).whiteSpace))) return;
    if (full && iconFont(css(container))) return;
    // A language picker, as a whole.
    if (full && picker(container)) return;
    let nodes = [];
    const flush = () => {
      if (nodes.length && (!aimed || nodes.some((node) => node.contains(aimed)))) unit(container, nodes);
      nodes = [];
    };
    // (a copy: whole-page mode may put a text node of its own among them on the way)
    for (const child of [...container.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) {
        nodes.push(child);
      } else if (child.nodeType !== Node.ELEMENT_NODE) {
        continue;
      } else if (child.localName === 'dz-tr' || child.localName === 'dz-ui') {
        flush();
      } else if (full && child.localName === 'select') {
        // No part of a sentence, but its choices are words.
        flush();
        walk(child);
      } else if (child.localName === 'br') {
        // Two line breaks in a row end a paragraph; a single one stays inside it.
        let next = child.nextSibling;
        while (next && blank(next)) next = next.nextSibling;
        if (next?.localName === 'br' || nodes.every(blank)) flush();
        else nodes.push(child);
      } else if (inline(child)) {
        nodes.push(child);
      } else {
        flush();
        if (!aimed) walk(child);
      }
    }
    flush();
  }

  function unit(container, nodes) {
    const edge = (node) => blank(node) || node.localName === 'br';
    while (nodes.length && edge(nodes[0])) nodes.shift();
    while (nodes.length && edge(nodes.at(-1))) nodes.pop();
    if (!nodes.length) return;
    if (full) return whole(container, nodes);
    if (aimed && way === 'replace') return instead(container, nodes);
    if (container.closest(MENUS) || inToc(container)) {
      // An entry that is one link: its translation goes inside the link, where it takes the entry's
      // own look (a menu's and a contents list's rules are written for `li > a`, and a copy of
      // the link put after it comes out as a bare blue link).
      const solid = nodes.filter((node) => !blank(node) && !(node.nodeType === Node.ELEMENT_NODE && css(node).display === 'none'));
      if (solid.length === 1 && solid[0].localName === 'a' && container.localName !== 'a') return walk(solid[0]);
      const links = (node) => (node.nodeType === Node.ELEMENT_NODE ? node.matches('a') + node.querySelectorAll('a').length : 0);
      if (!inToc(container) && nodes.reduce((sum, node) => sum + links(node), 0) > 1) return;
    }
    const item = serialize(container, nodes);
    if (!item) return;
    if (aimed && way === 'float') {
      const range = document.createRange();
      range.setStartBefore(nodes[0]);
      range.setEndAfter(nodes.at(-1));
      return void float(pressed || container, pressed || range, item, above(container));
    }

    const first = nodes[0];
    const old = unitOf.get(first);
    if (old) {
      if (old.html === item.html && (!old.out || old.out.isConnected)) return;
      forget(old);
    }
    // A translation already standing after this run (the site redrew its text): keep it if it still fits.
    let after = nodes.at(-1).nextSibling;
    while (after && blank(after)) after = after.nextSibling;
    if (after?.localName === 'dz-tr') {
      const same = after.dzHtml === item.html && after.dzDone;
      if (same && !aimed) return;
      after.remove();
      if (same) return; // (the hover key on a block the site has redrawn: its translation goes)
    }

    const display = css(container).display;
    const made = {
      container, first, last: nodes.at(-1), ...item, state: 'new', out: null, menu: !!container.closest(MENUS),
      button: !!(aimed && pressed),
      block: !(aimed && pressed) && !/flex|grid/.test(display) && (container.matches(HEADINGS) || item.size >= BLOCK_FROM.words || item.plain.length >= BLOCK_FROM.chars),
      nowrap: css(container).whiteSpace === 'nowrap',
    };
    units.add(made);
    unitOf.set(first, made);
    if (!byContainer.has(container)) byContainer.set(container, new Set());
    byContainer.get(container).add(made);
    if (!aimed) return watch(container);
    made.words = wordsOf(made);
    made.before = above(container);
    const known = fromLists(item, container);
    if (known == null) return enqueue(made);
    stand(made);
    fill(made, known);
  }

  // The hover key with the block's own words to be replaced: whole-page mode's way, for one run.
  function instead(container, nodes) {
    const { item } = outline(container, nodes);
    if (!item) return;
    const made = replacing(container, nodes, item);
    made.button = !!pressed;
    made.words = wordsOf(made);
    made.before = above(container);
    const known = fromLists(item, container);
    if (known == null) enqueue(made);
    else swap(made, known);
  }

  // The run as an HTML fragment for the engines, the elements its marks stand for, and its plain
  // text. Nothing when the run is not worth translating.
  function serialize(container, nodes) {
    const map = []; // map[N - 1]: { el, keep } for `<span i=N>`, { nl } for a line break in pre-wrapped text
    const pre = /^(pre|break-spaces)/.test(css(container).whiteSpace);
    let plain = '';

    const text = (value) => {
      plain += value;
      if (!pre) return esc(value.replace(/\s+/g, ' '));
      return value.split(/(\n+)/).map((part) => (part.startsWith('\n')
        ? `<span i=${map.push({ nl: part.length > 1 ? '\n\n' : '\n' })}></span>`
        : esc(part.replace(/\s+/g, ' ')))).join('');
    };
    const one = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return { html: text(node.nodeValue) };
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(DROP)) return { html: '' };
      const own = css(node);
      if (own.display === 'none' || /absolute|fixed/.test(own.position)) return { html: '' };
      if (node.matches(KEEP) || (mono(node) && !mono(container))) {
        const shown = node.localName === 'br' ? '' : esc(clip(node.textContent.replace(/\s+/g, ' ').trim(), 80));
        return { html: `<span i=${map.push({ el: node, keep: true })}>${shown}</span>` };
      }
      // What is never walked into is no part of a sentence either (a site's byline inside a table cell).
      if (node.matches(skipSelector) || isTrail(node)) return { html: '' };
      const n = map.push({ el: node });
      const before = plain.length;
      const inner = Array.from(node.childNodes, (child) => one(child).html).join('');
      if (!inner.trim()) {
        map[n - 1] = null;
        return { html: '' };
      }
      // A link or span holding only a mark (¶, #, ↗): dropped at a run's edge, kept as it is inside.
      const symbol = !/[\p{L}\p{N}]/u.test(plain.slice(before)) && !inner.includes('<span');
      if (symbol) {
        plain = plain.slice(0, before);
        map[n - 1] = { el: node, keep: true };
        return { html: `<span i=${n}></span>`, symbol };
      }
      // A bare <span> or <font> carries no look: its text needs no mark.
      if ((node.localName === 'span' || node.localName === 'font') && !node.attributes.length) {
        map[n - 1] = null;
        return { html: inner };
      }
      return { html: `<span i=${n}>${inner}</span>` };
    };

    const parts = nodes.map(one);
    // (a heading laid out as part of a line, in a box of its own, is a heading all the same: Wikipedia's sections.
    // Not a hidden one, which is no part of what is translated)
    const heading = nodes.find((node, i) => node.nodeType === Node.ELEMENT_NODE && node.matches(HEADINGS) && parts[i].html.trim());
    while (parts.length && (parts[0].symbol || !parts[0].html.trim())) parts.shift();
    while (parts.length && (parts.at(-1).symbol || !parts.at(-1).html.trim())) parts.pop();
    const html = parts.map((part) => part.html).join('').replace(/ {2,}/g, ' ').trim();
    plain = plain.replace(/\s+/g, ' ').trim();
    const size = html && html.length <= MAX_UNIT_CHARS ? measure(plain, heading || container) : 0;
    return size ? { html, plain, map, size } : null;
  }

  // How much there is to translate, in words; 0 when the run is not worth it.
  function measure(plain, container) {
    if (!/\p{L}/u.test(plain) || NOT_TEXT.some((re, i) => !(full && i === 3) && re.test(plain))) return 0; // (a time is words in whole-page mode: 3 天前)
    const han = count(plain, /\p{Script=Han}/gu);
    const kana = count(plain, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
    const hangul = count(plain, /\p{Script=Hangul}/gu);
    // Words written with spaces between them, numbers alone not counted.
    const words = count(plain.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' '), /[\p{L}\p{N}]*\p{L}[\p{L}\p{N}]*/gu);
    if (han && kana * 5 < han && han >= words) return 0; // already Chinese
    const size = words + (han + kana + hangul) / 2;
    const least = full || aimed || container.matches(HEADINGS) || inToc(container) ? 1 : container.closest(MENUS) ? BLOCK_FROM.words : 3;
    return size >= least ? size : 0;
  }

  function forget(old) {
    old.out?.remove();
    units.delete(old);
    // (or the run, met again with the same words, would be taken for one that is still looked after)
    for (const node of [old.first, old.start, ...(old.nodes || [])]) if (node && unitOf.get(node) === old) unitOf.delete(node);
    byContainer.get(old.container)?.delete(old);
    const at = queue.indexOf(old);
    if (at < 0) return;
    // (others with the same words may be waiting for the answer to this one: the first of them is sent instead)
    const [next, ...others] = old.full ? (waiting.get(old.html) || []).filter((one) => units.has(one)) : [];
    queue.splice(at, 1, ...(next ? [next] : []));
    if (next) waiting.set(old.html, others);
    else if (old.full) waiting.delete(old.html);
  }

  // --- Whole-page mode: finding what to translate ---

  // A link whose words are the end of its own address names something (a file, a repository, a
  // tag, a person): 'path' when they are the last part of its path or the last two, 'query' when
  // they are a value in its query.
  function slug(link, text) {
    let url;
    try { url = new URL(link.getAttribute('href'), location.href); } catch { return ''; }
    const parts = url.pathname.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    if (parts.at(-1) === text || (parts.length > 1 && parts.slice(-2).join('/') === text)) return 'path';
    // (not in a parameter that says where the click came from: GitHub's Sign up link carries `ref_cta=Sign+up`)
    for (const [key, value] of url.searchParams) if (value === text && !/^(utm_|ref|src$|source|cta|campaign|from$|referr|origin|trk|track)/i.test(key)) return 'query';
    return '';
  }
  // (`plain`: on this site a link that says what its path ends in is a word all the same)
  const names = (link, text) => {
    const kind = slug(link, text);
    return kind === 'query' || (kind === 'path' && !site.plain);
  };

  // One word written like a name or a piece of code and not like a word of the language:
  // README.md, node_modules, flow-typed, b8346a2, useState, GitHub, @dan, #1234, 51.9k.
  function ident(text) {
    const word = text.replace(/[.:,;!?…]+$/, '');
    if (!word || /\s/.test(word)) return false;
    return /^[@#$~.]/.test(word) || /_/.test(word) || /[\p{L}\p{N}][./\\@=:#~+][\p{L}\p{N}]/u.test(word)
      || (/-/.test(word) && (word === word.toLowerCase() || word === word.toUpperCase()))
      || (/\p{L}/u.test(word) && /\d/.test(word)) || /\p{Ll}\p{Lu}/u.test(word);
  }

  // A label's translation from the word lists (labels.js), or null. A count before the words and
  // a colon or dots after them are carried over: "21,881 Commits", "Name:", "Loading...".
  // The words as the lists are keyed: lower case, without a colon or dots at the end.
  const TAIL = /(\.\.\.|[:：…])$/;
  const keyOf = (plain) => plain.replace(TAIL, '').trim().toLowerCase();
  // In this order: the reader's own word for it on this site, the built-in lists, what an
  // engine said the first time the label was met on this site.
  const listed = (key) => fixed.get(key) ?? (Object.hasOwn(siteWords, key) ? siteWords[key] : Object.hasOwn(WORDS.common, key) ? WORDS.common[key] : learned.get(key) ?? null);
  // A word whose sense is where it stands. New on a button or a link is 新建 (GitHub's New, a
  // tool's New project); New on a tab is 最新 (a feed sorted by date); New anywhere else is a
  // badge beside something that has just come out, 新 (OpenAI's platform
  // has one beside its newest model). Google alone says 新的 for all three.
  // Words the reader set right or a site's own list says are not second-guessed.
  const SENSES = { new: { tab: '最新', act: '新建', mark: '新' } };
  function sense(key, el) {
    if (!el || !Object.hasOwn(SENSES, key) || fixed.has(key) || Object.hasOwn(siteWords, key)) return null;
    const at = el.nodeType === Node.ELEMENT_NODE ? el : el.parentElement;
    if (at?.closest('[role="tab"],[role="tablist"] a,[role="tablist"] button')) return SENSES[key].tab;
    // (a button that is the word, give or take an icon or a count; not a whole card that is one
    // link, a model's name and its description with the badge among them)
    const act = at?.closest('a[href],button,[role="button"],[role="menuitem"],[role="option"],summary,label');
    if (act && act.textContent.replace(/\s+/g, ' ').trim().length <= key.length + 16) return SENSES[key].act;
    return SENSES[key].mark;
  }
  function label(plain, el) {
    const tail = TAIL.exec(plain)?.[0] || '';
    const core = (tail ? plain.slice(0, -tail.length) : plain).trim();
    const find = (key) => sense(key, el) ?? listed(key);
    let hit = find(core.toLowerCase());
    if (hit == null) {
      const counted = /^([\d.,]+[kKmMbB]?\+?)\s+(.+)$/.exec(core);
      const pattern = counted && find(`{n} ${counted[2].toLowerCase()}`);
      if (pattern) hit = pattern.replace('{n}', counted[1]);
    }
    return hit == null ? null : hit + (tail === ':' ? '：' : tail === '...' ? '…' : tail);
  }

  // A label an engine has just translated for the first time on this site is the site's word for
  // it from now on: the same label elsewhere, in another case or with a count beside it, gets the
  // same word without asking, on this page and on every later one. (An answer that leaves the
  // label as it is counts too: `AI Gateway` stays `AI Gateway`.)
  function learn(found, translated) {
    if (!found.bare || found.numbers?.size || !found.key || found.key.length > 40 || found.key.split(' ').length > 3 || listed(found.key) != null) return;
    const said = textOf(parse(translated)).replace(/\s+/g, ' ').trim().replace(TAIL.test(found.plain) ? TAIL : /$^/, '').trim();
    if (!said || said.length > 80) return;
    learned.set(found.key, said);
    fresh.push([found.key, said]);
    clearTimeout(freshTimer);
    // (in pieces: background.js takes eighty at a time and a page can bring more at once)
    freshTimer = setTimeout(() => {
      while (fresh.length) send({ type: 'learn', engine, terms: fresh.splice(0, 60) });
    }, 400);
    // The same label written another way on this very page (another case, a count beside it) went
    // to the engine on its own before this answer was there: it takes the word now.
    for (const other of [...units]) {
      if (other === found || other.key !== found.key || other.html === found.html) continue;
      revert(other);
      forget(other);
      if (other.attr) fieldOf.delete(other.container);
      again(other.attr ? other.container.parentElement || document.body : other.container);
    }
  }

  // The site's words that stand in these blocks, for DeepSeek to follow inside sentences:
  // `source => translation` a line, the longest first, forty at most.
  function termsFor(batch) {
    const text = ` ${batch.map((sent) => sent.plain).join(' \n ').toLowerCase()} `;
    const found = [];
    const look = (key, said) => {
      if (key.length < 4 || key.includes('{n}') || !text.includes(key)) return;
      const at = text.indexOf(key);
      if (/[\p{L}\p{N}]/u.test(text[at - 1]) || /[\p{L}\p{N}]/u.test(text[at + key.length])) return; // inside another word
      if (batch.some((sent) => sent.key === key)) return; // the label itself: nothing to follow
      found.push([key, said]);
    };
    for (const [key, said] of fixed) look(key, said);
    for (const [key, said] of Object.entries(siteWords)) if (!fixed.has(key)) look(key, said);
    for (const [key, said] of learned) if (!fixed.has(key)) look(key, said);
    return found.sort((a, b) => b[0].length - a[0].length).slice(0, 40).map(([key, said]) => `- ${key} => ${said}`).join('\n');
  }

  // A run for whole-page mode: the same fragment as serialize() makes, and with it where each
  // piece of the answer is to go: the run as levels, each level the children of one element in
  // the page's order — its text nodes, and the elements that got a mark. `apart`: elements in the
  // run that are no part of its sentence and are looked at on their own.
  function outline(container, nodes) {
    const map = []; // map[N - 1]: the entry of `<span i=N>`, null once the mark was not needed
    const owned = []; // every text node whose words are in the fragment
    const apart = [];
    let plain = '';
    // A short number (51.9k, 3.2M) gets a mark of its own, though it is no element: an engine
    // leaves what is in a mark alone, and left to itself may make 51.9万 of 51.9k.
    const words = (node) => {
      owned.push(node);
      plain += node.nodeValue;
      return esc(node.nodeValue.replace(/\s+/g, ' ')).replace(SHORT_NUMBER, (number) => `<span i=${map.push({ number })}>${number}</span>`);
    };
    const level = (parent, children) => {
      const entries = []; // { text: node } | { n, el, keep } | { n, el, below: level }
      let html = '';
      for (const node of children) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (blank(node)) {
            html += ' ';
          } else {
            entries.push({ text: node });
            html += words(node);
          }
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || node.matches(FULL_DROP)) continue;
        const own = css(node);
        if (iconFont(own)) continue;
        // Out of the line (a tooltip, a badge in a corner) or not shown.
        if (own.display === 'none' || /absolute|fixed/.test(own.position)) {
          apart.push(node);
          continue;
        }
        const inside = node.textContent.replace(/\s+/g, ' ').trim();
        const kept = node.matches(KEEP);
        if (!inside && !kept) continue; // an icon, a spacer: it stays where it is
        // Code, a formula, an image; a number or a sign; a name: it has its place in the sentence
        // and the engine says where, but nothing inside it is touched.
        if (kept || node.matches(fullSkip) || (mono(node) && !mono(container)) || !/\p{L}/u.test(inside)
          || ident(inside) || (node.localName === 'a' && node.hasAttribute('href') && names(node, inside))) {
          const entry = { el: node, keep: true };
          entry.n = map.push(entry);
          entries.push(entry);
          html += `<span i=${entry.n}>${node.localName === 'br' ? '' : esc(clip(inside, 80))}</span>`;
          continue;
        }
        // A bare <span> or <font> around words alone carries no look: its words are the level's.
        if ((node.localName === 'span' || node.localName === 'font') && !node.attributes.length
          && Array.prototype.every.call(node.childNodes, (child) => child.nodeType === Node.TEXT_NODE)) {
          for (const child of node.childNodes) {
            if (blank(child)) {
              html += ' ';
            } else {
              entries.push({ text: child });
              html += words(child);
            }
          }
          continue;
        }
        const entry = { el: node };
        entry.n = map.push(entry);
        entry.below = level(node, node.childNodes);
        if (!entry.below.html.trim()) {
          map[entry.n - 1] = null;
          continue;
        }
        entries.push(entry);
        html += `<span i=${entry.n}>${entry.below.html}</span>`;
      }
      // An element that is all there is on its level needs no mark: the level is its own.
      if (entries.length === 1 && entries[0].below) {
        map[entries[0].n - 1] = null;
        return entries[0].below;
      }
      return { parent, entries, html };
    };
    const tree = level(container, nodes);
    const html = tree.html.replace(/ {2,}/g, ' ').trim();
    plain = plain.replace(/\s+/g, ' ').trim();
    const size = html && html.length <= MAX_UNIT_CHARS ? measure(plain, container) : 0;
    const numbers = new Map(map.flatMap((entry, i) => (entry?.number ? [[i + 1, entry.number]] : [])));
    return { apart, item: size ? { html, plain, size, tree, owned, numbers, bare: !map.some((entry) => entry && !entry.number) } : null };
  }

  function whole(container, nodes) {
    const first = nodes[0];
    // What the run was taken for before, by any of its nodes: the first may be one the site has just put there.
    const olds = [...new Set(nodes.map((node) => unitOf.get(node)).filter(Boolean))];
    if (olds.some((one) => one.state === 'done')) {
      // (another icon or number in front of the words: they stay as they are)
      const [old] = olds;
      if (olds.length === 1 && nodes.length === old.count && nodes.at(-1) === old.end && (unitOf.get(first) === old || !/\p{L}/u.test(first.textContent))) return;
      // The site put something into a translated run or took something out of it: back to what
      // the page says now, and looked at anew.
      restive(container);
      for (const one of olds) {
        revert(one);
        forget(one);
        again(one.container); // (another one than this, when the site has moved a node here from there)
      }
      again(container);
      return;
    }
    // (not answered yet, and the run begins before it now)
    for (const one of olds) {
      if (one.first === first) continue;
      forget(one);
      if (one.container !== container) again(one.container);
    }
    const old = unitOf.get(first);
    if (restless.has(container)) return;
    // A run with no words of its own between its elements is a row of labels: each on its own.
    if (!nodes.some((node) => node.nodeType === Node.TEXT_NODE && /\p{L}/u.test(node.nodeValue))) {
      if (old) forget(old);
      for (const node of nodes) if (node.nodeType === Node.ELEMENT_NODE && node.localName !== 'br') walk(node);
      return;
    }
    const { apart, item } = outline(container, nodes);
    for (const el of apart) walk(el);
    if (old) {
      if (item && old.html === item.html) return;
      forget(old);
    }
    if (!item) return;
    if (item.bare) {
      // One piece of text. A name stays as it is; a label the word lists know gets their word.
      const link = container.closest('a[href]');
      if (link && link.textContent.replace(/\s+/g, ' ').trim() === item.plain && names(link, item.plain)) return;
      // A language under its own name (the button that says English, the page in Deutsch), and a
      // link to the page in another language.
      if (languageName(item.plain) === 'own' || container.closest('a[hreflang]')) return;
      // Lower-case words set in a monospaced face on a page that is not: the site's way of saying
      // "type this" (Vercel's search suggests `span`, `environment:`, `trace.id:` in such chips;
      // 环境: is no field its search knows). (Not GitHub's menu headings, Platform, Build & Ship,
      // set in a monospaced face for the look: they are capitalised.)
      if (mono(container) && !mono(document.body) && item.plain === item.plain.toLowerCase()) return;
      if (label(item.plain, container) == null && ident(item.plain)) return;
    }
    const known = fromLists(item, container);
    const made = replacing(container, nodes, item);
    if (known != null) return swap(made, known);
    if (memo.has(item.html)) return swap(made, memo.get(item.html));
    // (a choice in a closed <select> has no box to come into view: asked for at once)
    if (container.localName === 'option') return enqueue(made);
    watch(container);
  }

  // A label with a count or the like beside it ("Fork 51.9k", "1201 Branches").
  const loneLabel = (item) => !item.bare && !!item.tree && item.tree.entries.filter((entry) => entry.text).length === 1 && item.tree.entries.every((entry) => entry.text || entry.keep);
  // A run's translation as the word lists have it, or null. With something beside the label the
  // lists are asked for the words alone, and the rest stays around them as it was.
  function fromLists(item, container) {
    const lone = loneLabel(item);
    if (!lone && !(item.tree ? item.bare : !item.map.some(Boolean))) return null;
    const word = label(item.plain, container);
    if (word == null || !lone) return word == null ? null : esc(word);
    return item.html.replace(/(<span i=\d+>[^<]*<\/span>)|([^<]+)/g, (all, mark, words) => mark || (words.trim() ? words.replace(words.trim(), esc(word)) : words));
  }

  // The unit of a run whose own words are to be replaced.
  function replacing(container, nodes, item) {
    const first = nodes[0];
    const made = {
      full: true, container, first, last: nodes.at(-1), nodes: [...nodes], ...item, state: 'new', out: null,
      // one piece of text, with nothing or only counts and the like beside it: its words can be looked up, learned and set right
      key: item.bare || loneLabel(item) ? keyOf(item.plain) : '',
      // what was changed, to put it back: text nodes written into, text nodes of ours, elements moved
      texts: [], added: [], moves: [],
      said: nodes.map((node) => node.textContent).join('').replace(/\s+/g, ' ').trim(), // for the reader who asks what it said
    };
    units.add(made);
    for (const node of nodes) unitOf.set(node, made);
    if (!byContainer.has(container)) byContainer.set(container, new Set());
    byContainer.get(container).add(made);
    return made;
  }

  // What a field shows that is the site's and not the reader's: a placeholder, a button's words.
  const field = (el, name, value) => {
    if (value === undefined) return name === 'value' ? el.value : el.getAttribute(name);
    if (name === 'value') el.value = value;
    else el.setAttribute(name, value);
  };
  function fields(root) {
    const all = root.querySelectorAll(FIELDS);
    for (const el of root.matches(FIELDS) ? [root, ...all] : all) {
      if (el.closest('dz-ui,html[data-fp-base] [class^="fp-"],html[data-fp-base] [class*=" fp-"]')) continue;
      const name = el.hasAttribute('placeholder') ? 'placeholder' : 'value';
      const now = field(el, name) || '';
      const text = now.replace(/\s+/g, ' ').trim();
      const old = fieldOf.get(el);
      if (old && units.has(old)) {
        if (old.state === 'done' ? now === old.ours : old.plain === text) continue;
        forget(old);
      }
      if (!measure(text, el) || ident(text)) continue;
      const made = { full: true, attr: name, container: el, first: el, last: el, nodes: [el], html: esc(text), plain: text, said: text, key: keyOf(text), size: 1, state: 'new', out: null, owned: [], texts: [], added: [], moves: [] };
      units.add(made);
      fieldOf.set(el, made);
      if (!byContainer.has(el)) byContainer.set(el, new Set());
      byContainer.get(el).add(made);
      const known = label(text, el);
      if (known != null) swap(made, esc(known));
      else if (memo.has(made.html)) swap(made, memo.get(made.html));
      else watch(el);
    }
  }

  // A button input's words are also what its form sends (`<input type="submit" name="go"
  // value="Search">`) and what the site's own handler may read. So for a click (a real one, or the
  // one a form gives its button when Enter is pressed) it says what the site wrote: this listener
  // comes before the site's and before the form is put together, and the translation is back a
  // moment later if the page is still there.
  document.addEventListener('click', (event) => {
    const found = full ? fieldOf.get(event.target) : null;
    if (found?.attr !== 'value' || found.state !== 'done') return;
    const el = found.container;
    field(el, 'value', found.was);
    setTimeout(() => {
      if (full && units.has(found) && found.state === 'done' && field(el, 'value') === found.was) field(el, 'value', found.ours);
    }, 0);
  }, true);

  // <relative-time> (GitHub's, used on other sites too) writes its date in the language of its
  // `lang`: given ours it says 昨天 by itself, and nothing has to be translated.
  function dates(root) {
    for (const el of root.querySelectorAll('relative-time:not([lang])')) {
      el.setAttribute('lang', 'zh-CN');
      dated.add(el);
    }
  }

  // --- Whole-page mode: writing a translation into the page ---

  // Our own changes to the page are no news: what the watcher saw before them is taken note of
  // first, what it saw of them is thrown away.
  function quiet(change) {
    note(watcher.takeRecords());
    try {
      change();
    } finally {
      watcher.takeRecords();
    }
  }

  // A translated fragment as a tree: strings, and { n, parts } for each of our marks.
  function parse(translated) {
    const root = [];
    const open = [root];
    const put = (value) => {
      const shown = decode(value.replace(/<\/?[a-z][^<>]*>/gi, ''));
      if (shown) open.at(-1).push(shown);
    };
    const mark = /<span\b([^<>]*)>|<\/span\s*>/gi;
    let at = 0;
    for (let m; (m = mark.exec(translated));) {
      put(translated.slice(at, m.index));
      at = mark.lastIndex;
      if (m[1] == null) {
        if (open.length > 1) open.pop();
        continue;
      }
      const made = { n: +(/\bi\s*=\s*["']?(\d+)/i.exec(m[1])?.[1] || 0), parts: [] };
      open.at(-1).push(made);
      open.push(made.parts);
    }
    put(translated.slice(at));
    return root;
  }
  const textOf = (parts) => parts.map((part) => (typeof part === 'string' ? part : textOf(part.parts))).join('');

  function write(found, node, value) {
    if (node.nodeValue === value) return;
    found.texts.push({ node, was: node.nodeValue, ours: value });
    node.nodeValue = value;
  }

  // The translation's pieces into the run's own text nodes, level by level. Words go where words
  // were: of each stretch of text between two marks the first node takes them and the others
  // are emptied, and where there was no text a text node of ours is put. Where the translation has
  // the marks in another order (中文 puts the link earlier), the elements are moved to it, within
  // their parent. No node of the page is taken out, replaced or wrapped.
  function seat(found, level, parts) {
    const mine = level.entries.filter((entry) => entry.n);
    const byN = new Map(mine.map((entry) => [entry.n, entry]));
    const seq = []; // strings and entries, in the translation's order
    const inner = new Map(); // entry → what the translation has inside its mark
    const take = (list) => {
      for (const part of list) {
        const entry = typeof part === 'string' ? null : byN.get(part.n);
        if (typeof part === 'string') {
          seq.push(part);
        } else if (found.numbers?.has(part.n)) {
          seq.push(found.numbers.get(part.n)); // a short number: as the page wrote it
        } else if (!entry) {
          take(part.parts); // no mark of this level: its words are words
        } else if (inner.has(entry)) {
          inner.get(entry).push(...part.parts); // a mark the engine cut in two: one again, where its first half is
        } else {
          inner.set(entry, [...part.parts]);
          seq.push(entry);
        }
      }
    };
    take(parts);
    // A mark the engine left out: its element stays, behind the one it followed.
    mine.forEach((entry, i) => {
      if (!inner.has(entry)) seq.splice(i ? seq.indexOf(mine[i - 1]) + 1 : 0, 0, entry);
    });
    const order = seq.filter((part) => typeof part !== 'string');
    const texts = ['']; // texts[i]: the words before order[i]; the last, those after every mark
    for (const part of seq) {
      if (typeof part === 'string') texts[texts.length - 1] += part;
      else texts.push('');
    }
    const slots = [[]]; // the text nodes before each mark and after the last, as the page has them
    for (const entry of level.entries) {
      if (entry.n) slots.push([]);
      else slots.at(-1).push(entry.text);
    }
    // The white space the level began and ended with stays: it sets a label off from its icon.
    const head = slots[0][0]?.nodeValue.match(/^\s*/)[0] || '';
    const tail = slots.at(-1).at(-1)?.nodeValue.match(/\s*$/)[0] || '';
    texts[0] = head + texts[0].trimStart();
    texts[texts.length - 1] = texts.at(-1).trimEnd() + tail;

    const parent = level.parent;
    if (order.some((entry, i) => entry !== mine[i])) {
      // Each place gets a node to stand before: what follows the element there now, or an empty
      // text node of ours. Those do not move, so the elements can go to their places one by one.
      const anchors = mine.map((entry, i) => {
        const next = entry.el.nextSibling;
        if (next && next !== mine[i + 1]?.el) return next;
        const made = document.createTextNode('');
        entry.el.after(made);
        found.added.push(made);
        return made;
      });
      order.forEach((entry, i) => parent.insertBefore(entry.el, anchors[i]));
      found.moves.push({ parent, els: mine.map((entry) => entry.el), anchors });
    }
    texts.forEach((value, i) => {
      const [first, ...rest] = slots[i];
      if (first) {
        write(found, first, value);
        for (const node of rest) write(found, node, '');
      } else if (value.trim() && order.length) {
        const made = document.createTextNode(value);
        if (order[i]) parent.insertBefore(made, order[i].el);
        else order.at(-1).el.after(made);
        found.added.push(made);
      }
    });
    // (a mark that came back empty says nothing about its element's words: they stay, not vanish)
    for (const [entry, below] of inner) if (entry.below && textOf(below).trim()) seat(found, entry.below, below);
  }

  // A translation takes the place of a unit's words. Not when it says the same (a name, code), and
  // not when a short number of the page's is no longer in it as it was: an engine that makes
  // 51.9万 of 51.9k has made the number ten times too big, and the page's own words are the true ones.
  // A space between Chinese and Latin letters or digits, as Chinese software sets them (使用 GitHub
  // 部署, 共 3 个, 12 月 15 日). DeepSeek
  // mostly writes them (measured: 2 missing against 277 there on five sites), Google often does not
  // (41 missing against 216: GitHub赞助商, Web应用程序, 2026年10月14日), and labels learned from it
  // keep its way, so every translation is spaced here, whichever engine or list it came from. In
  // the HTML of an answer, across marks too: the space goes on the side outside the mark, since a
  // mark kept as it was (a file name, code) is put back from the page and would lose it.
  const HAN = /\p{Script=Han}/u;
  const LATIN = /[A-Za-z0-9]/;
  function spaced(html) {
    if (!html || !HAN.test(html)) return html;
    const parts = html.split(/(<[^>]*>)/);
    let depth = 0;
    let last = ''; // the last character that can be seen
    let lastAt = -1; // the part it is in
    let lastDepth = 0;
    for (let i = 0; i < parts.length; i++) {
      if (i % 2) {
        if (/^<\//.test(parts[i])) depth--;
        else if (!/\/>$/.test(parts[i])) depth++;
        continue;
      }
      let out = '';
      for (const piece of parts[i].match(/&[#\w]+;|[\s\S]/gu) || []) {
        const ch = piece.length > 1 ? '&' : piece;
        if ((HAN.test(last) && LATIN.test(ch)) || (LATIN.test(last) && HAN.test(ch))) {
          if (out || lastAt === i || depth <= lastDepth) out += ' ';
          else parts[lastAt] += ' ';
        }
        out += piece;
        last = ch;
        lastAt = i;
        lastDepth = depth;
      }
      parts[i] = out;
    }
    return parts.join('');
  }

  function swap(found, translated) {
    if (!found.first.isConnected) return forget(found);
    translated = spaced(translated);
    // A bracket the text opens and the page closes after it (a commit title ending in "(" before
    // its kept link "#35617)"): an engine that writes a full-width （ leaves the page with
    // （#35617), a pair that does not match. Seen with DeepSeek on GitHub's file list, 16 titles of
    // 22 under the new interface rule. The bracket stays the page's own, half-width.
    if (/\($/.test(found.plain) && /（\s*$/.test(translated)) translated = translated.replace(/\s*（\s*$/, ' (');
    if (/^\)/.test(found.plain) && /^\s*）/.test(translated)) translated = translated.replace(/^\s*）/, ')');
    const parts = parse(translated);
    // (what the page will say: a short number's mark gives the page's own number, whatever the engine wrote in it)
    const read = (list) => list.map((part) => (typeof part === 'string' ? part : found.numbers?.get(part.n) ?? read(part.parts))).join('');
    const text = read(parts).replace(/\s+/g, ' ').trim();
    const squeeze = (value) => value.replace(/\s+/g, '').toLowerCase();
    const numbers = found.plain.match(SHORT_NUMBER) || [];
    if (!text || squeeze(text) === squeeze(found.plain) || !numbers.every((number) => text.includes(number))) {
      found.state = 'same';
      return;
    }
    const write = () => {
      quiet(() => {
        if (found.attr) {
          found.was = field(found.container, found.attr);
          found.ours = text;
          field(found.container, found.attr, text);
        } else {
          // An <option> without a `value` sends its text, and the site's scripts read it as the
          // select's value: before the text changes, what it said is made its value.
          if (found.container.localName === 'option' && !found.container.hasAttribute('value')) {
            found.container.setAttribute('value', found.container.value);
            found.pinned = true;
          }
          seat(found, found.tree, parts);
          mirror(found, text);
        }
      });
      if (!found.attr) shape(found);
      found.state = 'done';
    };
    // The words change under a bar that crosses them (turn()); until the bar is over them the
    // unit is neither waiting nor done.
    found.state = 'turning';
    turn(() => linesOf(found), write, () => units.has(found) && found.state === 'turning' && found.first.isConnected);
    tick();
  }

  // Some sites keep a copy of an element's words in an attribute, for a style to reserve their
  // width in bold (`[data-content]::before { content: attr(data-content); font-weight: bold;
  // visibility: hidden }`, GitHub's tabs): left in English it held each tab as wide as its English
  // words, and the translated tabs stood apart with gaps.
  // The copy follows the words, and goes back with them.
  const MIRRORS = ['data-content', 'data-text', 'data-label'];
  function mirror(found, text) {
    const said = found.plain.replace(/\s+/g, ' ').trim();
    const holders = new Set([found.container, ...found.owned.map((node) => node.parentElement)]);
    for (const el of holders) {
      if (!el) continue;
      for (const name of MIRRORS) {
        const value = el.getAttribute(name);
        if (value == null || value.replace(/\s+/g, ' ').trim() !== said) continue;
        el.setAttribute(name, text);
        (found.mirrors ||= []).push({ el, name, was: value, ours: text });
      }
    }
  }

  // The run as walk() will meet it the next time: where it ends now and how many nodes it is, and
  // what its text nodes say, to tell when the site has changed one.
  const sign = (found) => [...found.owned, ...found.added].map((node) => node.nodeValue).join('\u0001');
  const stale = (found) => found.owned.some((node) => !node.isConnected) || sign(found) !== found.sig;
  function shape(found) {
    const mine = new Set([...found.nodes, ...found.added]);
    const now = Array.prototype.filter.call(found.container.childNodes, (node) => mine.has(node));
    const edge = (node) => blank(node) || node.localName === 'br';
    while (now.length && edge(now[0])) now.shift();
    while (now.length && edge(now.at(-1))) now.pop();
    found.end = now.at(-1);
    found.count = now.length;
    found.start = now[0];
    if (now[0]) unitOf.set(now[0], found);
    for (const node of [...found.owned, ...found.added]) ownerOf.set(node, found);
    found.sig = sign(found);
  }

  // The page's own words back. A text node the site has written into since keeps what the site wrote.
  function revert(found) {
    if (found.state !== 'done') return;
    quiet(() => {
      if (found.attr) {
        if (field(found.container, found.attr) === found.ours) field(found.container, found.attr, found.was);
        return;
      }
      for (const { parent, els, anchors } of found.moves.reverse()) {
        els.forEach((el, i) => {
          if (el.parentNode === parent && anchors[i].parentNode === parent) parent.insertBefore(el, anchors[i]);
        });
      }
      for (const { node, was, ours } of found.texts.reverse()) if (node.nodeValue === ours) node.nodeValue = was;
      for (const node of found.added) node.remove();
      if (found.pinned) found.container.removeAttribute('value');
      for (const { el, name, was, ours } of found.mirrors || []) if (el.getAttribute(name) === ours) el.setAttribute(name, was);
    });
    found.mirrors = [];
    found.pinned = false;
    found.texts = [];
    found.added = [];
    found.moves = [];
    found.state = 'new';
  }

  const again = (container) => {
    dirty.add(container);
    if (!scanTimer) scanTimer = setTimeout(rescan, 60);
  };

  // A run the site keeps rewriting (a clock, a counter that ticks) would flip between the two
  // languages for as long as it ticks: the fifth time in twenty seconds it is left as the site writes it.
  function restive(container) {
    const now = Date.now();
    const seen = (churn.get(container) || []).filter((at) => now - at < 20000);
    seen.push(now);
    churn.set(container, seen);
    if (seen.length > 4) restless.add(container);
  }

  // --- Translating what is near the screen ---

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      // Text for screen readers only is laid out a pixel wide: not ours to translate.
      if (!entry.isIntersecting || entry.boundingClientRect.width < 4 || entry.boundingClientRect.height < 4) continue;
      for (const found of byContainer.get(entry.target) || []) if (found.state === 'new' || (found.full && found.state === 'error')) enqueue(found);
    }
  }, { rootMargin: '700px 0px 900px 0px' });

  // An element is reported when it comes near the screen, and only then: one that is watched and
  // on screen already says nothing when the site writes new words into it. Watched anew, it is
  // reported again at once.
  function watch(container) {
    observer.unobserve(container);
    observer.observe(container);
  }

  function enqueue(found) {
    if (!found.first.isConnected) return forget(found);
    if (found.full) {
      // Nothing is put on the page until the answer is there. The same words standing elsewhere
      // on the page are asked for once: the others wait for that answer.
      if (memo.has(found.html)) return swap(found, memo.get(found.html));
      found.state = 'queued';
      began();
      if (waiting.has(found.html)) return void waiting.get(found.html).push(found);
      waiting.set(found.html, []);
      queue.push(found);
      clearTimeout(pumpTimer);
      pumpTimer = setTimeout(pump, 30);
      return;
    }
    found.state = 'queued';
    began();
    stand(found);
    queue.push(found);
    // (a moment only, for the blocks that come into view together to go out together)
    clearTimeout(pumpTimer);
    pumpTimer = setTimeout(pump, 30);
  }

  // The element a translation goes into, in its place and empty.
  function stand(found) {
    if (!found.out) {
      found.out = document.createElement('dz-tr');
      found.out.lang = 'zh-CN';
      found.out.setAttribute('translate', 'no');
      found.out.dzHtml = found.html;
      found.out.addEventListener('click', (event) => {
        if (found.state !== 'error') return;
        event.preventDefault();
        event.stopPropagation();
        enqueue(found);
      });
    }
    found.out.className = 'dz-wait';
    found.out.textContent = '';
    found.out.removeAttribute('title');
    if (!found.out.isConnected) found.last.after(found.out);
  }

  const inOrder = (a, b) => (a.first.compareDocumentPosition(b.first) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

  // On screen first (the page's navigation after its text), then what is under it, then what is
  // above: the reader looks at the first, is about to reach the second, and has left the third.
  function pump() {
    const limit = (full ? FULL_LIMITS : LIMITS)[engine];
    if (held || flying >= limit.parallel || !queue.length) return;
    const where = new Map(queue.map((one) => {
      const box = one.container.getBoundingClientRect();
      return [one, box.bottom < 0 ? 3 : box.top > innerHeight ? 2 : one.menu ? 1 : 0];
    }));
    queue.sort((a, b) => where.get(a) - where.get(b) || inOrder(a, b));
    const all = engine === 'deepseek' ? [...units].sort(inOrder) : null;
    while (flying < limit.parallel && queue.length) {
      const batch = [];
      let chars = 0;
      while (queue.length && batch.length < limit.items && (!batch.length || chars + queue[0].html.length <= limit.chars)) {
        chars += queue[0].html.length;
        batch.push(queue.shift());
      }
      // DeepSeek reads the three blocks above the batch to keep terms and references straight.
      const at = all ? all.indexOf(batch[0]) : -1;
      const before = batch[0].before || (at > 0 ? all.slice(Math.max(0, at - 3), at).map((prev) => prev.plain) : []);
      ask(batch, before);
    }
  }

  // One request, answered over a port: each block's translation is put in place when it comes,
  // not when the whole batch is back (DeepSeek's reply is passed on paragraph by paragraph).
  function ask(batch, before) {
    const mine = run;
    flying++;
    for (const sent of batch) sent.state = 'loading';
    let over = false;
    let port = null;
    const end = (reply) => {
      if (over) return;
      over = true;
      ports.delete(port);
      if (mine !== run) return;
      flying--;
      for (const sent of batch) {
        if (sent.full) {
          // (the one that was sent may be gone by now and those waiting for its answer still there)
          const all = [sent, ...(waiting.get(sent.html) || [])];
          if (waiting.delete(sent.html)) for (const one of all) if (units.has(one) && (one.state === 'loading' || one.state === 'queued')) one.state = 'error';
        } else if (units.has(sent) && sent.state === 'loading') {
          fail(sent, reply.error || '此段翻译失败');
        }
      }
      tick();
      if (reply.error && !warned) {
        warned = true;
        toast(reply.error, reply.nokey ? { label: '打开设置', act: () => send({ type: 'openOptions' }) } : null);
      }
      pump();
    };
    try {
      port = chrome.runtime.connect({ name: 'translate' });
    } catch {
      return end({ error: '扩展已更新，请刷新页面后重试' });
    }
    ports.add(port);
    port.onMessage.addListener((message) => {
      if (message.done) {
        end(message);
        port.disconnect();
        return;
      }
      const sent = batch[message.i];
      if (mine !== run || !sent) return;
      if (sent.full) {
        message.text = spaced(message.text);
        memo.set(sent.html, message.text);
        if (full) learn(sent, message.text); // (not from the hover key: the lists of a site are whole-page mode's)
        const all = [sent, ...(waiting.get(sent.html) || [])];
        waiting.delete(sent.html);
        for (const one of all) if (units.has(one) && (one.state === 'loading' || one.state === 'queued')) swap(one, message.text);
      } else if (units.has(sent) && sent.state === 'loading') {
        fill(sent, message.text);
      }
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      end({ error: '扩展已更新，请刷新页面后重试' });
    });
    // ui: whole-page mode's blocks are a site's labels as much as its sentences; DeepSeek is told whose.
    port.postMessage({ engine, items: batch.map((sent) => sent.html), title: document.title, before, glossary, ui: full || batch[0].button ? location.hostname : '', terms: full && engine === 'deepseek' ? termsFor(batch) : '' });
  }

  // The page's terms, for DeepSeek: asked for once when translation starts on a page with enough
  // running text to have terms (an article, a paper; not a list of links). A web page does not
  // wait for them: what is on screen is translated at once, and requests sent after the terms
  // have come carry them. The PDF reader does wait (a second is fine there,
  // not on a web page), for at most 2.5 s.
  async function terms(wait) {
    if (engine !== 'deepseek' || glossary) return;
    const mine = run;
    const text = [...units].sort(inOrder).filter((one) => one.plain.length >= 200).map((one) => one.plain).join('\n\n');
    if (text.length < 6000) return;
    held = !!wait;
    if (wait) {
      setTimeout(() => {
        if (mine !== run || !held) return;
        held = false;
        pump();
      }, 2500);
    }
    const reply = await send({ type: 'glossary', text, title: document.title });
    if (mine !== run) return;
    glossary = reply.glossary || '';
    held = false;
    pump();
  }

  function fail(sent, why) {
    sent.state = 'error';
    sent.out.className = 'dz-err';
    sent.out.textContent = '重试';
    sent.out.title = why;
    settle(sent);
  }

  // A box the site cuts to so many lines (`line-clamp`, on cards everywhere: Hugging Face's feed)
  // shows none of a translation that comes after its last line. One that is cut goes under the box
  // instead, set as the words in the box are and cut to as many lines. A block the box hides
  // altogether keeps its translation with it: both show when the box is opened. When the box
  // changes size (opened by its "more", the window made narrower) this is gone through again.
  const clamps = new ResizeObserver((entries) => {
    for (const { target } of entries) for (const found of units) if (found.clamp === target && found.state !== 'queued' && found.state !== 'loading' && found.out?.isConnected) settle(found);
  });
  const LENT = ['font', 'letter-spacing', 'color', 'text-align', 'text-transform', 'margin-left', 'max-width', '--dz-lines'];
  function settle(found) {
    const { out, container, first, last } = found;
    let box = container;
    while (box && box !== document.body && getComputedStyle(box).webkitLineClamp === 'none') box = box.parentElement;
    if (!box || box === document.body) box = null;
    if (!box && !found.clamp) return;
    if (last.nextSibling !== out) last.after(out);
    out.classList.remove('dz-clamp');
    for (const name of LENT) out.style.removeProperty(name);
    if (!box) return;
    if (found.clamp !== box) clamps.observe(found.clamp = box);
    const end = box.getBoundingClientRect().bottom + 1;
    const range = document.createRange();
    range.setStartBefore(first);
    range.setEndAfter(last);
    if (out.getBoundingClientRect().bottom <= end || range.getBoundingClientRect().top >= end - 2) return;

    const own = getComputedStyle(container);
    const lent = Object.fromEntries(LENT.slice(0, 5).map((name) => [name, own.getPropertyValue(name)]));
    const lines = getComputedStyle(box).webkitLineClamp;
    const inner = container.getBoundingClientRect();
    const left = inner.left + parseFloat(own.borderLeftWidth) + parseFloat(own.paddingLeft);
    const width = inner.width - parseFloat(own.borderLeftWidth) - parseFloat(own.paddingLeft) - parseFloat(own.paddingRight) - parseFloat(own.borderRightWidth);
    // (not beside it: past the boxes that set their children in a row)
    const row = ({ display, flexDirection }) => /grid/.test(display) || (/flex/.test(display) && !flexDirection.startsWith('column'));
    let at = box;
    for (let up = 0; up < 4 && at.parentElement !== document.body && row(getComputedStyle(at.parentElement)); up++) at = at.parentElement;
    // Several blocks of one box, in the page's order.
    while (at.nextSibling?.dzUnit && at.nextSibling !== out && inOrder(at.nextSibling.dzUnit, found) < 0) at = at.nextSibling;
    at.after(out);
    out.dzUnit = found;
    for (const [name, value] of Object.entries(lent)) if (value) out.style.setProperty(name, value);
    if (out.className === 'dz-err') return;
    out.classList.replace('dz-inline', 'dz-block');
    out.classList.add('dz-clamp');
    out.style.setProperty('--dz-lines', lines);
    out.style.setProperty('max-width', `${width}px`, 'important');
    const off = left - out.getBoundingClientRect().left;
    if (off > 0.5) out.style.setProperty('margin-left', `${off}px`, 'important');
    // (within those lines anyway: nothing to cut, and the look keeps its round corners)
    if (out.scrollHeight <= out.clientHeight + parseFloat(own.fontSize) / 2) out.classList.remove('dz-clamp');
  }

  // Does a translation make something above it spill that did not before? Looked for up to the first
  // scroller (a contents list scrolls, and spilling is what it is for): an ancestor that stayed as
  // high as it was and now holds more than half a line more than it shows.
  function fits(out) {
    const chain = [];
    for (let el = out.parentElement; el && el !== document.body && chain.length < 6; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) break;
      chain.push(el);
    }
    const spill = () => chain.map((el) => [el.clientHeight, el.scrollHeight - el.clientHeight]);
    const slack = parseFloat(getComputedStyle(out).fontSize) / 2;
    const after = spill();
    const parent = out.parentNode;
    const next = out.nextSibling;
    out.remove();
    const before = spill();
    parent.insertBefore(out, next);
    return !after.some(([height, over], i) => height > 0 && height === before[i][0] && over > Math.max(0, before[i][1]) + slack);
  }

  function fill(sent, translated) {
    translated = spaced(translated);
    const out = sent.out;
    out.textContent = '';
    out.append(build(translated, sent.map));
    // Names, code and the like come back unchanged: a second copy tells the reader nothing.
    const same = (value) => value.replace(/\s+/g, '').toLowerCase();
    if (!out.textContent.trim() || same(out.textContent) === same(sent.plain)) {
      out.remove();
      sent.out = null;
      sent.state = 'same';
      return;
    }
    out.className = sent.block ? 'dz-block' : 'dz-inline';
    // On the same line only when it fits there: a translation broken over two lines reads worse than one under its block.
    if (!sent.block && out.getClientRects().length > 1) out.className = 'dz-block';
    settle(sent);
    // A bar in a site's navigation is often as high as it is and no higher (pytorch.org's announcement
    // line: 34px, its words centred in it): a translation that does not go in pushes the original
    // out of the bar and lies over what is under it. Then there is none; selecting the words still
    // translates them.
    if (sent.menu && !fits(out)) {
      out.remove();
      sent.out = null;
      sent.state = 'noroom';
      return;
    }
    out.classList.toggle('dz-wrap', sent.nowrap);
    // Where the page sets its text: the 浅绿底 box is only as wide as its words and has to go there too.
    const { textAlign, direction } = css(out);
    const align = textAlign.replace('-webkit-', '');
    out.classList.toggle('dz-center', align === 'center');
    out.classList.toggle('dz-end', align === 'end' || align === (direction === 'rtl' ? 'left' : 'right'));
    out.dzDone = true;
    sent.state = 'done';
    // It is there, laid out, and not yet shown: the same bar crosses it and leaves its words.
    out.style.opacity = '0';
    turn(() => boxes([out], true), () => { out.style.opacity = ''; }, () => out.isConnected);
    tick();
  }

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const decode = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

  // A translated fragment → DOM nodes. Only our own marks are read as tags; any other tag an engine
  // might add is taken out, and text is set as text.
  function build(translated, map) {
    const root = document.createDocumentFragment();
    const open = [{ node: root }];
    let muted = 0; // inside a kept element: its original's clone stands there already
    const put = (value) => {
      const shown = decode(value.replace(/<\/?[a-z][^<>]*>/gi, ''));
      if (shown && !muted) open.at(-1).node.append(shown);
    };
    const mark = /<span\b([^<>]*)>|<\/span\s*>/gi;
    let at = 0;
    for (let m; (m = mark.exec(translated));) {
      put(translated.slice(at, m.index));
      at = mark.lastIndex;
      if (m[1] == null) {
        if (open.length > 1 && open.pop().muted) muted--;
        continue;
      }
      const entry = map[/\bi\s*=\s*["']?(\d+)/i.exec(m[1])?.[1] - 1];
      const parent = open.at(-1).node;
      if (!entry || muted) {
        open.push({ node: parent });
      } else if (entry.nl) {
        parent.append(entry.nl);
        open.push({ node: parent, muted: ++muted });
      } else if (entry.keep) {
        parent.append(copy(entry.el, true));
        open.push({ node: parent, muted: ++muted });
      } else {
        const wrapper = copy(entry.el, false);
        parent.append(wrapper);
        open.push({ node: wrapper });
      }
    }
    put(translated.slice(at));
    return root;
  }

  function copy(el, deep) {
    const made = el.cloneNode(deep);
    made.removeAttribute('id');
    if (deep) for (const inner of made.querySelectorAll('[id]')) inner.removeAttribute('id');
    return made;
  }

  // --- New content ---

  function note(records) {
    const mineOnly = (node) => node.nodeType === Node.ELEMENT_NODE && (node.localName === 'dz-tr' || node.localName === 'dz-ui');
    for (const record of records) {
      const target = record.type === 'characterData' ? record.target.parentElement : record.target;
      if (!target?.isConnected || target.closest('dz-tr,dz-ui')) continue;
      if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(mineOnly)) continue;
      dirty.add(target);
    }
    // (whole-page mode sooner: until then the site's new words stand there untranslated)
    if (dirty.size && !scanTimer) scanTimer = setTimeout(rescan, full ? 120 : 350);
  }
  const watcher = new MutationObserver(note);
  const WATCH = { childList: true, subtree: true, characterData: true };
  // A site that changes pages without loading one (Turbo and the like) may put a new <body> in
  // place of the old: the watcher would go on watching the one that is gone.
  let watched = null;
  const bodyWatcher = new MutationObserver(() => {
    if (!on || !document.body || document.body === watched) return;
    watched = document.body;
    watcher.disconnect();
    watcher.observe(watched, WATCH);
    dirty.add(watched);
    if (!scanTimer) scanTimer = setTimeout(rescan, 60);
  });

  function rescan() {
    scanTimer = 0;
    if (!on) return weed();
    for (const old of units) {
      if (!old.full || old.state !== 'done' || old.first.isConnected) continue;
      // Only the start of a translated run is gone: it goes on from the words that are left, and is
      // looked at below. All of it: it says what the site wrote again, for the site may put it back.
      const left = old.owned.find((node) => node.isConnected);
      if (left) old.first = left;
      else revert(old);
    }
    styles = new Map();
    wholes = new Map();
    for (const old of units) if (!old.first.isConnected) forget(old);
    let roots = dirty.size > 40 ? [document.body] : [...dirty];
    dirty.clear();
    roots = roots.filter((root) => root.isConnected).map((root) => {
      while (root !== document.body && root.parentElement && inline(root)) root = root.parentElement;
      return root;
    });
    if (full) {
      // A translated run the site has written into since is the site's again: its other words go
      // back to what they were, and the walk below takes the run as it now stands.
      for (const old of units) {
        if (old.state !== 'done' || old.attr || !roots.some((root) => root.contains(old.container)) || !stale(old)) continue;
        restive(old.container);
        revert(old);
        forget(old);
      }
    }
    for (const root of new Set(roots)) {
      within(root);
      if (full) dates(root);
    }
  }

  // Walks root, or on a site with `only` the parts of it that `only` allows.
  function within(root) {
    const no = root.closest(NO);
    if (root.closest(skipping()) || (!full && isTrail(root.closest(TRAIL))) || (no && marked(no))) return;
    if (full) {
      walk(root);
      fields(root);
      return;
    }
    if (!site.only || root.closest(site.only)) return walk(root);
    for (const part of root.querySelectorAll(site.only)) if (!part.parentElement.closest(site.only) && !part.closest(skipSelector) && !isTrail(part.closest(TRAIL))) walk(part);
  }

  // --- On and off ---

  // Whole-page mode changes the page's own words, and a page that a framework drew on the server
  // is gone over once more by that framework as it starts (hydration), which expects to find what
  // its server wrote. Starting as the page opened, the mode made React throw on vercel.com,
  // react.dev and nextjs.org (error 418, two to five a page) and Vue warn on nuxt.com; none of
  // it without the extension. So the mode waits until the page has loaded and the browser has
  // had an idle moment since. A part of a page that starts later still (drawn when scrolled to)
  // is not covered by this.
  const settled = () => new Promise((resolve) => {
    const idle = () => (window.requestIdleCallback ? requestIdleCallback(() => resolve(), { timeout: 3000 }) : setTimeout(resolve, 500));
    if (document.readyState === 'complete') idle();
    else addEventListener('load', idle, { once: true });
  });
  // said: the reader switched it on just now, and what to tell them when the page is done.
  function startWhole(said) {
    if (on || pending) return;
    pending = true;
    if (said) pill({ done: 0, total: 0 });
    send({ type: 'badge', on: true, full: true });
    Promise.all([send({ type: 'siteTerms', engine }), settled()]).then(([words]) => {
      if (!pending) return; // switched off, or to side by side, in the meantime
      pending = false;
      fixed = new Map(words.fixed || []);
      learned = new Map(words.learned || []);
      asks = words.asks || [];
      if (said) switched = { text: `整页中文 · ${said}` };
      start({ whole: true });
      if (said) settleNotice();
      showAsks();
    });
  }

  // The reader has switched the page on and nothing had to be asked for (the word lists and
  // what is kept had it all, or there is nothing to translate): the notice says so all the same.
  function settleNotice() {
    setTimeout(() => {
      if (!switched || wave) return;
      pill({ text: switched.text });
      switched = null;
    }, 350);
  }

  // wait: hold the first request until the page's terms have come (the PDF reader).
  // whole: whole-page mode.
  function start({ wait = false, whole: asWhole = false } = {}) {
    if (on || !document.body) return;
    unfloat();
    if (units.size) stop(); // (blocks translated with the hover key: the page is gone over afresh)
    on = true;
    full = asWhole;
    run++;
    warned = false;
    glossary = '';
    held = false;
    memo = new Map();
    waiting = new Map();
    churn = new WeakMap();
    restless = new WeakSet();
    send({ type: 'warm', engine });
    if (!full) document.documentElement.dataset.dzStyle = style;
    styles = new Map();
    wholes = new Map();
    // (the watcher starts after this first walk: what the word lists put on the page during it is not seen)
    within(document.body);
    if (full) dates(document.body);
    terms(wait);
    watched = document.body;
    watcher.observe(watched, WATCH);
    bodyWatcher.observe(document.documentElement, { childList: true });
    send({ type: 'badge', on, full });
  }

  function stop() {
    if (pending) {
      pending = false;
      send({ type: 'badge', on: false });
    }
    // The motion and the notice go with the run.
    due = [];
    live = new Set();
    for (const hold of holds) hold.cancel();
    spot(null);
    holds.clear();
    wave = null;
    switched = null;
    clearTimeout(pillTimer);
    if (ui) {
      part('layer').textContent = '';
      part('pill').hidden = true;
      delete part('pill').dataset.live;
    }
    unfloat();
    if (!on && !('dzStyle' in document.documentElement.dataset)) return; // (off, and nothing there from the hover key)
    on = false;
    run++;
    observer.disconnect();
    clamps.disconnect();
    watcher.disconnect();
    bodyWatcher.disconnect();
    for (const port of ports) port.disconnect(); // the requests under way stop at the engine too
    ports.clear();
    held = false;
    clearTimeout(pumpTimer);
    clearTimeout(scanTimer);
    scanTimer = 0;
    dirty.clear();
    for (const out of document.querySelectorAll('dz-tr')) out.remove();
    for (const found of units) if (found.full) revert(found);
    if (full) {
      for (const el of dated) el.removeAttribute('lang');
      dated.clear();
      unpeek();
      hide('fix');
      hide('asks');
    }
    full = false;
    units = new Set();
    unitOf = new WeakMap();
    byContainer = new WeakMap();
    fieldOf = new WeakMap();
    ownerOf = new WeakMap();
    queue = [];
    flying = 0;
    delete document.documentElement.dataset.dzStyle;
    send({ type: 'badge', on });
  }

  function state() {
    const stats = { done: 0, waiting: 0, failed: 0 };
    for (const found of units) {
      if (found.state === 'done' || found.state === 'same') stats.done++;
      else if (found.state === 'error') stats.failed++;
      else if (found.state !== 'new') stats.waiting++;
    }
    // on: the side-by-side mode; full: whole-page mode. Never both.
    return { on: on && !full, full: (on && full) || pending, host: location.hostname, engine, ...stats, pdf: document.contentType === 'application/pdf', title: document.title || decodeURIComponent(location.pathname.split('/').pop()) };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'toggle') {
      // (from whole-page mode this goes to side by side; the site stays remembered)
      const was = on && !full;
      stop();
      if (!was) {
        switched = { text: '翻译完成' };
        start();
        settleNotice();
      } else {
        toast('已还原');
      }
      sendResponse(state());
    } else if (message?.type === 'full') {
      // Whole-page mode is remembered by site: switched on here, every page of this site opens
      // in it until it is switched off here.
      if (OWN || document.contentType === 'application/pdf') return;
      const was = (on && full) || pending;
      stop();
      if (!was) startWhole(`已记住 ${location.hostname}`);
      send({ type: 'remember', full: !was });
      if (was) toast(`已还原 · 不再自动翻译 ${location.hostname}`);
      sendResponse(state());
    } else if (message?.type === 'asks') {
      // A review of this site has just named something: fetched, and put to the reader.
      if (on && full && message.host === location.hostname) {
        send({ type: 'siteTerms', engine }).then((words) => {
          asks = words.asks || [];
          showAsks();
        });
      }
    } else if (message?.type === 'state') {
      sendResponse(state());
    } else if (message?.type === 'config') {
      const changed = engine !== message.engine;
      engine = message.engine;
      style = message.style;
      selecting = message.select;
      ({ hoverKey, hoverText, hoverButton } = message);
      if (!selecting) hide('pick');
      if ('dzStyle' in document.documentElement.dataset) document.documentElement.dataset.dzStyle = style;
      if (on && changed) terms(false);
      // (each engine's words for a site are kept apart; the reader's own hold for both)
      if (on && full && changed) send({ type: 'siteTerms', engine }).then((words) => { learned = new Map(words.learned || []); });
    }
  });

  // --- Our own UI on the page: a toast, and the selection button and card. All of it lives in one
  // shadow root, so the site's CSS cannot reach it and ours cannot leak out. Closed: Dark Reader
  // goes into every open one and recolours what it finds (the card's border went grey-brown, the
  // button's lower edge lighter than its face), and this UI is dark already. The end-to-end check
  // looks inside through the debugger. ---

  let host;
  let ui;
  function mount() {
    if (ui) return;
    host = document.createElement('dz-ui');
    ui = host.attachShadow({ mode: 'closed' });
    const sheet = document.createElement('style');
    sheet.textContent = `
      :host { all: initial; }
      .toast, .card, .pick, .peek, .fix { position: fixed; z-index: 2147483647; box-sizing: border-box;
        font: 800 14px/1.4 'DZ Nunito', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
      [hidden] { display: none !important; }
      .toast, .card, .peek, .fix { border: 2px solid #37464f; border-bottom-width: 4px; border-radius: 16px; background: #131f24;
        color: #f1f7fb; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); }
      .peek small { display: block; margin-top: 2px; color: #8fa3ad; font-size: 12px; font-weight: 800; }
      .fix { width: 320px; max-width: calc(100vw - 24px); padding: 12px 16px 14px; }
      .fix .was { margin: 0 0 8px; color: #8fa3ad; font-size: 13px; font-weight: 700; line-height: 1.5; overflow-wrap: anywhere; }
      .fix input { box-sizing: border-box; width: 100%; height: 40px; padding: 0 12px; border: 2px solid #37464f; border-radius: 12px;
        background: #202f36; color: #f1f7fb; font: inherit; font-size: 15px; outline: none; }
      .fix input:focus { border-color: #58cc02; }
      .fix .row { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
      .fix .note { margin: 8px 0 0; color: #8fa3ad; font-size: 12px; font-weight: 700; line-height: 1.5; }
      .plain { height: 34px; padding: 0 12px; border: 2px solid #37464f; border-bottom-width: 3px; border-radius: 12px;
        background: none; color: #8fa3ad; font-weight: 800; }
      .plain:hover { background: #202f36; color: #f1f7fb; }
      .layer { position: absolute; top: 0; left: 0; width: 0; height: 0; pointer-events: none; z-index: 2147483646; }
      .bar { position: absolute; }
      .bar i { position: absolute; inset: 0; background: color-mix(in srgb, var(--ink, CanvasText) 30%, var(--under, Canvas)); clip-path: inset(0 100% 0 0 round 3px); will-change: clip-path; }
      .pill { position: fixed; z-index: 2147483647; box-sizing: border-box; top: 20px; right: 20px; display: flex; align-items: center; gap: 10px;
        height: 46px; padding: 0 16px 0 13px; border: 2px solid #37464f; border-bottom-width: 4px; border-radius: 16px; background: #131f24;
        color: #f1f7fb; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); pointer-events: none;
        font: 800 14px/1 'DZ Nunito', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
      .pill .ring { width: 20px; height: 20px; flex: none; }
      .pill .ring circle { fill: none; stroke-width: 3.2; }
      .pill .track { stroke: #37464f; }
      .pill .arc { stroke: #58cc02; stroke-linecap: round; stroke-dasharray: 50.3; stroke-dashoffset: 50.3; transform: rotate(-90deg);
        transform-origin: 50% 50%; transition: stroke-dashoffset 0.25s ease-out; }
      .pill .tick { fill: none; stroke: #58cc02; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 16;
        stroke-dashoffset: 16; transition: stroke-dashoffset 0.22s 0.08s ease-out; }
      .pill.done .tick { stroke-dashoffset: 0; }
      .pill .count { color: #8fa3ad; font-variant-numeric: tabular-nums; }
      .pill.done .count { display: none; }
      .asks { position: fixed; z-index: 2147483647; box-sizing: border-box; right: 20px; bottom: 20px; width: 380px; max-width: calc(100vw - 24px);
        max-height: min(70vh, 560px); display: flex; flex-direction: column; padding: 14px 16px; border: 2px solid #37464f; border-bottom-width: 4px;
        border-radius: 16px; background: #131f24; color: #f1f7fb; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
        font: 800 14px/1.4 'DZ Nunito', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
      .asks h2 { margin: 0 0 2px; font-size: 15px; font-weight: 900; }
      .asks .sub { margin: 0 0 10px; color: #8fa3ad; font-size: 12px; font-weight: 700; }
      .asks ul { flex: 1; min-height: 0; margin: 0; padding: 0; overflow: auto; list-style: none; }
      .asks li { padding: 10px 0; border-top: 2px solid #202f36; }
      .asks .src { color: #8fa3ad; font-size: 12px; font-weight: 700; overflow-wrap: anywhere; }
      .asks .change { margin: 2px 0; font-size: 15px; overflow-wrap: anywhere; }
      .asks .change s { color: #8fa3ad; font-weight: 700; }
      .asks .change b { color: #58cc02; font-weight: 900; }
      .asks .why { color: #8fa3ad; font-size: 12px; font-weight: 700; line-height: 1.5; }
      .asks .row { display: flex; gap: 8px; margin-top: 8px; }
      .asks li { cursor: default; }
      .asks .where { display: block; min-height: 15px; margin-top: 4px; color: #58cc02; font-size: 12px; font-weight: 800; }
      .asks .where.none { color: #8fa3ad; }
      .asks li.far { cursor: pointer; }
      .spots { position: fixed; inset: 0; z-index: 2147483646; pointer-events: none; }
      .spots i { position: absolute; box-sizing: border-box; border: 2px solid #58cc02; border-radius: 5px; }
      .asks .foot { display: flex; gap: 8px; padding-top: 10px; border-top: 2px solid #202f36; }
      .asks .go, .asks .plain { height: 30px; padding: 0 12px; border-radius: 10px; font-size: 13px; }
      .asks .foot .plain:last-child { margin-left: auto; }
      .peek { width: max-content; max-width: min(440px, calc(100vw - 24px)); max-height: 40vh; overflow: hidden; padding: 8px 14px 9px;
        border-radius: 14px; font-size: 15px; font-weight: 700; line-height: 1.5; overflow-wrap: anywhere; pointer-events: none; }
      .peek.float { max-width: min(520px, calc(100vw - 24px)); max-height: calc(100vh - 16px); white-space: pre-line; }
      .peek a { color: inherit; text-decoration: none; }
      .peek img { max-height: 1.5em; vertical-align: middle; }
      .peek .katex-html { display: none; }
      .toast { top: 20px; right: 20px; display: flex; align-items: center; gap: 12px; max-width: 340px; padding: 12px 16px; }
      button { font: inherit; cursor: pointer; }
      .go { flex: none; height: 34px; padding: 0 14px; border: 0; border-bottom: 3px solid #58a700; border-radius: 12px;
        background: #58cc02; color: #fff; font-weight: 900; }
      .go:active, .pick:active { transform: translateY(2px); border-bottom-width: 1px; }
      .pick { width: 34px; height: 34px; padding: 0; border: 0; border-bottom: 3px solid #58a700; border-radius: 11px;
        background: #58cc02; color: #fff; font-size: 16px; font-weight: 900; line-height: 31px; text-align: center;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22); }
      .pick:hover { background: #61e002; }
      .card { width: max-content; min-width: 200px; max-width: min(440px, calc(100vw - 24px)); padding: 12px 16px 14px; }
      .head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 6px; }
      .engine { color: #8fa3ad; font-size: 12px; font-weight: 800; letter-spacing: 0.04em; }
      .close { width: 26px; height: 26px; margin-right: -6px; padding: 0; border: 0; border-radius: 8px; background: none;
        color: #8fa3ad; font-size: 18px; line-height: 1; }
      .close:hover { background: #202f36; color: #f1f7fb; }
      .body { max-height: min(50vh, 420px); overflow: auto; font-size: 16px; font-weight: 700; line-height: 1.6; }
      .body p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
      .body p + p { margin-top: 8px; }
      .body .bad { color: #ff4b4b; }
      .body .go { margin-top: 10px; }
      .dots { display: inline-block; width: 28px; height: 8px;
        background: radial-gradient(circle closest-side, #58cc02 92%, transparent) 0 50% / 33.4% 100% repeat-x;
        animation: dots 0.9s steps(4, jump-none) infinite; }
      @keyframes dots { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }`;
    const make = (tag, className, text) => {
      const made = document.createElement(tag);
      made.className = className;
      made.hidden = true;
      if (text) made.textContent = text;
      return made;
    };
    const pick = make('button', 'pick', '译');
    pick.type = 'button';
    pick.title = '翻译选中的文字';
    pick.addEventListener('click', translateSelection);
    const pillBox = make('div', 'pill');
    pillBox.setAttribute('role', 'status');
    const svg = (name, attrs) => {
      const made = document.createElementNS('http://www.w3.org/2000/svg', name);
      for (const [key, value] of Object.entries(attrs)) made.setAttribute(key, value);
      return made;
    };
    const ring = svg('svg', { class: 'ring', viewBox: '0 0 20 20', 'aria-hidden': 'true' });
    ring.append(svg('circle', { class: 'track', cx: 10, cy: 10, r: 8 }), svg('circle', { class: 'arc', cx: 10, cy: 10, r: 8 }), svg('path', { class: 'tick', d: 'M6 10.4l2.7 2.7L14.2 7.4' }));
    pillBox.append(ring, Object.assign(document.createElement('span'), { className: 'say' }), Object.assign(document.createElement('span'), { className: 'count' }));
    const layer = document.createElement('div');
    layer.className = 'layer';
    ui.append(sheet, layer, make('div', 'toast'), pillBox, pick, make('div', 'card'), make('div', 'peek'), make('div', 'fix'), make('div', 'spots'), make('div', 'asks'));
    document.documentElement.append(host);
  }
  const part = (name) => ui.querySelector(`.${name}`);
  const fromUi = (event) => !!host && event.composedPath().includes(host);

  let toastTimer = 0;
  function toast(text, action) {
    mount();
    const box = part('toast');
    box.textContent = text;
    if (action) box.append(actionButton(action, () => { box.hidden = true; }));
    box.hidden = false;
    part('pill').hidden = true;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.hidden = true;
      if (part('pill').dataset.live) part('pill').hidden = false;
    }, action ? 8000 : 1600);
  }

  // --- The motion of a translation taking its place. Nothing is covered ahead of its answer: a
  // text keeps its own words until its translation is there, and then gets one wipe of a fixed
  // length: a bar comes over each of its lines from the left (220 ms), the words change under it
  // and its length goes to theirs (160 ms), the bar leaves to the right (300 ms). What arrives
  // within the same frame goes together, a line a few milliseconds after the one above; what is
  // not on screen changes without any of it.
  // The bars are our own elements in our shadow root, laid over the lines by their client rects:
  // nothing is wrapped around the page's words, and nothing of the page is styled.
  // A bar is one and the same from coming to going; its height comes from the font size and not
  // from the words, and when the words under it have changed its two ends glide to where the new
  // ones begin and end. ---

  // The lengths, in milliseconds, and the curves: a long tail after an early peak, at 20% of the way
  // coming in (about 4.2 times the average speed) and at 30% going out. No cubic-bezier peaks
  // that sharply that early, so both are linear() easings. Between the two, the length changes
  // on its own (RESIZE, below). A batch's lines start 4 ms apart over 60 at most.
  // The bar is 墨灰: the words' own colour, 30% of it, in the colour they stand on. A light grey on
  // a white page, a dark one on a dark page, a little of the words' tint on coloured words.
  const COVER = 220, RESIZE = 160, UNCOVER = 300, STEP = 4, SPREAD = 60;
  const EASE_IN = 'linear(0, 0.0017 1.3%, 0.0056 2.5%, 0.0107 3.8%, 0.0172 5.0%, 0.0257 6.3%, 0.0364 7.5%, 0.0499 8.8%, 0.0664 10.0%, 0.0867 11.3%, 0.1116 12.5%, 0.1416 13.8%, 0.1775 15.0%, 0.2191 16.3%, 0.2659 17.5%, 0.3162 18.8%, 0.3681 20.0%, 0.4193 21.3%, 0.4680 22.5%, 0.5129 23.8%, 0.5534 25.0%, 0.5895 26.3%, 0.6216 27.5%, 0.6502 28.7%, 0.6756 30.0%, 0.6983 31.3%, 0.7187 32.5%, 0.7372 33.8%, 0.7541 35.0%, 0.7696 36.3%, 0.7839 37.5%, 0.7971 38.8%, 0.8094 40.0%, 0.8208 41.3%, 0.8314 42.5%, 0.8414 43.8%, 0.8509 45.0%, 0.8598 46.3%, 0.8683 47.5%, 0.8764 48.8%, 0.8840 50.0%, 0.8912 51.2%, 0.8978 52.5%, 0.9041 53.8%, 0.9099 55.0%, 0.9153 56.3%, 0.9205 57.5%, 0.9253 58.8%, 0.9300 60.0%, 0.9344 61.3%, 0.9388 62.5%, 0.9430 63.7%, 0.9470 65.0%, 0.9509 66.3%, 0.9546 67.5%, 0.9580 68.8%, 0.9612 70.0%, 0.9641 71.3%, 0.9668 72.5%, 0.9693 73.8%, 0.9716 75.0%, 0.9738 76.3%, 0.9760 77.5%, 0.9780 78.8%, 0.9800 80.0%, 0.9819 81.3%, 0.9837 82.5%, 0.9854 83.8%, 0.9870 85.0%, 0.9886 86.3%, 0.9902 87.5%, 0.9916 88.8%, 0.9930 90.0%, 0.9943 91.3%, 0.9954 92.5%, 0.9965 93.8%, 0.9973 95.0%, 0.9981 96.3%, 0.9988 97.5%, 0.9994 98.8%, 1)';
  const EASE_OUT = 'linear(0, 0.0004 1.3%, 0.0013 2.5%, 0.0024 3.8%, 0.0039 5.0%, 0.0057 6.3%, 0.0081 7.5%, 0.0110 8.8%, 0.0147 10.0%, 0.0194 11.3%, 0.0250 12.5%, 0.0319 13.8%, 0.0402 15.0%, 0.0501 16.3%, 0.0620 17.5%, 0.0761 18.8%, 0.0930 20.0%, 0.1131 21.3%, 0.1371 22.5%, 0.1656 23.8%, 0.1987 25.0%, 0.2365 26.3%, 0.2783 27.5%, 0.3231 28.7%, 0.3695 30.0%, 0.4158 31.3%, 0.4606 32.5%, 0.5027 33.8%, 0.5416 35.0%, 0.5770 36.3%, 0.6090 37.5%, 0.6379 38.8%, 0.6640 40.0%, 0.6876 41.3%, 0.7090 42.5%, 0.7285 43.8%, 0.7464 45.0%, 0.7629 46.3%, 0.7782 47.5%, 0.7924 48.8%, 0.8056 50.0%, 0.8180 51.2%, 0.8295 52.5%, 0.8404 53.8%, 0.8507 55.0%, 0.8605 56.3%, 0.8699 57.5%, 0.8787 58.8%, 0.8870 60.0%, 0.8948 61.3%, 0.9021 62.5%, 0.9089 63.7%, 0.9152 65.0%, 0.9211 66.3%, 0.9267 67.5%, 0.9321 68.8%, 0.9373 70.0%, 0.9423 71.3%, 0.9472 72.5%, 0.9518 73.8%, 0.9561 75.0%, 0.9601 76.3%, 0.9637 77.5%, 0.9670 78.8%, 0.9701 80.0%, 0.9729 81.3%, 0.9756 82.5%, 0.9782 83.8%, 0.9807 85.0%, 0.9830 86.3%, 0.9852 87.5%, 0.9873 88.8%, 0.9893 90.0%, 0.9912 91.3%, 0.9930 92.5%, 0.9946 93.8%, 0.9960 95.0%, 0.9972 96.3%, 0.9983 97.5%, 0.9992 98.8%, 1)';
  const RESIZE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
  // The fill of a bar is seen through a clip: shut, open, gone to the right.
  const SHUT = 'inset(0 100% 0 0 round 3px)', OPEN = 'inset(0 0 0 0 round 3px)', GONE = 'inset(0 0 0 100% round 3px)';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let due = []; // changes waiting for the next frame: { lines, change, valid }
  let flushTimer = 0;
  let live = new Set(); // the changes whose bars are on the page now, of whatever batch
  const holds = new Set(); // animations on the page's own elements while the length changes (words kept unseen, boxes eased): cancelled when it is done or the run ends

  // Where words stand and can be seen: a box a line, in the window's coordinates. A page is full
  // of words nobody sees, and each of them has a place all the same: text for screen readers
  // clipped to a pixel, menus that are closed, what lies under something else. On a GitHub
  // repository page the first version drew some forty bars over nothing. So a line counts only
  // when its element is shown (not hidden, not transparent) and is what is found at the middle
  // of the line, which is what a pointer there would touch. ours: an element of our own that we
  // keep transparent until the bar is over it.
  function boxes(nodes, ours = false) {
    const range = document.createRange();
    const rects = [];
    for (const node of nodes) {
      if (!node.isConnected || (node.nodeType === Node.TEXT_NODE && !node.nodeValue.trim())) continue;
      const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      if (!el || (!ours && el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }))) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 1 && rect.height > 1) rects.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, el });
    }
    const out = [];
    for (const rect of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
      const last = out.at(-1);
      if (last && Math.abs(rect.top - last.top) < (rect.bottom - rect.top) * 0.5) {
        last.left = Math.min(last.left, rect.left);
        last.right = Math.max(last.right, rect.right);
        last.top = Math.min(last.top, rect.top);
        last.bottom = Math.max(last.bottom, rect.bottom);
        last.els.push(rect.el);
      } else {
        out.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, els: [rect.el] });
      }
    }
    // Words cut off by their box (a title shortened to one line with …) have a place beyond what
    // is shown of them: the line ends where the box that cuts them ends.
    for (const line of out) {
      for (let el = line.els[0], up = 0; el && el !== document.body && up < 5; el = el.parentElement, up++) {
        const own = getComputedStyle(el);
        if (own.overflowX === 'visible' && own.overflowY === 'visible') continue;
        const box = el.getBoundingClientRect();
        if (own.overflowX !== 'visible') Object.assign(line, { left: Math.max(line.left, box.left), right: Math.min(line.right, box.right) });
        if (own.overflowY !== 'visible') Object.assign(line, { top: Math.max(line.top, box.top), bottom: Math.min(line.bottom, box.bottom) });
      }
    }
    // (outside the window nothing is found at a point: those lines are told apart by their place, in flush())
    const inWindow = (line) => line.bottom > 0 && line.top < innerHeight && line.right > 0 && line.left < innerWidth;
    return out.filter((line) => {
      if (line.right - line.left < 2 || line.bottom - line.top < 2) return false;
      if (!inWindow(line)) return true;
      const x = Math.min(Math.max((line.left + line.right) / 2, 1), innerWidth - 1);
      const y = Math.min(Math.max((line.top + line.bottom) / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      return !!hit && line.els.some((el) => el === hit || el.contains(hit) || (hit.contains(el) && hit.closest('a,button,label,summary,[role="button"],[role="tab"],[role="menuitem"]') === hit));
    });
  }
  // A whole-page unit's lines: its text nodes, or for a field the place its words are written in.
  // The words of a text include what is kept as it was inside it (a name, a number, a link to
  // #38122 at the end of a commit message): those move when the words around them change length,
  // so they are covered, kept unseen and uncovered with the rest. (Not the words of another unit.)
  function linesOf(found) {
    if (!found.attr) {
      const all = new Set([...found.owned, ...found.added]);
      for (const top of found.nodes) {
        if (!top.isConnected) continue;
        if (top.nodeType === Node.TEXT_NODE) { if (!ownerOf.get(top) || ownerOf.get(top) === found) all.add(top); continue; }
        if (top.nodeType !== Node.ELEMENT_NODE) continue;
        const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode());) if (!ownerOf.get(node) || ownerOf.get(node) === found) all.add(node);
      }
      return boxes([...all]);
    }
    const el = found.container;
    if (found.attr === 'placeholder' && el.value) return []; // what the reader typed stands there, not the placeholder
    const box = el.getBoundingClientRect();
    if (box.width < 30 || box.height < 8) return [];
    const wide = found.attr === 'placeholder' ? Math.min(box.width - 18, 170) : box.width - 18;
    const line = { left: box.left + 9, right: box.left + 9 + wide, top: box.top + box.height * 0.25, bottom: box.bottom - box.height * 0.25, els: [el], field: true };
    const inWindow = line.bottom > 0 && line.top < innerHeight && line.right > 0 && line.left < innerWidth;
    return !inWindow || document.elementFromPoint((line.left + line.right) / 2, (line.top + line.bottom) / 2) === el ? [line] : [];
  }

  // A change to be seen. lines(): where the words are, switched before and after the change.
  // change(): makes it. valid(): still wanted (the unit may be gone by the time the bar is in).
  function turn(lines, change, valid) {
    // No show where none would be seen or wanted: the change is made on the spot.
    if (still.matches || document.hidden) return change();
    due.push({ lines, change, valid });
    if (!flushTimer) flushTimer = setTimeout(flush, 16);
  }

  function flush() {
    flushTimer = 0;
    const mine = run;
    let batch = due.filter((one) => one.valid());
    due = [];
    if (!batch.length) return;
    // Everything is read before anything is written: one layout for the lot.
    for (const one of batch) one.at = one.lines();
    const seen = (one) => one.at.some((box) => box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth);
    const unseen = batch.filter((one) => !seen(one));
    for (const one of unseen) one.change();
    batch = batch.filter(seen);
    if (!batch.length) return;
    if (unseen.length) for (const one of batch) one.at = one.lines(); // (what changed above the window may have moved what is in it)
    batch = batch.filter((one) => one.at.length).sort((a, b) => a.at[0].top - b.at[0].top || a.at[0].left - b.at[0].left);
    mount();
    const layer = part('layer');
    // (the page's own colours for anything of ours that has none to go by)
    layer.style.colorScheme = getComputedStyle(document.documentElement).colorScheme;
    const tones = new Map();
    const make = (shape, covered) => {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.fill = document.createElement('i');
      if (covered) bar.fill.style.clipPath = OPEN;
      bar.append(bar.fill);
      set(bar, shape, tones);
      layer.append(bar);
      return bar;
    };
    // The same bars from first to last: they come, the words change under them, they go.
    for (const one of batch) {
      one.bars = shapes(one.at).map((shape) => make(shape, false));
      live.add(one);
    }
    let n = 0;
    let last = 0;
    for (const one of batch) {
      for (const bar of one.bars) {
        last = Math.min(n++ * STEP, SPREAD);
        bar.fill.animate([{ clipPath: SHUT }, { clipPath: OPEN }], { duration: COVER, delay: last, easing: EASE_IN, fill: 'both' });
      }
    }
    const drop = (list) => {
      for (const one of list) {
        for (const bar of one.bars) bar.remove();
        live.delete(one);
      }
    };
    // Three parts (遮住 -> 宽度变化 -> 划出): the bar covers the old
    // words; the words change but are kept unseen while the bar, and any box that the words'
    // length sizes (a button, a tag, a paragraph's height), go from the old length to the new one;
    // then the words are let be seen under the bar and it leaves. Before, the words changed at
    // once: Chinese is far shorter than English and English far longer than Chinese, the new words
    // stood out past the bar, and a button jumped to its new size. A batch whose lengths do not
    // change goes straight from the first part to the last.
    // (by the clock, not by the animations' own end: those do not finish in a window that is hidden meanwhile)
    setTimeout(() => {
      drop(batch.filter((one) => mine !== run || !one.valid()));
      batch = mine === run ? batch.filter((one) => one.valid()) : [];
      // The boxes around the words, read before the words change. Up a few levels from where the
      // words are: whatever is not inline, up to the first that is wider than most of the window.
      const around = new Map();
      // And the inline elements that hold words on one line (a label in a button with a count
      // after it, a link in a row): their words change length at once, and whatever follows them
      // on the line would jump. While the length changes such an element is made an inline-block
      // whose width goes from the old to the new, so what follows slides with it.
      const inline = new Map();
      for (const one of batch) {
        for (const line of one.at) {
          for (const el of line.els) {
            if (inline.has(el) || getComputedStyle(el).display !== 'inline') continue;
            const rects = el.getClientRects();
            if (rects.length === 1) inline.set(el, rects[0].width);
          }
        }
        for (const bar of one.bars) {
          for (let el = bar.shape.el, up = 0; el && el !== document.body && el !== document.documentElement && up < 4; el = el.parentElement, up++) {
            if (around.has(el)) continue;
            const display = getComputedStyle(el).display;
            if (display === 'inline' || display === 'contents' || display === 'none') continue;
            around.set(el, el.getBoundingClientRect());
          }
        }
      }
      for (const one of batch) one.change();
      // Every bar on the page is fitted anew, not this batch's alone: a paragraph that is a line
      // shorter now has pulled up what stands below it, and the bars of a batch that came a
      // moment earlier or later are there too. (On a page from the cache the answers come in
      // several batches a few milliseconds apart, and the bars of the first sat half a line
      // above their words once the second had changed its own.)
      // (not asked whether it is still `valid`: that is true of a unit only until its words have changed)
      let moved = false;
      const lines = new Map();
      for (const one of live) {
        lines.set(one, one.lines());
        moved = refit(one.bars, shapes(lines.get(one)), make, tones) || moved;
      }
      const sized = [];
      for (const [el, before] of around) {
        if (!el.isConnected) continue;
        const after = el.getBoundingClientRect();
        const wider = Math.abs(after.width - before.width) > 0.5;
        const higher = Math.abs(after.height - before.height) > 0.5;
        if (wider && after.width < innerWidth * 0.6) sized.push({ el, before, after, wide: true });
        else if (higher) sized.push({ el, before, after, wide: false });
      }
      const slide = [];
      for (const [el, before] of inline) {
        if (!el.isConnected) continue;
        const rects = el.getClientRects();
        if (rects.length === 1 && Math.abs(rects[0].width - before) > 0.5) slide.push({ el, before, after: rects[0].width });
      }
      const resize = moved || sized.length || slide.length ? RESIZE : 0;
      if (resize) {
        // The new words unseen: their own colour made transparent, on each element that holds
        // them (a link inside a sentence has a colour of its own). An animation, not a style: it
        // writes nothing on the page and goes when it is cancelled.
        for (const one of batch) {
          for (const line of lines.get(one) || []) {
            for (const el of line.els) holds.add(el.animate([{ color: 'transparent' }, { color: 'transparent' }], { duration: 1e7, fill: 'both' }));
          }
        }
        // A box sized by its words eases from the old size to the new. Held to one line while it
        // does if its width changes (narrower than its new words, English would wrap inside it
        // and push it two lines high for a moment); a paragraph
        // whose height alone changes eases its height, and what stands below it follows.
        for (const { el, before, after, wide } of sized) {
          const frames = wide
            ? [{ width: `${outer(el, before.width, 'x')}px`, height: `${outer(el, before.height, 'y')}px`, whiteSpace: 'nowrap' }, { width: `${outer(el, after.width, 'x')}px`, height: `${outer(el, after.height, 'y')}px`, whiteSpace: 'nowrap' }]
            : [{ height: `${outer(el, before.height, 'y')}px` }, { height: `${outer(el, after.height, 'y')}px` }];
          holds.add(el.animate(frames, { duration: resize, easing: RESIZE_EASE }));
        }
        for (const { el, before, after } of slide) {
          holds.add(el.animate([{ display: 'inline-block', width: `${before}px`, whiteSpace: 'nowrap', verticalAlign: 'bottom' }, { display: 'inline-block', width: `${after}px`, whiteSpace: 'nowrap', verticalAlign: 'bottom' }], { duration: resize, easing: RESIZE_EASE }));
        }
      }
      setTimeout(() => {
        for (const hold of holds) hold.cancel();
        holds.clear();
        if (mine !== run) return;
        // The words are seen again: every bar is put exactly on its words as they now stand. (A
        // batch that came a few milliseconds after another measured its words while the other's
        // boxes were still easing, and ended a few pixels short of them.)
        for (const one of live) {
          one.lines && shapes(one.lines()).forEach((shape, i) => {
            const bar = one.bars[i];
            if (!bar || (Math.abs(shape.left - bar.shape.left) < 0.5 && Math.abs(shape.right - bar.shape.right) < 0.5 && Math.abs(shape.centre - bar.shape.centre) < 0.5)) return;
            for (const motion of bar.getAnimations()) motion.cancel();
            set(bar, { ...shape, high: bar.shape.high }, tones);
          });
        }
        n = 0;
        let longest = 0;
        for (const one of batch) {
          for (const bar of one.bars) {
            longest = Math.min(n++ * STEP, SPREAD);
            bar.fill.animate([{ clipPath: OPEN }, { clipPath: GONE }], { duration: UNCOVER, delay: longest, easing: EASE_OUT, fill: 'both' });
          }
        }
        setTimeout(() => drop(batch), UNCOVER + longest + 40);
      }, resize + (resize ? 10 : 0));
    }, COVER + last + 10);
  }

  // The width or height a box's own property means, from its outer size (content-box or border-box).
  function outer(el, size, axis) {
    const own = getComputedStyle(el);
    if (own.boxSizing === 'border-box') return size;
    const [a, b] = axis === 'x' ? ['Left', 'Right'] : ['Top', 'Bottom'];
    return size - parseFloat(own[`padding${a}`]) - parseFloat(own[`padding${b}`]) - parseFloat(own[`border${a}Width`]) - parseFloat(own[`border${b}Width`]);
  }

  // The shape of a bar over each line. Its height is not read off the words: 中文 from another
  // font has a box of another height, and a bar that took it would change when the words do. It
  // is 1.3 times the font size (never more than the distance between two lines), centred on the
  // line, the same for any script.
  function shapes(at) {
    const centres = at.map((line) => (line.top + line.bottom) / 2);
    const pitch = Math.min(Infinity, ...centres.slice(1).map((centre, i) => centre - centres[i]).filter((step) => step > 4));
    return at.map((line, i) => ({
      left: line.left - 3, right: line.right + 3, centre: centres[i], el: line.els[0],
      high: line.field ? line.bottom - line.top : Math.min(parseFloat(getComputedStyle(line.els[0]).fontSize) * 1.3, pitch),
    }));
  }
  // The colour words stand on: the nearest behind them that is not see-through. (Over a picture
  // or a gradient this is a flat colour where there is none: the bar shows as a block there.)
  function under(el, tones) {
    if (tones.has(el)) return tones.get(el);
    let colour = 'Canvas';
    for (let at = el; at; at = at.parentElement) {
      const [, , , , alpha = '1'] = getComputedStyle(at).backgroundColor.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/) || [];
      if (+alpha >= 0.9 && getComputedStyle(at).backgroundColor !== 'rgba(0, 0, 0, 0)') {
        colour = getComputedStyle(at).backgroundColor;
        break;
      }
    }
    tones.set(el, colour);
    return colour;
  }
  function set(bar, shape, tones) {
    bar.shape = shape;
    Object.assign(bar.style, { left: `${shape.left + scrollX}px`, top: `${shape.centre - shape.high / 2 + scrollY}px`, width: `${shape.right - shape.left}px`, height: `${shape.high}px` });
    bar.style.setProperty('--under', under(shape.el, tones));
    if (!bar.style.getPropertyValue('--ink')) bar.style.setProperty('--ink', getComputedStyle(shape.el).color);
  }
  // The words have changed under the bars (unseen, while the length changes). Where a line stands
  // where it stood, its bar keeps its height and place and goes from the old words' length to the
  // new (RESIZE ms). A line that is new (the words take more lines than before) gets a bar that
  // grows from nothing at its left; one that is no more has its bar shrink to its left and go.
  // Where the page has moved (a paragraph a line shorter pulls up what is below), the bar is put
  // where its line now is. Says whether any bar is to change its length.
  function refit(bars, now, make, tones) {
    let changed = false;
    const top = (shape, high) => `${shape.centre - high / 2 + scrollY}px`;
    const glide = (bar, from, to) => bar.animate([{ left: `${from.left + scrollX}px`, width: `${Math.max(0, from.right - from.left)}px`, top: top(from, bar.shape.high) }, { left: `${to.left + scrollX}px`, width: `${to.right - to.left}px`, top: top(to, bar.shape.high) }],
      { duration: RESIZE, easing: RESIZE_EASE, fill: 'backwards' });
    now.forEach((shape, i) => {
      const bar = bars[i];
      if (!bar) {
        const made = make(shape, true);
        bars.push(made);
        glide(made, { left: shape.left, right: shape.left }, shape);
        changed = true;
        return;
      }
      const old = bar.shape;
      // (two pixels or a tenth of its height is what another font's box alone can make of it; more
      // is the page having moved: a paragraph above a line shorter, whose height now eases, so the
      // words below go up over the same time, and their bar with them)
      const moved = Math.abs(shape.centre - old.centre) > Math.max(2, shape.high * 0.1);
      if (!moved && Math.abs(shape.left - old.left) < 0.5 && Math.abs(shape.right - old.right) < 0.5) return;
      set(bar, { ...old, left: shape.left, right: shape.right, centre: moved ? shape.centre : old.centre, el: shape.el }, tones);
      glide(bar, old, shape);
      changed = true;
    });
    for (const bar of bars.splice(now.length)) {
      bar.animate([{ width: `${bar.shape.right - bar.shape.left}px` }, { width: '0px' }], { duration: RESIZE, easing: RESIZE_EASE, fill: 'forwards' });
      setTimeout(() => bar.remove(), RESIZE + 20);
      changed = true;
    }
    return changed;
  }

  // --- The one notice that says translating: a ring that fills, a count, then 翻译好了. It stands
  // where the short notices stand, and gives way to one of those while it shows. Shown at once
  // when the reader has just switched the page on; for what is translated later (scrolling, a
  // remembered site opening) only when the wait lasts more than half a second. ---

  let wave = null; // the stretch of waiting under way: { total, at, shown, by }
  let switched = null; // the reader has just switched on: { text } to say when it is done
  let tickTimer = 0;
  let pillTimer = 0;

  function began() {
    wave ||= { total: 0, at: Date.now(), shown: false, by: switched };
    switched = null;
    wave.total++;
    tick();
  }
  function tick() {
    if (!tickTimer) tickTimer = setTimeout(notice, 70);
  }
  function notice() {
    tickTimer = 0;
    if (!wave) return;
    let left = 0, failed = 0;
    for (const found of units) {
      if (found.state === 'queued' || found.state === 'loading') left++;
      else if (found.state === 'error') failed++;
    }
    if (left && !wave.shown && !wave.by && Date.now() - wave.at < 550) return void setTimeout(tick, 200);
    if (!left && !wave.shown && !wave.by) return void (wave = null);
    wave.shown = true;
    pill(left ? { done: wave.total - left, total: wave.total } : { text: failed ? `翻译完成，${failed} 处失败` : wave.by?.text || '翻译完成' });
    if (!left) wave = null;
  }
  function pill(now) {
    mount();
    const box = part('pill');
    clearTimeout(pillTimer);
    box.classList.toggle('done', !!now.text);
    box.querySelector('.say').textContent = now.text || '正在翻译';
    box.querySelector('.count').textContent = now.text ? '' : `${now.done} / ${now.total}`;
    box.querySelector('.arc').style.strokeDashoffset = now.text ? 0 : 50.3 * (1 - (now.total ? now.done / now.total : 0));
    box.hidden = !part('toast').hidden; // (a short notice is in its place: it shows when that one has gone)
    box.dataset.live = '1';
    if (now.text) pillTimer = setTimeout(() => { box.hidden = true; delete box.dataset.live; }, 1400);
  }

  // --- Whole-page mode: what it said. With Option (Alt) held, the page's own words for what is
  // under the pointer are shown in a small box by it; letting go takes the box away. ---

  let pointer = null; // where the pointer was last seen
  let peeking = null; // the unit whose words are shown

  function unitAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const ofField = fieldOf.get(el);
    if (ofField?.state === 'done') return ofField;
    // The text node under the pointer, if we wrote it; else the nearest translated run around the element.
    const node = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y)?.offsetNode : document.caretRangeFromPoint?.(x, y)?.startContainer;
    const ofNode = node && ownerOf.get(node);
    if (ofNode?.state === 'done' && el.contains(node)) return ofNode;
    for (let at = el, up = 0; at && up < 4; at = at.parentElement, up++) {
      for (const found of byContainer.get(at) || []) if (found.state === 'done') return found;
    }
    return null;
  }

  function peek() {
    const found = on && full && pointer ? unitAt(...pointer) : null;
    if (!found) return unpeek();
    mount();
    const box = part('peek');
    box.classList.remove('float');
    if (peeking !== found) {
      box.textContent = found.said;
      if (found.key) box.append(Object.assign(document.createElement('small'), { textContent: '点击修改此处译法' }));
    }
    peeking = found;
    box.hidden = false;
    const { width, height } = box.getBoundingClientRect();
    const [x, y] = pointer;
    box.style.left = `${Math.min(Math.max(8, x + 14), Math.max(8, innerWidth - width - 8))}px`;
    box.style.top = `${y + 22 + height <= innerHeight - 8 ? y + 22 : Math.max(8, y - height - 14)}px`;
  }

  function unpeek() {
    if (!peeking) return;
    peeking = null;
    part('peek').hidden = true;
  }

  document.addEventListener('mousemove', (event) => {
    if (full || hoverKey) pointer = [event.clientX, event.clientY];
    if (floating && !floating.el.contains(event.target)) unfloat();
    if (!full) return;
    if (event.altKey) peek();
    else unpeek();
  }, { capture: true, passive: true });
  document.addEventListener('keydown', (event) => {
    if (full && event.key === 'Alt' && !event.repeat) peek();
  }, true);
  document.addEventListener('keyup', (event) => {
    if (event.key !== 'Alt' || !peeking) return;
    event.preventDefault(); // (on Windows a lone Alt would go to the browser's menu)
    unpeek();
  }, true);
  window.addEventListener('blur', unpeek);
  document.addEventListener('scroll', unpeek, { capture: true, passive: true });

  // --- The hover key: one block, or a button's label, translated on a page in neither mode: after
  // it, in a box that floats by it, or in its place, as the settings page says for each. The key counts
  // when it is let go and nothing else was pressed meanwhile, so Option+T, Option with an arrow or
  // a click, and a letter typed with Option are left alone; and never while the reader is typing. ---

  let hoverKey = ''; // 'Alt', 'Control' or 'Shift'; '' while switched off in the settings
  let hoverText = 'after'; // the `way` for text, and for a button's label
  let hoverButton = 'float';
  let floating = null; // what the floating box is about: { el }
  let alone = false; // the hover key is down, and nothing else has been pressed since

  const typing = (event) => {
    const el = event.composedPath()[0];
    return el instanceof Element && (el.isContentEditable || el.matches('input,textarea,select,[role="textbox"]'));
  };
  document.addEventListener('keydown', (event) => {
    if (event.repeat && event.key === hoverKey) return;
    alone = event.key === hoverKey && !on && !pending && !typing(event)
      && [event.altKey, event.ctrlKey, event.shiftKey, event.metaKey].filter(Boolean).length === 1;
  }, true);
  document.addEventListener('keyup', (event) => {
    const pressed = alone && event.key === hoverKey;
    alone = false;
    if (!pressed || on || pending || !pointer || !hover(...pointer)) return;
    event.preventDefault(); // (on Windows a lone Alt would go to the browser's menu)
  }, true);
  document.addEventListener('mousedown', () => { alone = false; unfloat(); }, true);
  window.addEventListener('blur', () => { alone = false; unfloat(); });
  document.addEventListener('scroll', unfloat, { capture: true, passive: true });

  // The floating box: a translation under what it translates (`by`: an element or a range), the page
  // untouched. It goes when the pointer leaves `el`, with a click, a scroll or the key again.
  async function float(el, by, item, before) {
    unfloat();
    mount();
    const mine = floating = { el };
    const box = part('peek');
    const show = (...nodes) => {
      box.textContent = '';
      box.append(...nodes);
      box.classList.add('float');
      box.hidden = false;
      place(box, by.getBoundingClientRect());
    };
    let text = fromLists(item, el);
    if (text == null) {
      show(Object.assign(document.createElement('span'), { className: 'dots' }));
      const reply = await send({ type: 'translate', engine, items: [item.html], title: document.title, before, ui: el === by ? location.hostname : '' });
      if (floating !== mine) return;
      text = reply.texts?.[0];
      if (!text) {
        unfloat();
        return toast(reply.error || '翻译失败', reply.nokey ? { label: '打开设置', act: () => send({ type: 'openOptions' }) } : null);
      }
    }
    show(build(spaced(text), item.map));
  }

  function unfloat() {
    if (!floating) return;
    floating = null;
    part('peek').hidden = true;
  }

  // A button's words: the text node under the pointer if it says something, else the first that does
  // (the pointer is on the button's edge, its icon, its count).
  function labelIn(button, node) {
    const says = (one) => one?.nodeType === Node.TEXT_NODE && button.contains(one) && /\p{L}/u.test(one.nodeValue.replace(SHORT_NUMBER, ''))
      && !one.parentElement.closest(HOVER_SKIP) && !iconFont(css(one.parentElement)) && one.parentElement.getBoundingClientRect().width >= 4;
    if (says(node)) return node;
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    for (let one; (one = walker.nextNode());) if (says(one)) return one;
    return null;
  }

  // Translates the block at a point, or takes its translation away. True when there was text there.
  function hover(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !document.body?.contains(el)) return false;
    if (floating?.el.contains(el)) {
      unfloat();
      return true;
    }
    styles = new Map();
    wholes = new Map();
    let node = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y)?.offsetNode : document.caretRangeFromPoint?.(x, y)?.startContainer;
    const button = el.closest(BUTTONS);
    const small = !!button && button.textContent.replace(/\s+/g, ' ').trim().length <= BUTTON_CHARS;
    if (small) node = labelIn(button, node);
    const there = [...units].find((found) => (found.out?.isConnected && (found.out.contains(el) || (node && covers(found, node))))
      || (found.full && node && found.state !== 'error' && (ownerOf.get(node) === found || covers(found, node))));
    if (there) {
      if (there.full) revert(there);
      forget(there);
      weed();
      return true;
    }
    const no = el.closest(NO);
    if (no && marked(no)) return false;
    // A button that is a field has no text to put a translation in, and its words are sent with its form.
    if (el.matches(BUTTON_FIELDS)) {
      const plain = el.value.replace(/\s+/g, ' ').trim();
      aimed = el;
      const size = measure(plain, el);
      aimed = null;
      if (!size) return false;
      float(el, el, { html: esc(plain), plain, map: [] }, []);
      return true;
    }
    if (node?.nodeType !== Node.TEXT_NODE) return false;
    let container = node.parentElement;
    while (container !== document.body && container !== button && inline(container)) container = container.parentElement;
    // The nearest text is found from an empty place too: the pointer has to be over its block.
    if (!(small ? button : container).contains(el) || node.parentElement.closest(HOVER_SKIP) || iconFont(css(node.parentElement))) return false;
    warned = false;
    aimed = node;
    pressed = small ? button : null;
    way = small ? hoverButton : hoverText;
    try {
      walk(container);
    } finally {
      aimed = pressed = null;
    }
    if (units.size) {
      document.documentElement.dataset.dzStyle = style;
      watcher.observe(document.body, WATCH);
    }
    return true;
  }

  const covers = ({ first, last }, node) => (first === node || !!(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
    && (last.contains(node) || !!(last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING));

  // What a block says, as the site has it.
  function wordsOf({ first, last }) {
    let words = '';
    for (let node = first; node; node = node === last ? null : node.nextSibling) words += node.textContent;
    return words;
  }

  // The three blocks above it, for DeepSeek: nothing else of the page has been gone over.
  function above(container) {
    const found = [];
    if (engine !== 'deepseek') return found;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    walker.currentNode = container;
    let last = container;
    for (let node, tries = 0; found.length < 3 && tries < 300 && (node = walker.previousNode()); tries++) {
      if (blank(node) || last.contains(node) || node.parentElement.closest(skipSelector) || isTrail(node.parentElement.closest(TRAIL))) continue;
      last = node.parentElement;
      while (last !== document.body && inline(last)) last = last.parentElement;
      if (last.contains(container)) last = node.parentElement;
      found.unshift(around(node));
    }
    return found;
  }

  // Translations whose block the site has since taken away or rewritten go; after the last one
  // nothing of ours is left on the page.
  function weed() {
    dirty.clear();
    for (const found of units) {
      if (found.full && found.state === 'done' ? !stale(found) : found.first.isConnected && wordsOf(found) === found.words) continue;
      if (found.full) revert(found);
      forget(found);
    }
    if ([...units].some((found) => found.out || (found.full && !/same|error/.test(found.state)))) return;
    stop();
  }

  // --- Whole-page mode: setting a translation right. With Option held, a click on a translated
  // label (one piece of text) opens a small form with what it said and what it says now; what the
  // reader writes there is this site's word for it from then on, here and wherever else it stands,
  // and background.js keeps it for good. The click itself never reaches the site. ---

  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick']) {
    document.addEventListener(type, (event) => {
      if (!full || !event.altKey || !peeking?.key || fromUi(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === 'click') mend(peeking, event.clientX, event.clientY);
    }, true);
  }

  // What the unit says now, as one text.
  const shownOf = (found) => (found.attr ? field(found.container, found.attr) || '' : found.owned.map((node) => node.nodeValue).join(' ')).replace(/\s+/g, ' ').trim();

  function mend(found, x, y) {
    unpeek();
    mount();
    const box = part('fix');
    const tail = TAIL.test(found.plain);
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text || '' });
    const input = Object.assign(document.createElement('input'), { type: 'text', value: shownOf(found).replace(tail ? TAIL : /$^/, '').trim(), spellcheck: false });
    input.setAttribute('aria-label', '译法');
    const save = Object.assign(make('button', 'go', '保存'), { type: 'button' });
    const auto = Object.assign(make('button', 'plain', '恢复自动翻译'), { type: 'button' });
    auto.hidden = !fixed.has(found.key);
    const row = make('div', 'row');
    row.append(save, auto);
    // (a new form each time: its listeners go with it)
    const form = make('div', 'form');
    form.append(make('p', 'was', found.said), input, row, make('p', 'note', `${location.hostname} 上的相同词条都会同步更新，并在此网站持续沿用`));
    box.replaceChildren(form);
    box.hidden = false;
    place(box, { left: x, right: x, top: y - 8, bottom: y + 8 });
    input.focus();
    input.select();
    const done = (value) => {
      box.hidden = true;
      setRight(found.key, value);
    };
    save.addEventListener('click', () => input.value.trim() && done(input.value.trim()));
    auto.addEventListener('click', () => done(''));
    // (keys typed here are not the site's: its shortcuts must not hear them)
    for (const type of ['keydown', 'keyup', 'keypress']) {
      form.addEventListener(type, (event) => {
        event.stopPropagation();
        if (type === 'keydown' && event.key === 'Enter' && input.value.trim()) done(input.value.trim());
        if (type === 'keydown' && event.key === 'Escape') box.hidden = true;
      });
    }
  }

  // The reader's word for a text on this site, or with '' no longer: kept, and every place on the
  // page that says it is taken anew.
  async function setRight(key, value) {
    const reply = await send({ type: 'fix', source: key, t: value });
    if (reply?.error) return toast(reply.error);
    if (value) fixed.set(key, value);
    else fixed.delete(key);
    retake(key);
    toast(value ? '已保存，此网站将沿用新译法' : '已恢复自动翻译');
  }

  // Every place on the page that says this is looked at anew, and gets the word that now holds.
  function retake(key) {
    for (const found of [...units]) {
      if (found.key !== key) continue;
      revert(found);
      forget(found);
      if (found.attr) fieldOf.delete(found.container);
      again(found.attr ? found.container.parentElement || document.body : found.container);
    }
  }

  // --- Whole-page mode: what a review would change. background.js has DeepSeek read a site's
  // learned labels as a list now and then; what it names is put to the reader here, one by one,
  // and nothing changes without a yes. A yes makes the word the reader's own for this site. ---

  function showAsks() {
    if (!ui && !asks.length) return;
    mount();
    const box = part('asks');
    if (!on || !full || !asks.length) return void (box.hidden = true);
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className: className || '', textContent: text || '' });
    const button = (className, text, act) => {
      const made = Object.assign(make('button', className, text), { type: 'button' });
      made.addEventListener('click', act);
      return made;
    };
    const answer = (ask, accept) => {
      send({ type: 'decide', source: ask.source, accept });
      asks = asks.filter((other) => other !== ask);
      if (accept) {
        fixed.set(ask.source, ask.t);
        retake(ask.source);
      }
    };
    const list = make('ul');
    for (const ask of asks) {
      const item = make('li');
      const where = make('span', 'where');
      item.addEventListener('mouseenter', () => spot(ask.source, item, where));
      item.addEventListener('mouseleave', () => spot(null, item, where));
      item.addEventListener('click', (event) => { if (!event.target.closest('button')) spot(ask.source, item, where, true); });
      const change = make('div', 'change');
      change.append(make('s', '', ask.was), ' → ', make('b', '', ask.t));
      const row = make('div', 'row');
      row.append(button('go', '采纳', () => { answer(ask, true); showAsks(); }), button('plain', '忽略', () => { answer(ask, false); showAsks(); }));
      item.append(make('div', 'src', ask.source), change, ...(ask.why ? [make('div', 'why', ask.why)] : []), where, row);
      list.append(item);
    }
    const foot = make('div', 'foot');
    foot.append(
      button('go', '全部采纳', () => { for (const ask of [...asks]) answer(ask, true); showAsks(); }),
      button('plain', '全部忽略', () => { for (const ask of [...asks]) answer(ask, false); showAsks(); }),
      button('plain', '稍后', () => { spot(null); box.hidden = true; }),
    );
    spot(null);
    box.replaceChildren(make('h2', '', `DeepSeek 核查了 ${location.hostname} 的译法`), make('p', 'sub', `建议修改 ${asks.length} 处，采纳后将在此网站持续沿用。`), list, foot);
    box.hidden = false;
  }

  // Where on this page a suggestion would change something: while the pointer rests on it, every
  // place that says it is outlined; if none is in the window, a click on the item brings the first
  // one in. Places hidden at the moment (a closed menu) are counted, not outlined.
  let spotting = null;
  function spotRects(key) {
    const rects = [], els = [];
    let hidden = 0;
    for (const found of units) {
      if (found.key !== key || !found.container.isConnected) continue;
      let box;
      if (found.attr) box = found.container.getBoundingClientRect();
      else {
        const range = document.createRange();
        const nodes = found.nodes.filter((node) => node.isConnected);
        if (!nodes.length) continue;
        range.setStartBefore(nodes[0]);
        range.setEndAfter(nodes.at(-1));
        box = range.getBoundingClientRect();
      }
      if (box.width < 1 || box.height < 1) hidden++;
      else { rects.push(box); els.push(found.container); }
    }
    return { rects, els, hidden };
  }
  function spot(key, item, where, go) {
    const layer = ui && part('spots');
    if (!layer) return;
    if (spotting) {
      removeEventListener('scroll', spotting.draw, true);
      removeEventListener('resize', spotting.draw);
      spotting = null;
    }
    layer.replaceChildren();
    layer.hidden = !key;
    if (!key) return;
    const draw = () => {
      const { rects, els, hidden } = spotRects(key);
      layer.replaceChildren(...rects.map((box) => {
        const mark = document.createElement('i');
        Object.assign(mark.style, { left: `${box.left - 3}px`, top: `${box.top - 2}px`, width: `${box.width + 6}px`, height: `${box.height + 4}px` });
        return mark;
      }));
      const seen = rects.filter((box) => box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth).length;
      const far = rects.length && !seen;
      item?.classList.toggle('far', !!far);
      if (!where) return { els, far };
      where.classList.toggle('none', !rects.length);
      where.textContent = !rects.length ? (hidden ? `此页有 ${hidden} 处，目前未显示（可能在收起的菜单里）` : '此页未出现，出现在此网站的其他页面')
        : far ? `此页 ${rects.length} 处，不在当前视野，点击定位` : `此页 ${rects.length} 处，已用绿框标出${hidden ? `（另有 ${hidden} 处未显示）` : ''}`;
      return { els, far };
    };
    spotting = { draw };
    addEventListener('scroll', draw, true);
    addEventListener('resize', draw);
    const { els, far } = draw();
    if (go && far) els[0].scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }

  function actionButton(action, after) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'go';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      action.act();
      after?.();
    });
    return button;
  }

  // --- Selection: a button by the selected text, a card with its translation on click ---

  const MAX_PICK = 3000;
  let selecting = true; // the settings page's switch
  let picked = null; // { text, rect, context }
  let onSelect = null; // told when a card shows its translation (the guide page, welcome.js)
  let asked = 0; // the card shows the answer to the latest request only

  const hide = (name) => {
    if (ui) part(name).hidden = true;
  };

  // The block the selection starts in, without our own translations: what DeepSeek reads to tell
  // which sense of a word is meant.
  function around(node) {
    let block = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    while (block && block !== document.body && inline(block)) block = block.parentElement;
    if (!block) return '';
    let text = '';
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let at; text.length < 600 && (at = walker.nextNode());) if (!at.parentElement.closest('dz-tr')) text += at.nodeValue;
    return text.replace(/\s+/g, ' ').trim().slice(0, 600);
  }

  document.addEventListener('mouseup', (event) => {
    if (!selecting || fromUi(event) || event.button !== 0) return;
    // The selection settles after the event (a click inside an old selection clears it only then).
    setTimeout(() => {
      const selection = getSelection();
      const text = selection?.toString().trim();
      const anchor = selection?.anchorNode;
      const from = anchor && (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement);
      if (!text || selection.isCollapsed || !from || !/\p{L}/u.test(text)
        || from.closest('input,textarea,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],dz-ui,html[data-fp-base] [class^="fp-"],html[data-fp-base] [class*=" fp-"]')) return;
      // Chinese already: nothing to translate.
      const han = count(text, /\p{Script=Han}/gu);
      const words = count(text.replace(/\p{Script=Han}/gu, ' '), /[\p{L}\p{N}]*\p{L}[\p{L}\p{N}]*/gu);
      if (han && han >= words && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return;
      styles = new Map();
      picked = { text, rect: selection.getRangeAt(0).getBoundingClientRect(), context: around(anchor) };
      mount();
      const pick = part('pick');
      pick.hidden = false;
      pick.style.left = `${Math.min(Math.max(8, event.clientX + 8), innerWidth - 42)}px`;
      pick.style.top = `${Math.min(Math.max(8, event.clientY + 12), innerHeight - 42)}px`;
      send({ type: 'warm', engine }); // the click that may follow finds the connection made
    }, 0);
  }, true);

  document.addEventListener('mousedown', (event) => {
    if (fromUi(event)) return;
    hide('pick');
    hide('card');
    hide('fix');
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    hide('pick');
    hide('card');
    hide('fix');
  }, true);
  document.addEventListener('scroll', () => hide('pick'), { capture: true, passive: true });

  async function translateSelection() {
    const { text, rect, context } = picked;
    hide('pick');
    const card = part('card');
    const body = document.createElement('div');
    body.className = 'body';
    const head = document.createElement('div');
    head.className = 'head';
    const label = document.createElement('span');
    label.className = 'engine';
    label.textContent = engine === 'deepseek' ? 'DEEPSEEK' : 'GOOGLE';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭');
    close.addEventListener('click', () => hide('card'));
    head.append(label, close);
    const dots = document.createElement('span');
    dots.className = 'dots';
    body.append(dots);
    card.replaceChildren(head, body);
    card.hidden = false;
    place(card, rect);

    const line = (value, className) => {
      const p = document.createElement('p');
      if (className) p.className = className;
      p.append(value);
      return p;
    };
    const mine = ++asked;
    let reply;
    if (text.length > MAX_PICK) {
      reply = { error: `所选文字过长，单次最多支持 ${MAX_PICK} 个字符` };
    } else {
      // Paragraphs stay paragraphs; DeepSeek also gets the block around the selection, and its
      // answer is cached with that block, since the same word means different things elsewhere.
      const items = text.split(/\n\s*\n/).map((item) => esc(item.replace(/\s+/g, ' ').trim())).filter(Boolean).slice(0, 20);
      const before = engine === 'deepseek' && context && context !== text ? [context] : [];
      reply = await send({ type: 'translate', engine, items, title: document.title, before, salt: before[0] || '', glossary });
    }
    if (mine !== asked || card.hidden) return;
    body.textContent = '';
    for (const translated of reply.texts || []) if (translated != null) body.append(line(build(spaced(translated), [])));
    if (reply.error || !body.childNodes.length) body.append(line(reply.error || '翻译失败', 'bad'));
    else onSelect?.();
    if (reply.nokey) body.append(actionButton({ label: '打开设置', act: () => send({ type: 'openOptions' }) }, () => hide('card')));
    place(card, rect);
  }

  // Under the selection, or above it when there is no room; always inside the window.
  function place(card, rect) {
    const { width, height } = card.getBoundingClientRect();
    const below = rect.bottom + 10;
    const top = below + height <= innerHeight - 8 ? below : rect.top - height - 10 >= 8 ? rect.top - height - 10 : Math.max(8, innerHeight - height - 8);
    card.style.top = `${top}px`;
    card.style.left = `${Math.min(Math.max(8, rect.left), Math.max(8, innerWidth - width - 8))}px`;
  }

  const ready = send({ type: 'hello' }).then((config) => {
    if (config.error) return;
    engine = config.engine;
    style = config.style;
    selecting = config.select;
    ({ hoverKey, hoverText, hoverButton } = config);
    if (config.full && document.contentType !== 'application/pdf') startWhole();
    else if (config.auto) start();
  });

  // Our own PDF reader loads this script as a page script and switches translation itself; the guide
  // page loads it too and follows what the reader tries there.
  if (OWN) {
    window.duizhao = { ready, start, stop, state, glossary: () => glossary, clear: () => { stop(); glossary = ''; hide('pick'); hide('card'); }, set: (config) => { engine = config.engine; }, onSelect: (told) => { onSelect = told; } };
  }

  // While a translated page is being read its engine's connection is kept: a block scrolled to
  // after a pause would otherwise wait a second for a new one (Google, through a proxy).
  setInterval(() => {
    if (on && document.visibilityState === 'visible') send({ type: 'warm', engine });
  }, 90000);

  // A tab showing a PDF hands the file to the reader, which cannot fetch other sites itself:
  // in base64 pieces, since messages carry no binary.
  chrome.runtime.onConnect.addListener(async (port) => {
    if (port.name !== 'pdf' || port.sender?.id !== chrome.runtime.id || document.contentType !== 'application/pdf') return;
    const PIECE = 3 * 1024 * 1024; // a multiple of 3 bytes: every piece is whole base64
    try {
      const file = await (await fetch(location.href)).blob();
      if (!file.size || file.size > 200 * 1024 * 1024) throw new Error('size');
      const total = Math.ceil(file.size / PIECE);
      for (let i = 0; i < total; i++) {
        const url = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file.slice(i * PIECE, (i + 1) * PIECE));
        });
        port.postMessage({ i, total, data: url.slice(url.indexOf(',') + 1) });
      }
    } catch {
      port.postMessage({ error: '无法读取此 PDF，请下载后通过阅读器的「打开文件」打开' });
    }
    port.disconnect();
  });
})();
