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

| 快捷键 | 作用 |
|---|---|
| ⌘S | 立即保存 |
| ⌘N | 新建草稿 |

## 代码结构

```
src/
  App.tsx          界面：Excalidraw、草稿侧栏、保存状态、快捷键
  autosave.ts      自动保存：变更检测、防抖、写入队列
  storage.ts       存储接口（Tauri 文件 / 浏览器 localStorage）
src-tauri/src/
  drafts.rs        草稿目录的列出、读取、原子写入（含单元测试）
  lib.rs           应用入口；替换 ⌘Q 菜单项，退出前先通知前端保存
scripts/
  copy-excalidraw-assets.mjs   把字体复制到 public/fonts，离线可用
```

Rust 单元测试：`cd src-tauri && cargo test`。
