# draw.io Tauri 32.8.0 · macOS arm64

本机版基于 Bouchee/drawio-desktop 的 v32.8.0（729a0ea）。使用原版 drawio 子模块（87d742c）、Rust、Tauri 2 和系统 WKWebView。应用 ID 为 io.github.bouchee.drawio。

## 使用

- 用 ⌘N 新建窗口，用 ⌘O 在新窗口打开本地图纸。⌘S 保存，⇧⌘S 另存为，⌘W 关闭窗口。编辑菜单支持撤销、重做、剪切、复制、粘贴和全选。复制图形时，剪贴板会包含图形 XML。
- ⌥⌘X 将选区复制为 PNG，方便向办公软件粘贴。⌘D 创建副本，⌘G 组合，⇧⌘U 取消组合。显示菜单支持网格和参考线。窗口尺寸和位置由 macOS 按窗口次序记忆。
- 用“文件”中的本地图形库命令新建或打开图形库。保存后下次启动会恢复图形库，关闭可移除记录。打开 Visio VSDX、Mermaid MMD 或 MERMAID 时生成独立图纸，保存时请选择新文件。
- 点击 HTTP、HTTPS 或邮件链接后，确认再交给系统打开。通过“显示 → 打开字体册”管理本机字体。切回窗口后刷新字体列表，不在线下载字体。
- 覆盖保存前在同一目录保留上一版，文件名为 `.原文件名.bkp`。在 Finder 中按 ⇧⌘. 查看隐藏文件。备份会随每次写入更新，包括自动保存。请勿将此文件名另作他用。
- 每 1.5 秒检查当前文件的磁盘版本。仅元数据变化时继续编辑。内容变化且本地无修改时自动刷新。双方都有修改时，可在提示中选择合并或另存为。若同一图形均被修改，或页面结构冲突，请另存后手动处理。备份写入失败会中止覆盖。
- 对未保存的修改，每 2 秒尝试在 `~/Library/Application Support/io.github.bouchee.drawio/drafts` 写入草稿。异常退出后，重新启动会将草稿作为独立副本打开。请检查内容后另存。最近一次写入后的更改可能丢失。备份和草稿含有图纸内容。
- 从“文件”菜单导出 PNG、SVG 或 PDF。需要再次编辑 PDF 时，请勾选包含图纸副本。该选项默认关闭。PDF 可按页或选区导出，调整缩放、边距、裁剪、网格、便签、透明背景及横纵分纸。含图纸的 PDF 原位保存时会沿用本版写入的渲染设置。WebKit 按 SVG 生成页面。普通文字可搜索，位图、公式及转轮廓文字不保证可搜索。⌘P 打开分页预览，再点打印进入 macOS 打印面板。
- 在编辑器的自定义字体对话框选择本机字体。另一台设备缺少该字体时，文字可能发生替换。

### 文件同步与 PDF 编辑

- 在“文件”菜单选择“同步磁盘文件”主动检查。选择“恢复上一版”会打开独立副本，检查后再另存。仅保留上一次覆盖前的版本。同步依据本机文件，不连接 OneDrive 云端版本历史。
- “最近打开”记录最近 12 个本地路径，可清空。文件改名、移动或未下载时，请先在 Finder 确认文件可用性。
- 使用 ⌘O 打开含图纸数据的 PDF，⌘S 将重新生成整份 PDF 并保留图纸数据。第三方批注、签名或其他附加内容可能丢失，请保留原件。普通 PDF 不能作为图纸编辑。
- “文件”中的“PDF 自动保存设置”单独控制 PDF 自动保存，默认关闭。启用后每次保存都重新渲染。导出时指定的范围只包含选中页，勾选嵌入时也只嵌入这些页。

## 命令行与自动化

在仓库根目录执行下列示例。命令行使用本机隐藏 WebView，需要 macOS 图形会话。路径有空格时请加引号。

```sh
exe="release/draw.io Tauri.app/Contents/MacOS/drawio-tauri"
"$exe" --help
"$exe" -x -a -e --crop -o "整图.pdf" "设计.drawio"
"$exe" -x -g 2..3 -o "选页.pdf" "设计.drawio"
"$exe" -x -p 1 -t --width 1600 -o "首图.png" "设计.drawio"
"$exe" -x -l 0,2 --embed-svg-images --embed-svg-metadata -o "图层.svg" "设计.drawio"
"$exe" -xr -k --timeout 60 -f pdf -o "输出" "图纸目录"
"$exe" -x -u -o "导入.xml" "流程.mmd"
```

- 输入支持 drawio、dio、XML、含图纸的 PNG/SVG/PDF、Mermaid、CSV 和 VSDX。目录扫描和最近文件还识别 VSTX、VSSX 及二进制 VSD、VST、VSS。离线导入不支持 VDX 和 VSX。转换结果取决于上游格式解析器。输出支持 PDF、PNG、JPEG、SVG、XML、HTML 和 JSON。
- 单文件指定输出扩展名时，扩展名优先于 `-f`。批量导出保留相对目录。递归扫描跳过隐藏项和符号链接。建议使用独立的输出目录。目标已存在时默认替换，`-k` 跳过已有文件。拒绝覆盖输入文件和重复输出路径。
- 页码从 1 开始，图层从 0 开始。图像和 PDF 默认第一页，XML 默认全部页。PNG/JPEG 每次选一页。用 `-a` 导出全部页或 `-g 2..4` 选择连续页。用 `-e` 嵌入可编辑图纸。透明 PDF 需要 macOS 14 或更新版本。
- 退出码 0 表示完成或按要求跳过，1 表示转换或文件处理失败，2 表示参数解析失败。单个渲染失败后继续处理队列。建议自动化任务显式设置 `--timeout`，默认 0 表示不限时。进度写入标准输出，错误写入标准错误。
- 启动时 `-c` 打开空白图纸，`-z 1.25` 将界面放大至 125%。`--normalize` 修复模型，`--layout verticalFlow` 对当前页应用布局。这两种启动操作会修改当前图纸。启用自动保存时，修改可能写回原文件。需要保留原图时，请打开副本。导出按所选首图执行布局。按层导出可用 `--all-layers-bounds` 对齐尺寸。`--svg-theme` 是 `--theme` 的别名。HTML 高级参数和自动更新未纳入本版。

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
node src/test/cli.mjs "$app/Contents/MacOS/drawio-tauri"
node src/test/benchmark.mjs "$app"
```

- `npm test` 运行 Rust 文件保护测试及 legacy 上游测试。上游测试只覆盖旧代码。
- `npm run smoke` 启动真实 WebView，使用临时文件和独立的 AppKit 粘贴板。测试替代了文件选择与关闭确认。测试会强制终止一个专用子进程，检查两份草稿恢复结果。锁屏时，测试以窗口标识模拟焦点归属。日志会标明 `TEST simulated focus`。
- `npm run build` 生成本机临时签名的应用。未使用 Developer ID 签名，未经过 Apple 公证。重新构建后请使用 target 下的新包。
- 资源检查会核对应用内嵌的文件路径。性能脚本启动应用三次，记录编辑器就绪时间、延迟两秒采样的画布状态和主进程 RSS。RSS 不含独立的 WebKit 进程。

## macOS 新版简约界面 Fusion

公开源码不含 Fusion。默认构建使用公开版界面。若本机已有同版本的官方 macOS 应用，构建时可指定它的路径。

```sh
export DRAWIO_FUSION_APP="/Volumes/MACSSD/Applications/draw.io.app"
npm run build
app="src-tauri/target/aarch64-apple-darwin/release/bundle/macos/draw.io Tauri.app"
node src/test/assets.mjs dist "$app"
node src/test/benchmark.mjs "$app"
```

此构建每次启动编辑器时选择 Fusion。命令行导出不指定主题。构建会核对官方签名、版本及资源摘要。验证失败时停止构建。原应用保持不变。请勿将本机提取的资源或生成的应用提交到仓库。使用 `unset DRAWIO_FUSION_APP` 后重新构建可恢复公开版界面。

## 代码位置

`prepare.mjs` 从子模块筛选离线资源，注入菜单、导入、导出、命令行、文件同步和桌面适配脚本。Rust 入口为 `src-tauri/src/main.rs`。上游共用脚本仍含环境判断。Electron 专用前端文件、旧主进程和打包工具未进入应用。

保留上游授权及 [legacy 参考实现](legacy/README.md)。未接入自动更新、在线服务和外部插件。

## 第四阶段本机测量记录（2026-12-15）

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

## 2026-12-15 Mac 自用版与官方 Electron 32.8.0 对照

在同一台 Apple Silicon Mac 上交替运行三次，时间与内存取中位数。首窗按系统报告第一个可见的大窗口计时，窗口出现三秒后采样主进程 RSS。两个版本沿用各自的窗口尺寸。首窗出现时编辑器可能仍在加载。系统 WebKit 和 Electron 辅助进程均未计入主进程内存。

| 指标 | Tauri | Electron |
| --- | ---: | ---: |
| 应用磁盘占用（KiB） | 39,528 | 408,632 |
| 首窗出现（毫秒） | 162 | 282 |
| 主进程 RSS（KiB） | 153,104 | 200,160 |
| 启动命令行到 SVG 导出结束（秒） | 0.55 | 0.47 |

两版分别生成两页中文图纸和内嵌图纸的 PDF，另一版成功读回两页文字。该项检查未覆盖复杂图形的像素一致性和 Windows 环境。OneDrive 同步目录实测覆盖本地文件替换与并发写入保护。菜单回归使用模拟焦点和独立 AppKit 剪贴板，未在 Office 或 Keynote 中实测。

关闭两个版本的窗口后，在仓库根目录执行以下命令复测。窗口测试会打开并关闭测试进程。

```sh
app="release/draw.io Tauri.app"
electron="/Volumes/MACSSD/Applications/draw.io.app"
node src/test/interop.mjs "$app" "$electron"
swift src/test/window.swift "$app/Contents/MacOS/drawio-tauri" "$electron/Contents/MacOS/draw.io"
```

## 2026-12-15 SVG 命令行优化后复测

上表的 0.55 秒来自优化前的版本。以下结果来自同机交替执行五轮的中位数，单位为毫秒。计时覆盖启动进程到退出，未测已打开的编辑器菜单。

| 输入 | 旧版 962f23a | 新版 b6af718 | Electron 32.8.0 |
| --- | ---: | ---: | ---: |
| 单图，1 个图元 | 533 | 391 | 458 |
| 单图，500 个图元 | 598 | 431 | 519 |
| 同一次调用，6 张单图元图纸 | 2095 | 412 | 1299 |

新版使用无工具栏的编辑器，直接传输 SVG 文本。连续导出 drawio、dio 和 XML 时复用隐藏窗口。失败后重新创建窗口。其他格式仍使用独立窗口。保留字体等待和写盘前的目标检查。

运行 `node src/test/svg-bench.mjs "$old" "$new" "$electron"`，三个参数均为可执行文件路径。脚本核对新旧 Tauri 文件内容，只忽略随机生成的 SVG 标识。Electron 仅检查输出数量和 viewBox。可设置 `DRAWIO_PROFILE=1` 采集分段时间。标准错误中 Rust 的 @ 时间戳单位为微秒，SVG_TIMING 的网页时间戳单位为毫秒，均以 Unix 纪元为起点。
