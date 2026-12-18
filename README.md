# Research Draft

基于 [Excalidraw](https://github.com/excalidraw/excalidraw)（npm 包 `@excalidraw/excalidraw`）的科研草稿本，用 Tauri 打包成 macOS 桌面应用。

## 运行

```sh
npm install
npm run tauri dev     # 开发模式，打开桌面窗口
npm run tauri build   # 打包成 .app / .dmg
npm run dev           # 只在浏览器里调试界面（草稿存在 localStorage，不写文件）
```

需要 Node.js 和 Rust 工具链。

## 草稿与自动保存

- 草稿是 `~/Documents/ResearchDrafts` 下的 `.excalidraw` 文件，可以直接在 Finder 里管理，也能用 excalidraw.com 打开。设置环境变量 `RESEARCH_DRAFT_DIR` 可以换目录。
- 停笔 1 秒后自动保存；连续绘制时最多每 5 秒保存一次。切换草稿、窗口失焦、关闭窗口和 ⌘Q 退出前也会保存。
- 写入是原子的：先写临时文件再改名，写到一半崩溃也不会损坏原文件。
- 新草稿在画下第一笔时才创建文件。
- 把 `.excalidraw` 文件拖进窗口，会导入为一份新草稿，不会覆盖当前草稿。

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
| ⌘E | 插入 / 编辑公式 |

## 代码结构

```
src/
  App.tsx          界面：Excalidraw、草稿侧栏、保存状态、快捷键
  autosave.ts      自动保存：变更检测、防抖、写入队列
  storage.ts       存储接口（Tauri 文件 / 浏览器 localStorage）
  formula/
    mathjax.ts       MathJax 配置（宏包、按需加载的字形），按需动态导入
    formula.ts       LaTeX → SVG 图片，插入 / 更新公式元素
    FormulaEditor.tsx  公式框（输入、预览、错误提示）
    useFormula.tsx   快捷键、双击编辑、插入位置
src-tauri/src/
  drafts.rs        草稿目录的列出、读取、原子写入（含单元测试）
  lib.rs           应用入口；替换 ⌘Q 菜单项，退出前先通知前端保存
scripts/
  copy-excalidraw-assets.mjs   把字体复制到 public/fonts，离线可用
```

Rust 单元测试：`cd src-tauri && cargo test`。
