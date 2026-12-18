import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  Sidebar,
  newElementWith,
} from "@excalidraw/excalidraw";
import type {
  AppState,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import "@excalidraw/excalidraw/index.css";
import "./App.css";
import { Autosaver, type SaveStatus } from "./autosave";
import { isWritable } from "./dom";
import { useFormula } from "./formula/useFormula";
import { revealLabel, shortcut } from "./platform";
import { PenSettingsDialog } from "./trackpad/PenSettingsDialog";
import { usePenMode } from "./trackpad/usePenMode";
import { PEN_KEY_LABEL, useKeyPen } from "./useKeyPen";
import {
  DRAFT_EXTENSION,
  displayName,
  newDraftName,
  storage,
  type DraftMeta,
} from "./storage";

const SIDEBAR_NAME = "drafts";
/** 选中公式时替换 Excalidraw 的底部提示，经 CSS 变量传给 App.css */
const FORMULA_HINT = `双击或按回车编辑公式（${shortcut("E")} 也可以）`;
/** 画笔工具下显示在 Excalidraw「点击并拖动，完成时松开」下面一行 */
const FREEDRAW_HINT = `或按住 ${PEN_KEY_LABEL} 移动鼠标书写，松开 ${PEN_KEY_LABEL} 收笔`;

/** 跨草稿保留的界面偏好（不写进草稿文件） */
interface Prefs {
  theme: AppState["theme"];
  sidebarOpen: boolean;
  sidebarDocked: boolean;
}
const PREFS_KEY = "research-draft:prefs";
const DEFAULT_PREFS: Prefs = { theme: "light", sidebarOpen: true, sidebarDocked: true };

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}

/** 一次打开的草稿。每个会话对应一次 Excalidraw 挂载和一个 Autosaver */
interface Session {
  id: number;
  name: string;
  initialData: ExcalidrawInitialDataState;
  saver: Autosaver;
}

function parseDraft(raw: string): ExcalidrawInitialDataState {
  const data = JSON.parse(raw);
  if (data?.type !== "excalidraw" || !Array.isArray(data.elements)) {
    throw new Error("不是有效的 Excalidraw 文件");
  }
  return data;
}

function formatTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const time = d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return time;
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${sameYear ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
}

function StatusBadge({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  switch (status.state) {
    case "saved":
      return (
        <span className="rd-status">
          {status.at ? `已保存 ${formatTime(status.at)}` : "已保存"}
        </span>
      );
    case "dirty":
      return <span className="rd-status rd-status--dirty">未保存</span>;
    case "saving":
      return <span className="rd-status">保存中…</span>;
    case "error":
      return (
        <button className="rd-status rd-status--error" title={status.message} onClick={onRetry}>
          保存失败，点击重试
        </button>
      );
  }
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [status, setStatus] = useState<SaveStatus>({ state: "saved", at: null });
  const [location, setLocation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [docked, setDocked] = useState(() => loadPrefs().sidebarDocked);

  const prefsRef = useRef<Prefs>(loadPrefs());
  const sessionRef = useRef<Session | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const getApi = useCallback(() => apiRef.current, []);
  const formula = useFormula(getApi);
  const pen = usePenMode(getApi, setNotice);
  const keyPen = useKeyPen(getApi);
  const [penSettingsOpen, setPenSettingsOpen] = useState(false);
  const penSettingsOpenRef = useRef(false);
  penSettingsOpenRef.current = penSettingsOpen;

  /** 打开手写设置前先退出手写模式：光标冻结时没法拖动滑块 */
  const openPenSettings = useCallback(async () => {
    await pen.disable();
    setPenSettingsOpen(true);
  }, [pen.disable]);

  const closePenSettings = useCallback(() => {
    setPenSettingsOpen(false);
    document.querySelector<HTMLElement>(".excalidraw-container")?.focus();
  }, []);
  const draftsRef = useRef<DraftMeta[]>([]);
  const nextSessionId = useRef(0);
  draftsRef.current = drafts;

  const savePrefs = useCallback((patch: Partial<Prefs>) => {
    const next = { ...prefsRef.current, ...patch };
    const changed = (Object.keys(patch) as (keyof Prefs)[]).some(
      (k) => prefsRef.current[k] !== next[k],
    );
    if (!changed) return;
    prefsRef.current = next;
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  }, []);

  const refreshDrafts = useCallback(async () => {
    try {
      setDrafts(await storage.list());
    } catch (error) {
      setNotice(`读取草稿列表失败：${error}`);
    }
  }, []);

  /** 保存当前草稿。失败时提示并返回 false，调用方不应切走 */
  const flushCurrent = useCallback(async () => {
    const ok = (await sessionRef.current?.saver.flush()) ?? true;
    if (!ok) setNotice("当前草稿保存失败，请先处理（悬停右上角状态可看原因）");
    return ok;
  }, []);

  const startSession = useCallback(
    (name: string, data: ExcalidrawInitialDataState | null) => {
      const prefs = prefsRef.current;
      const initialData: ExcalidrawInitialDataState = {
        ...data,
        appState: {
          ...data?.appState,
          theme: prefs.theme,
          openSidebar: prefs.sidebarOpen ? { name: SIDEBAR_NAME } : null,
        },
        scrollToContent: !!data,
      };
      sessionRef.current?.saver.dispose();
      void pen.disable();
      keyPen.cancel();
      apiRef.current = null;
      formula.dismiss();
      const saver = new Autosaver(name, storage, setStatus, refreshDrafts);
      const next = { id: ++nextSessionId.current, name, initialData, saver };
      sessionRef.current = next;
      setStatus({ state: "saved", at: null });
      setSession(next);
    },
    [refreshDrafts, formula.dismiss, pen.disable, keyPen.cancel],
  );

  const openDraft = useCallback(
    async (name: string) => {
      if (name === sessionRef.current?.name) return true;
      try {
        const data = parseDraft(await storage.read(name));
        if (!(await flushCurrent())) return false;
        startSession(name, data);
        return true;
      } catch (error) {
        setNotice(`无法打开「${displayName(name)}」：${error}`);
        return false;
      }
    },
    [flushCurrent, startSession],
  );

  /** 新草稿在第一次有内容时才会创建文件 */
  const createDraft = useCallback(async () => {
    if (!(await flushCurrent())) return;
    startSession(newDraftName(draftsRef.current.map((d) => d.name)), null);
  }, [flushCurrent, startSession]);

  /** 拖进来的 .excalidraw 文件导入为新草稿，而不是覆盖当前草稿 */
  const importFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        parseDraft(raw);
        const list = await storage.list();
        const name = newDraftName(list.map((d) => d.name), displayName(file.name));
        await storage.write(name, raw);
        await refreshDrafts();
        await openDraft(name);
      } catch (error) {
        setNotice(`导入「${file.name}」失败：${error}`);
      }
    },
    [openDraft, refreshDrafts],
  );

  // 启动：打开最近修改的草稿，没有就新建一个
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let list: DraftMeta[] = [];
      try {
        const [dir, found] = await Promise.all([storage.location(), storage.list()]);
        list = found;
        if (cancelled) return;
        setLocation(dir);
        setDrafts(list);
      } catch (error) {
        setNotice(`读取草稿目录失败：${error}`);
      }
      if (cancelled) return;
      if (!(list.length && (await openDraft(list[0].name)))) {
        startSession(newDraftName(list.map((d) => d.name)), null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [openDraft, startSession]);

  // 轻提示几秒后自动消失
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  /**
   * 一键清空：删除画布上所有元素，可用 ⌘Z 撤销。
   * 不用 Excalidraw 自带的「重置画布」：它要确认，还会把当前颜色、粗细等样式重置成默认值。
   */
  const clearCanvas = useCallback(() => {
    const api = apiRef.current;
    if (!api) return;
    const elements = api.getSceneElementsIncludingDeleted();
    if (!elements.some((e) => !e.isDeleted)) return;
    api.updateScene({
      elements: elements.map((e) => (e.isDeleted ? e : newElementWith(e, { isDeleted: true }))),
      appState: { selectedElementIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    setToast(`已清空画布 · ${shortcut("Z")} 撤销`);
  }, []);

  // 快捷键、失焦、关窗、退出时保存
  useEffect(() => {
    const flush = () => void sessionRef.current?.saver.flush();
    const onKeyDown = (event: KeyboardEvent) => {
      if (penSettingsOpenRef.current) return; // 设置面板自己处理 Esc
      // 触控板手写时不用按键落笔
      if ((!pen.enabled && keyPen.handleKeyDown(event)) || pen.handleKeyDown(event) || formula.handleKeyDown(event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      // ⌘⌫ 在输入框里是「删除到行首」，不拦截
      if (key === "backspace" && isWritable(event.target)) return;
      if (key !== "s" && key !== "n" && key !== "," && key !== "backspace") return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "s") flush();
      else if (key === ",") void openPenSettings();
      else if (key === "backspace") clearCanvas();
      else void createDraft();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const unlisteners: Promise<() => void>[] = [];
    if (isTauri()) {
      let closeAnyway = false;
      unlisteners.push(
        getCurrentWindow().onCloseRequested(async (event) => {
          const ok = (await sessionRef.current?.saver.flush()) ?? true;
          if (!ok && !closeAnyway) {
            closeAnyway = true;
            event.preventDefault();
            setNotice("保存失败，窗口没有关闭。再关闭一次将放弃未保存的更改。");
          }
        }),
        // Cmd+Q：Rust 端先发这个事件，等我们保存完再退出（见 src-tauri/src/lib.rs）
        listen("flush-before-quit", async () => {
          await sessionRef.current?.saver.flush();
          await invoke("quit_app");
        }),
      );
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unlisteners.forEach((p) => void p.then((unlisten) => unlisten()));
    };
  }, [createDraft, openPenSettings, clearCanvas, formula.handleKeyDown, pen.handleKeyDown, pen.enabled, keyPen.handleKeyDown]);

  const revealInFileManager = useCallback(async () => {
    const current = sessionRef.current?.name;
    const exists = draftsRef.current.some((d) => d.name === current);
    try {
      await storage.reveal(exists ? current : undefined);
    } catch (error) {
      setNotice(`无法${revealLabel}：${error}`);
    }
  }, []);

  const onDropCapture = (event: React.DragEvent) => {
    const file = Array.from(event.dataTransfer.files).find((f) =>
      f.name.toLowerCase().endsWith(DRAFT_EXTENSION),
    );
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    void importFile(file);
  };

  return (
    <div
      className={[
        "rd-app",
        formula.formulaSelected && "rd-app--formula-selected",
        pen.enabled && "rd-app--pen",
        keyPen.freedraw && "rd-app--freedraw",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          "--rd-formula-hint": JSON.stringify(FORMULA_HINT),
          "--rd-freedraw-hint": JSON.stringify(FREEDRAW_HINT),
        } as CSSProperties
      }
      onDropCapture={onDropCapture}
      onDoubleClickCapture={formula.onDoubleClickCapture}
    >
      {notice && (
        <div className="rd-notice" role="alert">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}
      {session && (
        <Excalidraw
          key={session.id}
          initialData={session.initialData}
          excalidrawAPI={(api) => {
            apiRef.current = api;
            session.saver.attach(api);
          }}
          onPointerUpdate={formula.onPointerUpdate}
          onChange={(elements, appState, files) => {
            session.saver.handleChange(elements, appState, files);
            formula.handleChange(elements, appState);
            pen.handleChange(appState);
            keyPen.handleChange(appState);
            savePrefs({
              theme: appState.theme,
              sidebarOpen: appState.openSidebar?.name === SIDEBAR_NAME,
            });
          }}
          langCode="zh-CN"
          name={displayName(session.name)}
          UIOptions={{
            canvasActions: { loadScene: false, saveToActiveFile: false, export: false },
          }}
          renderTopRightUI={() => (
            <div className="rd-topright">
              <StatusBadge status={status} onRetry={() => void session.saver.flush()} />
              <button
                className={`rd-formula-button${pen.enabled ? " rd-formula-button--active" : ""}`}
                onClick={pen.toggle}
                title="触控板手写 (`)"
              >
                ✍ 手写
              </button>
              <button className="rd-formula-button" onClick={formula.open} title={`插入公式 (${shortcut("E")})`}>
                ∑ 公式
              </button>
              <Sidebar.Trigger name={SIDEBAR_NAME} title="草稿列表">
                草稿
              </Sidebar.Trigger>
            </div>
          )}
        >
          <MainMenu>
            <MainMenu.Item onSelect={() => void createDraft()} shortcut={shortcut("N")}>
              新建草稿
            </MainMenu.Item>
            <MainMenu.Item onSelect={pen.toggle} shortcut="`">
              触控板手写
            </MainMenu.Item>
            <MainMenu.Item onSelect={() => void openPenSettings()} shortcut={shortcut(",")}>
              手写设置…
            </MainMenu.Item>
            <MainMenu.Item onSelect={formula.open} shortcut={shortcut("E")}>
              插入公式
            </MainMenu.Item>
            <MainMenu.Item onSelect={() => void session.saver.flush()} shortcut={shortcut("S")}>
              立即保存
            </MainMenu.Item>
            <MainMenu.Item onSelect={() => void revealInFileManager()}>{revealLabel}</MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.Help />
            <MainMenu.Item onSelect={clearCanvas} shortcut={shortcut("Backspace")}>
              清空画布
            </MainMenu.Item>
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ToggleTheme />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
          <Sidebar
            name={SIDEBAR_NAME}
            docked={docked}
            onDock={(value) => {
              setDocked(value);
              savePrefs({ sidebarDocked: value });
            }}
          >
            <Sidebar.Header>
              <div className="rd-sidebar-header">
                <span>草稿</span>
                <button className="rd-new" onClick={() => void createDraft()} title={`新建草稿 (${shortcut("N")})`}>
                  + 新建
                </button>
              </div>
            </Sidebar.Header>
            <ul className="rd-drafts">
              {!drafts.some((d) => d.name === session.name) && (
                <li>
                  <button className="rd-draft rd-draft--active" disabled>
                    <span className="rd-draft__name">{displayName(session.name)}</span>
                    <span className="rd-draft__meta">新草稿，开始画就会自动保存</span>
                  </button>
                </li>
              )}
              {drafts.map((d) => (
                <li key={d.name}>
                  <button
                    className={`rd-draft${d.name === session.name ? " rd-draft--active" : ""}`}
                    onClick={() => void openDraft(d.name)}
                  >
                    <span className="rd-draft__name">{displayName(d.name)}</span>
                    <span className="rd-draft__meta">{formatTime(d.modified)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <button className="rd-location" onClick={() => void revealInFileManager()} title={revealLabel}>
              {location}
            </button>
          </Sidebar>
        </Excalidraw>
      )}
      {toast && (
        <div className="rd-toast" role="status">
          {toast}
        </div>
      )}
      {pen.overlay}
      {keyPen.overlay}
      {formula.editorElement}
      {penSettingsOpen && (
        <PenSettingsDialog
          theme={apiRef.current?.getAppState().theme ?? "light"}
          onClose={closePenSettings}
        />
      )}
    </div>
  );
}
