# AGENTS.md

## 提交规范

- 提交信息只写一行：`类型: 简短描述`，简单明了，例如 `feat: 支持 LaTeX 公式输入`、`fix: 切换草稿时丢失未保存内容`。
- 常用类型：`feat` 新功能、`fix` 修复、`refactor` 重构、`docs` 文档、`test` 测试、`chore` 杂项。
- 不加任何 AI 署名：不写 `Co-Authored-By: Claude`，也不出现 `@claude`。
- 直接在 `main` 上提交，不另开功能分支。

## 开发与验证

- 启动桌面应用：`npm run tauri dev`；只调界面：`npm run dev`（浏览器里打开，草稿存 localStorage）。
- 提交前检查：`npx tsc --noEmit`、`cd src-tauri && cargo test && cargo clippy --all-targets`。
