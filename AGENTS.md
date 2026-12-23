# Instructions for coding agents

Friends Reader: an MV3 browser extension that translates pages and PDFs into Simplified Chinese. Plain JavaScript, no
build step, no framework. Read `docs/architecture.md` first, then the header comment of the file you change.

- Run `npm run check` and `npm test` after every change; neither needs network or a key.
- Keep rules general; a rule for one site only adds to them (`SITES` in `content.js`).
- A translation or a style must not make the page bigger than its own lines need, nor move what is the page's.
- Engine output is never parsed as HTML: only our own marks are read (`build()`).
- Keys are read in `background.js` only; content scripts and pages never see them. Never commit or log one;
  `builtin.js` stays empty here.
- Say in the UI and in `PRIVACY.md` what is sent to an engine and when, if a change alters it.
- Code, comments and commits in English (Conventional Commits); UI text in written Simplified Chinese.
- No new dependency without asking. A new extension file goes into `tools/pack.py` and the Safari project.

## Code Review Rules

### What leaves the browser

- Flag a new host, permission or content-script match in `manifest.json`, and any request to an address other than the
  two engines'. It widens what the extension can reach for everyone who has it installed.
  Safe path: agreed on in an issue first, and written in `PRIVACY.md`.
- Flag page text sent to an engine before the reader has asked for it (a mode switched on, a remembered site, the hover
  key, a selection's button), and anything sent beyond what `PRIVACY.md` lists. Fields and editable text are never sent.

### Keys and foreign text

- Flag an API key that can reach a content script, a web page, a log or an error shown on a page.
- Flag engine output or page text parsed as HTML or run as code. Safe path: `build()` in `content.js`, which reads only
  our own marks and sets the rest as text.

### Supply chain

- Flag a change to `.github/workflows/`, `pdfjs/`, `pdflib/` or the dependencies in a pull request that is about
  something else, and any workflow that gives a pull request's code secrets or write access.
