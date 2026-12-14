# draw.io Tauri 32.8.0 · macOS arm64

基于 Bouchee/drawio-desktop 的 v32.8.0（729a0ea），使用原版 drawio 子模块（87d742c）、Rust、Tauri 2 和系统 WKWebView。仅面向 Apple Silicon 本地开发。应用 ID 为 io.github.bouchee.drawio，与原版分开。

## 本地启动

在安装了 Xcode Command Line Tools、Rust stable 和 Node.js 的 Apple Silicon Mac 上运行以下命令。

```sh
git submodule update --init --depth 1
npm ci
npm start
```

用 `npm start -- /absolute/path/to/file.drawio` 打开文件。首次保存使用 macOS 文件选择器。单窗口编辑时，打开另一份图纸前请先保存。遇到外部修改冲突请另存为，再合并更改。

## 构建和测试

- `npm run build` 生成本机临时签名的 `src-tauri/target/aarch64-apple-darwin/release/bundle/macos/draw.io Tauri.app`。没有 Developer ID 签名和 Apple 公证。仓库根目录下 release 是本次交付的副本，重新构建后请使用 target 下的新包。
- `npm test` 运行 Rust 文件保护测试及 legacy 中的上游回归测试。上游测试只验证保留的旧代码。
- `npm run smoke` 在独立的 Cargo smoke 配置中启动真实 WebView，用临时图纸测试取消、保存、首次绑定文件及重新打开。文件选择交互由测试替代。构建和测试请依次执行。
- 以环境变量 `DRAWIO_DIAGNOSTICS=1` 运行包内 Contents/MacOS/drawio-tauri 可在标准错误查看初始化、画布与节点统计。

## 代码位置和范围

prepare.mjs 复制本地编辑器资源并插入 src/desktop.js，不改动 drawio 子模块。Rust 入口为 src-tauri/src/main.rs。原 Electron 代码、构建配置及旧工作流存放于 legacy，均不参与应用构建和启动。

支持本地图纸编辑、文件打开与保存、另存为，以及将编辑器生成的数据交给原生保存窗口。旧版 Electron 命令行批量导出、自动更新、在线服务及插件没有接入。未逐项验证所有导入导出格式、打印或锁屏外的视觉效果。

保留上游授权文件。旧版说明见 [legacy/README.md](legacy/README.md)。
