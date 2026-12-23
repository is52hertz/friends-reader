# pdf-lib and fontkit

Copied unchanged from npm, used by `pdf-export.js` only (loaded when a PDF is first exported):

- `pdf-lib.min.js`: `pdf-lib` 1.17.1 (`dist/pdf-lib.min.js`), MIT, see `LICENSE-pdf-lib.md`.
- `fontkit.umd.min.js`: `@pdf-lib/fontkit` 1.1.1 (`dist/fontkit.umd.min.js`), MIT per its `package.json`
  (the package carries no licence file; a fork of https://github.com/foliojs/fontkit).

To update: `npm pack` both, copy the same files over these, run `tools/e2e.mjs` with a PDF.
