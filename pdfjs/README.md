# pdf.js

Mozilla's PDF library, copied unchanged from the npm package `pdfjs-dist` 6.5.438 (Apache-2.0,
see `LICENSE`; the decoders in `wasm/` carry their own licences there): `build/pdf.min.mjs`,
`build/pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/`, `wasm/`, `iccs/`. Only `reader.js` uses it.

To update: `npm pack pdfjs-dist@<version>`, unpack, copy the same files over these.
