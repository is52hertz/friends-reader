# Architecture

No build step: the repository root is the extension. `duizhao` and `dz-` in the code are its first name. Every file starts with a comment that says what it does.

| File | Part |
|---|---|
| `background.js` | Service worker: both engines, glossary, cache (IndexedDB), settings for pages, shortcuts, each site's words |
| `builtin.js` | Room for what a copy brings along; empty in this repository |
| `content.js`, `content.css` | On every page: finds the text, asks for translations, puts them in place; hover, selection, notices |
| `labels.js` | Built-in translations of common interface words, for whole-page mode |
| `reader.*`, `pdf-text.js` | PDF reader: pdf.js pages on the left, paragraphs rebuilt from positioned strings on the right |
| `pdf-export.js`, `pdf-content.js` | PDF export: takes glyphs out of a page's content stream and sets the translation there |
| `popup.*`, `options.*`, `welcome.*`, `ui.css` | Popup, settings, first-run guide, their shared theme |
| `tools/`, `test/` | Checks, packaging, the pages the checks run on |

## A translation, from page to page

1. `walk()` finds **units**: runs of text and inline elements on one line of text inside a block. "Inline" is decided by
   computed style, never by tag. `SKIP` is not entered (code, fields, menus…); a unit becomes an HTML fragment in which
   each inline element is `<span i=N>`, code and formulas being marks whose words are only there to be read.
2. Units near the screen are queued, what is on screen first, and go to `background.js` over a port. Closing the port
   stops the request.
3. `background.js` answers from the cache, or asks the engine and passes each paragraph on as it comes. DeepSeek is
   given the title, the paragraphs above and the page's glossary.
4. `build()` turns the marks back into shallow clones of the page's elements. Nothing an engine writes is parsed as HTML.
5. Side by side, the result goes into a `<dz-tr>` after the unit. In whole-page mode the page's own text nodes are
   written and the originals kept, so that switching off restores them.

A `MutationObserver` follows what the site adds or redraws. Our own UI lives in one closed shadow root (`<dz-ui>`), out of
reach of the site's styles.

## Whole-page mode

A label of up to three words keeps the first translation it got on a site (`terms` in IndexedDB); the reader's own correction
always wins. With a DeepSeek key, new labels are reviewed now and then and changes are proposed, never made. The mode
starts after the page has loaded and gone idle, or frameworks that hydrate would find words they did not write.

## PDF export

`pdf-content.js` interprets the page's content stream and gives each glyph its place. The glyphs of a translated paragraph are
left out of the stream, so searching and copying find the translation only. A formula is drawn again from its own glyphs
where the translation has its mark; a translation that lost one is asked for again, then the paragraph keeps its own
words. Text drawn by a form XObject is not found this way and is covered instead.

`fontkit` needs the fonts in `fonts/FRSans-*` as TrueType with every glyph padded to four bytes (`tools/make-fonts.py`).

## Engines

- Google: Cloud Translation v2, `format: html`, which keeps the marks.
- DeepSeek: numbered paragraphs in, `[n] …` lines out, read while they are written. Its prompt must not say that marked
  text may stay as it is: ordinary bold words then stay in English.

## Checks

`tools/e2e.mjs` drives the unpacked extension in Playwright's Chromium. With `FAKE=1`, `tools/fake-engines.mjs` answers in the
engines' place, which shows that the extension works, not that a translation is good: try prompt changes with a real key
(`ENGINE=deepseek DEEPSEEK_KEY=…`). The toolbar popup and the shortcuts cannot be pressed by automation; the checks send
the messages they send.
