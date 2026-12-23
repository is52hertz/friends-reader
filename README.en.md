# Friends Reader

[中文](README.md)

A browser extension that translates web pages and PDFs into Simplified Chinese and leaves their layout alone. For
Chrome, Edge and other Chromium browsers; a Safari build can be made on macOS.

- **Side by side** (Alt+T): each paragraph's translation under it, in its own font and size.
- **Whole page in Chinese** (Option+Shift+T on a Mac, Alt+Shift+Y elsewhere): menus, buttons and text replaced in place, remembered by site, with stable wording.
- **Hover**: point at a paragraph or a button and press Alt on its own.
- **Selection**: select text and click 译.
- **PDF reader**, and **PDF export** with the file's own layout: the translation alone, or beside the original.

Install the zip from [Releases](https://github.com/is52hertz/friends-reader/releases/latest) as an unpacked extension. You need your own API key:
DeepSeek (the default), or Google Cloud Translation (so far tested against a stand-in only, not with a valid key). Text to be translated goes from your browser straight to that
engine; there is no server of ours and no telemetry ([PRIVACY.md](PRIVACY.md), in Chinese).

The interface, the documentation and most discussion are in Chinese; code, comments and commits are in English, and issues in
English are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/architecture.md](docs/architecture.md). Licence: [GPL-3.0](LICENSE).
