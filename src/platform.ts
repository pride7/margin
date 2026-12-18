/**
 * 界面文案随平台变化：macOS 显示 ⌘ / Finder，其他平台显示 Ctrl / 资源管理器。
 * 只影响显示；快捷键本身在各平台都同时认 ⌘ 和 Ctrl。
 */
const userAgent = navigator.userAgent;

export const isMac = /Macintosh|Mac OS X/.test(userAgent);

/** 快捷键文案：shortcut("E") 在 macOS 上是「⌘E」，其他平台是「Ctrl+E」 */
export function shortcut(key: string): string {
  if (isMac) return `⌘${key === "Backspace" ? "⌫" : key}`;
  return `Ctrl+${key}`;
}

/** 「在 Finder 中显示」：英文名两侧留空格，中文名不留 */
export const revealLabel = isMac
  ? "在 Finder 中显示"
  : `在${/Windows/.test(userAgent) ? "资源管理器" : "文件管理器"}中显示`;
