import { hashElementsVersion, serializeAsJSON } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { DraftStorage } from "./storage";

export type SaveStatus =
  | { state: "saved"; at: number | null }
  | { state: "dirty" }
  | { state: "saving" }
  | { state: "error"; message: string };

/** 停笔多久后保存 */
const DEBOUNCE_MS = 1000;
/** 连续编辑时最多隔多久保存一次 */
const MAX_WAIT_MS = 5000;
/** 写入失败后多久重试 */
const RETRY_MS = 5000;

/**
 * 场景内容的指纹：元素每次修改都会换新的 versionNonce（删除也算修改），
 * 再加上会写进文件的画布设置和图片数量。指纹不变就说明没有需要保存的东西。
 */
function fingerprint(
  elements: readonly OrderedExcalidrawElement[],
  appState: AppState,
  files: BinaryFiles,
): string {
  return [
    hashElementsVersion(elements),
    elements.length,
    appState.viewBackgroundColor,
    appState.gridModeEnabled,
    Object.keys(files).length,
  ].join("|");
}

/**
 * 一个草稿文件对应一个 Autosaver。
 *
 * - Excalidraw 加载完成后的第一次 onChange 是刚打开的内容，记为基线，不写盘。
 * - 之后指纹一变就标记为有改动：停笔 1 秒后保存，连续编辑时最多每 5 秒保存一次。
 * - 保存时直接从 Excalidraw 取最新场景，所有写入排成一个队列，不会并发。
 */
export class Autosaver {
  private api: ExcalidrawImperativeAPI | null = null;
  /** 已写入磁盘（或刚打开时）的场景指纹 */
  private savedFingerprint: string | null = null;
  private lastSeenFingerprint: string | null = null;
  private dirtySince: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<boolean> = Promise.resolve(true);
  private disposed = false;
  private status: SaveStatus["state"] = "saved";

  constructor(
    readonly name: string,
    private readonly storage: DraftStorage,
    private readonly onStatus: (status: SaveStatus) => void,
    private readonly onSaved: () => void,
  ) {}

  /** onChange 在绘制时每帧都会触发；状态没变时不通知，避免界面跟着每帧重渲染 */
  private setStatus(status: SaveStatus) {
    if (status.state === this.status && (status.state === "dirty" || status.state === "saving")) {
      return;
    }
    this.status = status.state;
    this.onStatus(status);
  }

  attach(api: ExcalidrawImperativeAPI) {
    this.api = api;
  }

  handleChange(
    elements: readonly OrderedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) {
    if (this.disposed) return;
    const fp = fingerprint(elements, appState, files);
    if (this.savedFingerprint === null) {
      this.savedFingerprint = this.lastSeenFingerprint = fp;
      return;
    }
    if (fp === this.lastSeenFingerprint) return;
    this.lastSeenFingerprint = fp;
    if (fp === this.savedFingerprint && this.dirtySince === null) return;
    this.dirtySince ??= Date.now();
    this.setStatus({ state: "dirty" });
    this.schedule(DEBOUNCE_MS);
  }

  /** 立即保存所有未保存的改动；切换草稿、窗口失焦、退出前调用。全部写入成功时返回 true */
  flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.queue = this.queue.then(() => this.saveNow());
    return this.queue;
  }

  /** 停止后续的自动保存。调用前应先 flush */
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    const deadline = (this.dirtySince ?? Date.now()) + MAX_WAIT_MS;
    const wait = Math.max(0, Math.min(delay, deadline - Date.now()));
    this.timer = setTimeout(() => void this.flush(), wait);
  }

  private async saveNow(): Promise<boolean> {
    const api = this.api;
    if (!api || this.savedFingerprint === null) return true;
    const elements = api.getSceneElementsIncludingDeleted();
    const appState = api.getAppState();
    const files = api.getFiles();
    const fp = fingerprint(elements, appState, files);
    if (fp === this.savedFingerprint) {
      if (this.dirtySince !== null) {
        this.dirtySince = null;
        this.setStatus({ state: "saved", at: Date.now() });
      }
      return true;
    }

    const startedAt = Date.now();
    this.setStatus({ state: "saving" });
    try {
      await this.storage.write(this.name, serializeAsJSON(elements, appState, files, "local"));
      this.savedFingerprint = fp;
      // 写入期间又有新改动的话，保持「未保存」状态，等下一次保存
      const changedMeanwhile = this.lastSeenFingerprint !== fp && this.timer !== undefined;
      this.dirtySince = changedMeanwhile ? startedAt : null;
      this.setStatus(changedMeanwhile ? { state: "dirty" } : { state: "saved", at: Date.now() });
      this.onSaved();
      return true;
    } catch (error) {
      console.error("自动保存失败", error);
      this.setStatus({ state: "error", message: String(error) });
      if (!this.disposed) {
        this.dirtySince = null;
        this.schedule(RETRY_MS);
      }
      return false;
    }
  }
}
