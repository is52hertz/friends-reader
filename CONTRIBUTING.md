# 参与贡献

## 提交问题

- 使用问题模板，写明浏览器、系统、扩展版本、引擎和网址。排版问题请附截图。
- **不要贴 API Key**，也不要贴登录后才能看到的私人内容。
- 译文质量问题请写明原文、现在的译文和你期望的译文。
- 较大的改动请先开一个问题讨论，免得白做。

## 开发

没有构建步骤：改完文件，在扩展管理页点击重新加载，再刷新网页即可。

```bash
git clone https://github.com/is52hertz/friends-reader.git && cd friends-reader
npm ci                                      # 只有测试用的 Playwright
npx playwright install chromium
npm run check                               # 语法、文件清单、是否误带 Key
npm test                                    # 浏览器里的整套检查，使用本地的假引擎，不需要网络和 Key
PART=hover FAKE=1 node tools/e2e.mjs        # 只跑一部分：guide / page / hover / places / app
FAKE=1 node tools/e2e.mjs 某篇论文.pdf /tmp/shots   # PDF 阅读器与导出
```

测试需要 Node.js 22 以上和 `openssl`。加载已解压的扩展时，请直接选择仓库根目录。

## 提交 PR

- 一个 PR 只做一件事，说明改了什么、为什么；界面改动附前后截图。
- 修复问题时，请在 `test/` 的页面和 `tools/e2e.mjs` 里加一条能重现它的检查。
- 规则先求通用，针对单个网站的规则只作补充。
- 样式不能把网页撑大或挪动网页自己的内容。
- 代码、注释和提交说明用英文；界面文字用简体中文的书面语。
- 不引入新的第三方依赖，确有需要请先讨论。不要提交任何 Key。
- 新增扩展文件时，同时加入 `tools/pack.py` 的清单和 Safari 工程（`npm run check` 会提醒）。

提交即表示你同意以 GPL-3.0 授权你的贡献。

## 维护方式

主要开发在维护者的私有仓库进行，再同步到这里，所以会看到名为 `Sync` 的提交。合并的 PR 会先带回私有仓库，不会被之后的同步覆盖，你的提交记录也会保留。

发布新版本：`manifest.json` 和 `CHANGELOG.md` 写好版本号后，推送标签 `vX.Y.Z`，GitHub Actions 会测试、打包并发布。
