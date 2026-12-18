# Margin

基于 [Excalidraw](https://github.com/excalidraw/excalidraw)（npm 包 `@excalidraw/excalidraw`）的科研草稿本，用 Tauri 打包成 macOS / Windows 桌面应用。触控板手写只支持 macOS，其他功能两个平台一致。

名字取自费马写在书页边上的那句话：「我有一个绝妙的证明，可惜页边太窄写不下。」

## 安装

### macOS

从 [Releases](https://github.com/pride7/margin/releases) 下载 `Margin_<版本>_aarch64.dmg`（Apple Silicon 的 Mac），打开后把 Margin 拖到「应用程序」。

应用没有经过苹果公证，第一次打开会被系统拦下：到「系统设置 → 隐私与安全性」底部点「仍要打开」。如果提示「已损坏」，在终端运行：

```sh
xattr -dr com.apple.quarantine /Applications/Margin.app
```

### Windows

从 [Releases](https://github.com/pride7/margin/releases) 下载 `Margin_<版本>_x64-setup.exe`（装到当前用户，不需要管理员权限）或 `Margin_<版本>_x64_en-US.msi`，装一个就行（Windows 版从 v0.2.0 起提供）。需要 WebView2 运行时，Windows 10/11 一般自带。

安装包没有代码签名，第一次运行时 SmartScreen 会拦下：点「更多信息 → 仍要运行」。

## 运行

```sh
npm install
npm run tauri dev     # 开发模式，打开桌面窗口
npm run tauri build -- --bundles app   # 打包成 .app，产物在 src-tauri/target/release/bundle/macos/
scripts/build-dmg.sh                   # 打包并制作 dmg 安装包，产物在 src-tauri/target/release/bundle/dmg/
npm run tauri build   # 在 Windows 上：打包成 .msi 和 -setup.exe，产物在 src-tauri/target/release/bundle/msi/ 和 nsis/
npm run dev           # 只在浏览器里调试界面（草稿存在 localStorage，不写文件）
```

需要 Node.js 和 Rust 工具链；Windows 上还要装 Visual Studio 的 C++ 生成工具（Rust 的 MSVC 工具链要用）。Windows 第一次打包时，Tauri 会从 GitHub 下载 WiX 和 NSIS，需要联网。

## 草稿与自动保存

- 草稿是「文稿」目录下 `ResearchDrafts` 里的 `.excalidraw` 文件（macOS 是 `~/Documents/ResearchDrafts`，Windows 是「文档」文件夹里的 `ResearchDrafts`，被 OneDrive 接管时在 OneDrive 里；侧栏底部显示实际位置），可以直接在 Finder / 资源管理器里管理，也能用 excalidraw.com 打开。设置环境变量 `RESEARCH_DRAFT_DIR` 可以换目录。
- 停笔 1 秒后自动保存；连续绘制时最多每 5 秒保存一次。切换草稿、窗口失焦、关闭窗口和 ⌘Q 退出前也会保存。
- 写入是原子的：先写临时文件再改名，写到一半崩溃也不会损坏原文件。
- 新草稿在画下第一笔时才创建文件。
- 把 `.excalidraw` 文件拖进窗口，会导入为一份新草稿，不会覆盖当前草稿。
- ⌘⌫ 一键清空画布，不弹确认，⌘Z 可撤销。注意清空也会自动保存，关闭应用后就无法撤销了；想保留旧内容另起一页，用 ⌘N 新建草稿。

## 按住 D 书写

用鼠标写字时不用一直按着左键：

- 选画笔工具（P 或 7），鼠标移到要写的地方，按住 D 再移动鼠标就出墨，松开 D 收笔。按住左键拖动的画法照样能用。
- 只在画笔工具下拦截 D；其他工具下 D 仍是 Excalidraw 的菱形工具。按物理键位判断，中文输入法打开时也能用。
- 鼠标在侧栏、工具栏等界面上时按 D 不出墨。书写中点鼠标、按别的键或切到别的应用，都会先收笔。
- 每一笔是一个撤销步骤；颜色、粗细沿用 Excalidraw 当前设置。

## 触控板手写

把 Mac 触控板当数位板用：整块触控板一一对应整个画布，手指按到哪里就画到哪里。只支持 macOS：Windows 上没有能拿到手指绝对位置的对应接口，点「✍ 手写」只会提示不支持。

- 按 `` ` ``（Esc 下面的键）或点顶栏「✍ 手写」进入；再按 `` ` `` 或 Esc 退出。
- 进入后收起侧栏、隐藏工具栏，整个画布都是纸；退出时恢复。书写区保持触控板的长宽比，字不会变形。
- 单指按下即落笔，抬起收笔；比「落笔力度」轻的接触只显示位置、不出墨。双指平移、捏合缩放画布，想写得更细就放大。
- ⌘,（或菜单「手写设置…」）可以调落笔力度和平滑程度。设置面板里有实时力度条：手指按在触控板上，越过竖线就会出墨。
- 颜色、粗细沿用 Excalidraw 当前设置（想要细线，先退出手写、在属性面板里选细描边）。⌘Z 按整笔撤销。
- 每个触点都保留，并做了轻度平滑、去掉抬指时的小尾巴。
- 手写模式下系统光标被冻结、真实点击被屏蔽，避免误触。切到别的应用时自动退出。
- 触点来自 macOS 私有框架 MultitouchSupport（运行时加载）。系统升级后若失效，只影响这个功能。

## 公式

- ⌘E（或顶栏「∑ 公式」）打开公式框，输入 LaTeX，下方实时预览。Enter 插入，Shift+Enter 换行，Esc 取消。
- 公式插入到鼠标所在位置；鼠标不在画布上时插入到视口中心。字号和颜色跟随当前的文字字号和描边颜色。
- 选中公式后按 Enter、⌘E 或双击，可以再次编辑。手动缩放过的公式，编辑后保持缩放后的大小。
- 公式用 MathJax 渲染成 SVG，以图片元素存在草稿里；LaTeX 源码存在元素的 `customData.latex` 中。
- 支持 AMS、mathtools、physics、mhchem（`\ce{}`）、braket、cancel 等常用宏包。

| 快捷键 | 作用 |
|---|---|
| ⌘S | 立即保存 |
| ⌘N | 新建草稿 |
| ⌘⌫ | 清空画布（⌘Z 可撤销；手写模式下也能用） |
| ⌘E | 插入 / 编辑公式 |
| 按住 D | 画笔工具下移动鼠标书写，松开收笔 |
| ` | 进入 / 退出触控板手写 |
| ⌘, | 手写设置 |

Windows 上把 ⌘ 换成 Ctrl（⌘⌫ 即 Ctrl+Backspace），界面里显示的快捷键也会跟着平台变。

## 代码结构

```
src/
  App.tsx          界面：Excalidraw、草稿侧栏、保存状态、快捷键
  autosave.ts      自动保存：变更检测、防抖、写入队列
  storage.ts       存储接口（Tauri 文件 / 浏览器 localStorage）
  platform.ts      按平台显示快捷键（⌘ / Ctrl）和文件管理器名称
  useKeyPen.tsx    按住 D 用鼠标书写（笔迹与触控板手写共用 InkStroke）
  formula/
    mathjax.ts       MathJax 配置（宏包、按需加载的字形），按需动态导入
    formula.ts       LaTeX → SVG 图片，插入 / 更新公式元素
    FormulaEditor.tsx  公式框（输入、预览、错误提示）
    useFormula.tsx   快捷键、双击编辑、插入位置
  trackpad/
    bridge.ts        与 Rust 端通信；浏览器里提供模拟触控板
    stroke.ts        触点 → 落笔 / 移动 / 收笔（单指书写、双指手势、手掌过滤）
    oneEuro.ts       平滑滤波
    settings.ts      手写设置（落笔力度、平滑）
    PenSettingsDialog.tsx  设置面板与实时力度条
    inkStroke.ts     书写中的 SVG 预览；收笔时生成 Excalidraw 笔迹元素
    usePenMode.tsx   触控板 → 画布映射、快捷键、屏蔽误触
src-tauri/src/
  drafts.rs        草稿目录的列出、读取、原子写入（含单元测试）
  trackpad.rs      读取触控板触点（MultitouchSupport）、冻结光标
  lib.rs           应用入口；macOS 上替换 ⌘Q 菜单项，退出前先通知前端保存
scripts/
  copy-excalidraw-assets.mjs   把字体复制到 public/fonts，离线可用
```

Rust 单元测试：`cd src-tauri && cargo test`。

## 图标

源文件是 `src-tauri/icons/icon.svg`。修改后导出 1024×1024 的 PNG，再运行 `npm run tauri icon <PNG 路径>` 生成各尺寸（生成的 `android/`、`ios/` 目录用不到，可删）。

## 许可证

[MIT](LICENSE)。依赖的 Excalidraw 同为 MIT 许可，MathJax 为 Apache-2.0 许可。
