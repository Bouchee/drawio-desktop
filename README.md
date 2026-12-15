# draw.io Tauri 32.8.0 · macOS arm64

本机版基于 Bouchee/drawio-desktop 的 v32.8.0（729a0ea）。使用原版 drawio 子模块（87d742c）、Rust、Tauri 2 和系统 WKWebView。应用 ID 为 io.github.bouchee.drawio。

## 使用

- 用 ⌘N 新建窗口，用 ⌘O 在新窗口打开本地图纸。⌘S 保存，⇧⌘S 另存为，⌘W 关闭窗口。编辑菜单支持撤销、重做、剪切、复制、粘贴和全选。复制图形时，剪贴板会包含图形 XML。
- 覆盖保存前在同一目录保留上一版，文件名为 `.原文件名.bkp`。在 Finder 中按 ⇧⌘. 查看隐藏文件。备份会随每次写入更新，包括自动保存。请勿将此文件名另作他用。
- 每 1.5 秒检查当前文件的磁盘版本。若发现外部改写，请另存为新文件再合并。备份写入失败会中止覆盖。
- 对未保存的修改，每 2 秒尝试在 `~/Library/Application Support/io.github.bouchee.drawio/drafts` 写入草稿。异常退出后，重新启动会将草稿作为独立副本打开。请检查内容后另存。最近一次写入后的更改可能丢失。备份和草稿含有图纸内容。
- 从“文件”菜单导出 PNG、SVG 或 PDF。需要再次编辑 PDF 时，请勾选包含图纸副本。该选项默认关闭。PDF 对应各页的打印预览，使用最高约 200 DPI 的栅格图，文字不可搜索。⌘P 打开分页预览，再点打印进入 macOS 打印面板。
- 在编辑器的自定义字体对话框选择本机字体。另一台设备缺少该字体时，文字可能发生替换。

## 本地开发

在配有 Xcode Command Line Tools、Rust stable 和 Node.js 的 Apple Silicon Mac 上执行以下命令。

```sh
git submodule update --init --depth 1
npm ci
npm start
```

用 `npm start -- /absolute/path/to/file.drawio` 打开文件。构建和测试请依次执行。

```sh
npm test
npm run smoke
npm run build
app="src-tauri/target/aarch64-apple-darwin/release/bundle/macos/draw.io Tauri.app"
node src/test/assets.mjs dist "$app"
node src/test/benchmark.mjs "$app"
```

- `npm test` 运行 Rust 文件保护测试及 legacy 上游测试。上游测试只覆盖旧代码。
- `npm run smoke` 启动真实 WebView，使用临时文件和独立的 AppKit 粘贴板。测试替代了文件选择与关闭确认。测试会强制终止一个专用子进程，检查两份草稿恢复结果。锁屏时，测试以窗口标识模拟焦点归属。日志会标明 `TEST simulated focus`。
- `npm run build` 生成本机临时签名的应用。未使用 Developer ID 签名，未经过 Apple 公证。重新构建后请使用 target 下的新包。
- 资源检查会核对应用内嵌的文件路径。性能脚本启动应用三次，记录编辑器就绪时间、延迟两秒采样的画布状态和主进程 RSS。RSS 不含独立的 WebKit 进程。

## 代码位置

`prepare.mjs` 从子模块筛选离线资源，注入 `src/menu.js`、`src/export.js` 和 `src/desktop.js`。Rust 入口为 `src-tauri/src/main.rs`。上游共用脚本仍含环境判断。Electron 专用前端文件、旧主进程和打包工具未进入应用。

保留上游授权及 [legacy 参考实现](legacy/README.md)。未接入旧版 CLI 批量导出、自动更新、在线服务和插件。

## 本机测量记录（2026-12-15）

在同一台 Apple Silicon Mac 上用单节点中文图纸启动各版本三次。下表记录中位数。未清空系统缓存。

| 指标 | 30dfd0d | bf4d444 |
| --- | ---: | ---: |
| 应用占用（KiB） | 49,868 | 38,324 |
| 编辑器就绪（毫秒） | 444 | 429 |
| 画布采样（毫秒） | 2,681 | 2,627 |
| 主进程 RSS（KiB） | 147,856 | 153,920 |

新版三次就绪时间为 1,014、429、423 毫秒。首次启动较慢。样本不足以推断普遍的启动性能提升。主进程 RSS 增加约 4.1%。三个样本均渲染出测试节点。锁屏条件下的快捷键测试使用真实 AppKit 菜单和模拟焦点。未进行物理按键或纸张打印测试。

## 解锁后双窗口复测（2026-12-15）

在解锁的 macOS 会话执行 `npm run smoke -- --windows`。主窗口和新窗口先后取得真实键盘焦点。测试向 AppKit 菜单发送 ⌘A 事件，两次均选中目标窗口的图形。日志包含两条 `PASS native Cmd+A`，未出现 `TEST simulated focus`。

跨窗口图形复制粘贴、纯文本粘贴及两份草稿恢复均通过。测试使用独立的 AppKit 粘贴板，未改写系统通用剪贴板。
