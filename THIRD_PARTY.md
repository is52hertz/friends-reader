# 第三方组件

| 组件 | 位置 | 许可 |
|---|---|---|
| [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438 | `pdfjs/` | Apache-2.0，见 `pdfjs/LICENSE`；其中的解码器另有许可，见 `pdfjs/wasm/` |
| [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 | `pdflib/pdf-lib.min.js` | MIT，见 `pdflib/LICENSE-pdf-lib.md` |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) 1.1.1 | `pdflib/fontkit.umd.min.js` | MIT，见 `pdflib/LICENSE-fontkit.md` |
| [Nunito](https://github.com/googlefonts/nunito) | `fonts/Nunito.ttf` | SIL OFL 1.1，见 `fonts/OFL.txt` |
| [Noto Sans SC](https://github.com/notofonts/noto-cjk) 的子集，更名为 FR Sans | `fonts/FRSans-*.ttf` | SIL OFL 1.1，见 `fonts/OFL-NotoSansSC.txt`；由 `tools/make-fonts.py` 生成 |

测试使用 [Playwright](https://github.com/microsoft/playwright)（Apache-2.0），不随扩展分发。
