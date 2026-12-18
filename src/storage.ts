import { invoke, isTauri } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

export interface DraftMeta {
  /** 文件名，含 .excalidraw 后缀 */
  name: string;
  /** 最后修改时间（毫秒时间戳） */
  modified: number;
  size: number;
}

export interface DraftStorage {
  /** 草稿目录的位置，用于界面展示 */
  location(): Promise<string>;
  /** 按最后修改时间倒序 */
  list(): Promise<DraftMeta[]>;
  read(name: string): Promise<string>;
  write(name: string, content: string): Promise<void>;
  /** 在系统文件管理器（Finder / 资源管理器）中显示某个草稿；不给 name 时显示草稿目录 */
  reveal(name?: string): Promise<void>;
}

export const DRAFT_EXTENSION = ".excalidraw";

/** 本地文件存储，实际读写在 Rust 端（src-tauri/src/drafts.rs） */
const tauriStorage: DraftStorage = {
  location: () => invoke<string>("drafts_dir"),
  list: () => invoke<DraftMeta[]>("list_drafts"),
  read: (name) => invoke<string>("read_draft", { name }),
  write: (name, content) => invoke<void>("write_draft", { name, content }),
  async reveal(name) {
    const path = name
      ? await invoke<string>("draft_path", { name })
      : await invoke<string>("drafts_dir");
    await revealItemInDir(path);
  },
};

/**
 * 直接用 `npm run dev` 在普通浏览器里打开时没有 Tauri，
 * 用 localStorage 代替，方便调试界面。数据只留在这个浏览器里。
 */
function createBrowserStorage(): DraftStorage {
  const PREFIX = "research-draft:draft:";
  type Entry = { content: string; modified: number };
  const get = (name: string): Entry | null => {
    const raw = localStorage.getItem(PREFIX + name);
    return raw ? (JSON.parse(raw) as Entry) : null;
  };
  return {
    location: async () => "浏览器 localStorage（调试模式）",
    async list() {
      const drafts: DraftMeta[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (!key.startsWith(PREFIX)) continue;
        const name = key.slice(PREFIX.length);
        const entry = get(name)!;
        drafts.push({ name, modified: entry.modified, size: entry.content.length });
      }
      return drafts.sort((a, b) => b.modified - a.modified);
    },
    async read(name) {
      const entry = get(name);
      if (!entry) throw new Error(`草稿不存在：${name}`);
      return entry.content;
    },
    async write(name, content) {
      const entry: Entry = { content, modified: Date.now() };
      localStorage.setItem(PREFIX + name, JSON.stringify(entry));
    },
    async reveal() {
      console.info("浏览器调试模式下草稿保存在 localStorage 中");
    },
  };
}

export const storage: DraftStorage = isTauri() ? tauriStorage : createBrowserStorage();

export function displayName(name: string): string {
  return name.endsWith(DRAFT_EXTENSION) ? name.slice(0, -DRAFT_EXTENSION.length) : name;
}

/** 按当前时间生成草稿名，例如 `2026-12-18 07-31-05.excalidraw`，与已有名字冲突时加序号 */
export function newDraftName(existing: Iterable<string>, base?: string): string {
  const taken = new Set(existing);
  const pad = (n: number) => String(n).padStart(2, "0");
  const d = new Date();
  const stem =
    base?.replace(/[/\\:\0]/g, "-").replace(/^\.+/, "").trim() ||
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  let name = stem + DRAFT_EXTENSION;
  for (let i = 2; taken.has(name); i++) name = `${stem} (${i})${DRAFT_EXTENSION}`;
  return name;
}
