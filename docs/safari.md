# 构建 Safari 版（macOS）

`safari/Friends Reader/` 是一个 Xcode 工程，直接引用仓库里的扩展文件，签名仅供本机运行。

1. 用 Xcode 打开 `safari/Friends Reader/Friends Reader.xcodeproj`，构建（⌘B）或运行（⌘R）。
2. 打开一次构建出的 `Friends Reader.app`。
3. Safari → 设置 → 高级：勾选「显示网页开发者功能」；再到「开发者」勾选「允许未签名的扩展」（每次退出 Safari 后需重新勾选）。
4. 设置 → 扩展：勾选 Friends Reader，并允许它访问所有网站。

重新构建后，在扩展设置里取消再勾选一次。Safari 没有自动测试，每次改动需手动检查。
