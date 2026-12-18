// 把 Excalidraw 的字体复制到 public/fonts，让应用离线也能显示手绘字体。
// 由 npm 的 predev / prebuild 钩子自动运行；Excalidraw 版本不变时跳过。
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const pkgDir = new URL("../node_modules/@excalidraw/excalidraw/", import.meta.url);
const dest = new URL("../public/fonts/", import.meta.url);
const marker = new URL(".excalidraw-version", dest);

const { version } = JSON.parse(readFileSync(new URL("package.json", pkgDir), "utf8"));
if (existsSync(marker) && readFileSync(marker, "utf8") === version) process.exit(0);

rmSync(dest, { recursive: true, force: true });
cpSync(new URL("dist/prod/fonts/", pkgDir), dest, { recursive: true });
writeFileSync(marker, version);
console.log(`已复制 Excalidraw ${version} 的字体到 public/fonts`);
