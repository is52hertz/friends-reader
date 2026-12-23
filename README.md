# Friends Reader

[English](README.en.md)

把英文网页和 PDF 翻译成中文的浏览器扩展，尽量不打乱原来的排版。适用于 Chrome、Edge 等 Chromium 浏览器，macOS 上也可以自行构建 Safari 版。

![对照翻译：译文显示在每段原文下方](docs/images/side-by-side.png)

## 功能

- **对照翻译**（Option+T / Alt+T）：译文显示在每段原文下方，字体、字号、颜色沿用原文，链接、加粗、代码和公式留在原位。再按一次还原。
- **整页中文**（Mac 为 Option+Shift+T，Windows 和 Linux 为 Alt+Shift+Y）：把一个没有中文版的网站当中文网站用。菜单、按钮和正文原位替换为中文，并记住该网站；同一个词在同一个网站上译法固定，译得不对可以自己改。
- **鼠标悬停翻译**：指向一段文字或一个按钮，单独按一下 Option（Alt），只翻这一处。
- **划词翻译**：选中文字，点击旁边的「译」。
- **PDF 阅读器**：左侧看原页，右侧看逐段译文。
- **导出 PDF**：下载保留原版面的中文 PDF，可选「仅译文」或「左原文、右译文」。图表和公式直接取自原文件；使用 DeepSeek 时表格也会翻译。

## 安装

1. 从 [Releases](https://github.com/is52hertz/friends-reader/releases/latest) 下载 `friends-reader-x.y.z.zip` 并解压，把 `friends-reader` 文件夹放到一个不会删除的位置。
2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择该文件夹。
4. 使用指引会自动打开，按提示填写引擎的 API Key 即可开始使用。

更新时用新版文件覆盖原文件夹，在扩展管理页点击重新加载，再刷新网页。设置会保留。Safari 的构建方法见 [docs/safari.md](docs/safari.md)。

## 翻译引擎

需要自备至少一个 API Key，费用由对应的服务商收取：

| 引擎 | 特点 | 获取 Key |
|---|---|---|
| DeepSeek（推荐，默认） | 结合网页标题与上文，术语更准确，PDF 的表格也能翻 | [platform.deepseek.com](https://platform.deepseek.com/api_keys) |
| Google | 官方 Cloud Translation API，逐段翻译，速度快 | [Google Cloud 文档](https://cloud.google.com/translate/docs/setup) |

建议在 Google Cloud 中把 Key 限制为只能调用 Cloud Translation API，并设置每日额度。Google 这条线路目前只用模拟的接口和无效的 Key 测试过，还没有用有效的 Key 实际翻译过，遇到问题欢迎反馈。

## 隐私

需要翻译的文字会从你的浏览器直接发送至所选引擎。扩展没有自己的服务器，不收集使用数据；API Key 和译文缓存只保存在本机。「整页中文」和「始终对照翻译」记住的网站，每次打开都会自动发送页面文字，包括登录后可见的内容。详见 [PRIVACY.md](PRIVACY.md)。

## 已知限制

- 不处理内嵌框架和网页组件（shadow DOM）里的文字，新版 Reddit 的「整页中文」因此翻不全。
- 加密的 PDF 和扫描件不能导出；没有横线的表格不翻译。
- 目前只翻译成简体中文。

## 参与

欢迎提交问题和改进，请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。代码结构见 [docs/architecture.md](docs/architecture.md)，每版的变化见 [CHANGELOG.md](CHANGELOG.md)，安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 许可

[GPL-3.0](LICENSE)。随附的第三方组件和字体各有许可，见 [THIRD_PARTY.md](THIRD_PARTY.md)。本项目与 Google、DeepSeek 没有隶属关系。
