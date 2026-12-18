import { CaptureUpdateAction, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { trackpadSource, type TouchFrame } from "./bridge";
import { InkStroke } from "./inkStroke";
import { OneEuroFilter2D } from "./oneEuro";
import { getPenSettings, pressThresholds, smoothingParams } from "./settings";
import { StrokeTracker, type PenAction } from "./stroke";

/** 书写区与画布边缘的留白（px），只为让边框看得见 */
const MARGIN = 6;

/**
 * 手写模式下屏蔽的真实鼠标事件。光标已被冻结，这些事件只会来自误触（轻点、按压触控板）。
 * 滚轮不屏蔽：双指滑动 / 捏合仍可平移、缩放画布。
 */
const BLOCKED_EVENTS = [
  "pointerdown", "pointermove", "pointerup", "pointercancel",
  "mousedown", "mousemove", "mouseup", "click", "dblclick", "auxclick", "contextmenu",
] as const;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Size {
  widthMm: number;
  heightMm: number;
}

function blockTrusted(event: Event) {
  if (!event.isTrusted) return;
  event.stopImmediatePropagation();
  if (event.cancelable) event.preventDefault();
}

function isWritable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** 整个画布（手写模式会收起侧栏、隐藏工具栏，画布全部可用） */
function availableArea(appState: AppState): Rect {
  return {
    left: appState.offsetLeft + MARGIN,
    top: appState.offsetTop + MARGIN,
    width: Math.max(appState.width - 2 * MARGIN, 100),
    height: Math.max(appState.height - 2 * MARGIN, 100),
  };
}

/** 在整个画布里放下最大的、与触控板同长宽比的书写区（保持比例，字才不会变形） */
function computeZone(area: Rect, aspect: number): Rect {
  let width = area.width;
  let height = width / aspect;
  if (height > area.height) {
    height = area.height;
    width = height * aspect;
  }
  return {
    left: area.left + (area.width - width) / 2,
    top: area.top + (area.height - height) / 2,
    width,
    height,
  };
}

/**
 * 手写模式：把触控板当数位板用，整块触控板一一对应整个画布。
 * 进入时收起侧栏、隐藏 Excalidraw 的工具栏（App.css 的 .rd-app--pen），退出时恢复。
 * 单指按下即落笔，抬起收笔；双指照常平移、缩放画布（相当于移动、放大纸张）。
 */
export function usePenMode(
  getApi: () => ExcalidrawImperativeAPI | null,
  onError: (message: string) => void,
) {
  const [enabled, setEnabled] = useState(false);
  const [zone, setZone] = useState<Rect | null>(null);
  const enabledRef = useRef(false);
  const busyRef = useRef(false);
  const zoneRef = useRef<Rect | null>(null);
  const sizeRef = useRef<Size>({ widthMm: 122, heightMm: 74 });
  const trackerRef = useRef(new StrokeTracker(pressThresholds(getPenSettings().pressLevel)));
  const filterRef = useRef(new OneEuroFilter2D(null));
  const strokeRef = useRef<InkStroke | null>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  const inkLayerRef = useRef<SVGSVGElement>(null);
  /** 进入手写前的界面状态，退出时恢复 */
  const savedUiRef = useRef<Pick<AppState, "openSidebar"> | null>(null);

  const placeZone = useCallback(() => {
    const api = getApi();
    if (!api) return;
    const { widthMm, heightMm } = sizeRef.current;
    const next = computeZone(availableArea(api.getAppState()), widthMm / heightMm);
    const prev = zoneRef.current;
    if (prev && (Object.keys(next) as (keyof Rect)[]).every((k) => Math.abs(next[k] - prev[k]) < 0.5)) return;
    zoneRef.current = next;
    setZone(next);
  }, [getApi]);

  /** 触控板归一化坐标（原点左下）→ 平滑后的画布坐标 */
  const toScene = useCallback(
    (api: ExcalidrawImperativeAPI, action: PenAction) => {
      const rect = zoneRef.current!;
      const { widthMm, heightMm } = sizeRef.current;
      // 在物理尺寸（mm）上滤波，参数才有直观含义
      const mm = filterRef.current.filter({ x: action.x * widthMm, y: (1 - action.y) * heightMm }, action.t);
      return viewportCoordsToSceneCoords(
        {
          clientX: rect.left + (mm.x / widthMm) * rect.width,
          clientY: rect.top + (mm.y / heightMm) * rect.height,
        },
        api.getAppState(),
      );
    },
    [],
  );

  const applyAction = useCallback(
    (action: PenAction) => {
      const api = getApi();
      const inkLayer = inkLayerRef.current;
      if (!api || !zoneRef.current || !inkLayer) return;
      if (action.kind === "down") {
        filterRef.current = new OneEuroFilter2D(smoothingParams(getPenSettings().smoothLevel));
        strokeRef.current = new InkStroke(api, inkLayer, toScene(api, action), action.z);
      } else if (strokeRef.current) {
        strokeRef.current.add(toScene(api, action), action.z);
        if (action.kind === "up") {
          strokeRef.current.finish();
          strokeRef.current = null;
        }
      }
    },
    [getApi, toScene],
  );

  const handleFrame = useCallback(
    (touchFrame: TouchFrame) => {
      if (!enabledRef.current) return;
      const { actions, cursor } = trackerRef.current.process(touchFrame);
      actions.forEach(applyAction);
      const dot = dotRef.current;
      const rect = zoneRef.current;
      if (!dot || !rect) return;
      if (!cursor) {
        dot.style.display = "none";
        return;
      }
      dot.style.display = "block";
      dot.style.transform = `translate(${rect.left + cursor.x * rect.width}px, ${rect.top + (1 - cursor.y) * rect.height}px)`;
      dot.classList.toggle("rd-pen-dot--pressed", cursor.pressed);
    },
    [applyAction],
  );

  const disable = useCallback(async () => {
    if (!enabledRef.current) return;
    enabledRef.current = false;
    setEnabled(false);
    trackerRef.current.cancel().forEach(applyAction);
    for (const type of BLOCKED_EVENTS) window.removeEventListener(type, blockTrusted, true);
    // 同步恢复界面（切换草稿时这里还拿得到旧的 Excalidraw 实例）
    const api = getApi();
    if (api && savedUiRef.current) {
      api.updateScene({ appState: savedUiRef.current, captureUpdate: CaptureUpdateAction.NEVER });
    }
    savedUiRef.current = null;
    await trackpadSource?.lockCursor(false).catch(() => {});
    await trackpadSource?.stop().catch(() => {});
  }, [applyAction, getApi]);

  const enable = useCallback(async () => {
    const api = getApi();
    if (enabledRef.current || busyRef.current || !api) return;
    if (!trackpadSource) {
      onError("触控板手写需要在桌面应用里使用（npm run tauri dev）");
      return;
    }
    busyRef.current = true;
    try {
      const info = await trackpadSource.start(handleFrame);
      if (info.widthMm > 0 && info.heightMm > 0) sizeRef.current = info;
      savedUiRef.current = { openSidebar: api.getAppState().openSidebar };
      // 手写时点击被屏蔽，侧栏点不了；收起来让整个画布都是纸
      api.updateScene({ appState: { openSidebar: null }, captureUpdate: CaptureUpdateAction.NEVER });
      zoneRef.current = null;
      placeZone();
      // 设置在每次进入手写模式时生效
      trackerRef.current = new StrokeTracker(pressThresholds(getPenSettings().pressLevel));
      for (const type of BLOCKED_EVENTS) window.addEventListener(type, blockTrusted, true);
      await trackpadSource.lockCursor(true);
      enabledRef.current = true;
      setEnabled(true);
      // 让 Excalidraw 收到键盘事件（⌘Z 撤销等）
      document.querySelector<HTMLElement>(".excalidraw-container")?.focus();
    } catch (error) {
      for (const type of BLOCKED_EVENTS) window.removeEventListener(type, blockTrusted, true);
      if (savedUiRef.current) {
        api.updateScene({ appState: savedUiRef.current, captureUpdate: CaptureUpdateAction.NEVER });
        savedUiRef.current = null;
      }
      await trackpadSource.lockCursor(false).catch(() => {});
      await trackpadSource.stop().catch(() => {});
      onError(`无法开启手写模式：${error}`);
    } finally {
      busyRef.current = false;
    }
  }, [getApi, handleFrame, onError, placeZone]);

  const toggle = useCallback(() => {
    void (enabledRef.current ? disable() : enable());
  }, [disable, enable]);

  /** 全局快捷键（window 捕获阶段）：` 切换，Esc 退出。返回 true 表示已处理 */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      // 用物理键位判断，中文输入法打开时也能用
      if (plain && event.code === "Backquote" && !isWritable(event.target)) {
        toggle();
        return true;
      }
      if (!enabledRef.current) return false;
      if (event.key === "Escape") {
        void disable();
        return true;
      }
      return false;
    },
    [toggle, disable],
  );

  /** 画布尺寸变化（窗口缩放、侧栏停靠）时重新摆放书写区。onChange 每帧都会触发，只在布局变了时才重算 */
  const layoutKeyRef = useRef("");
  const handleChange = useCallback(
    (appState: AppState) => {
      const key = [appState.width, appState.height, appState.offsetLeft, appState.offsetTop, appState.openSidebar?.name].join();
      if (key === layoutKeyRef.current) return;
      layoutKeyRef.current = key;
      if (enabledRef.current) placeZone();
    },
    [placeZone],
  );

  // 页面刷新或热更新时，上一次的手写模式可能还冻结着光标，先复位
  useEffect(() => {
    void trackpadSource?.lockCursor(false).catch(() => {});
    void trackpadSource?.stop().catch(() => {});
  }, []);

  // 切到别的应用时退出手写模式（Rust 端也会在失焦时解冻光标）
  useEffect(() => {
    const onBlur = () => void disable();
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("blur", onBlur);
      void disable();
    };
  }, [disable]);

  const overlay = enabled && zone && (
    <div className="rd-pen-overlay" aria-hidden>
      <div
        className="rd-pen-frame"
        style={{ left: zone.left, top: zone.top, width: zone.width, height: zone.height }}
      />
      {/* 正在书写的笔画预览（InkStroke 往里添加 path），收笔后才加入 Excalidraw 场景 */}
      <svg className="rd-pen-ink" ref={inkLayerRef} />
      <div className="rd-pen-dot" ref={dotRef} />
      <div className="rd-pen-badge">
        手写 · 单指书写，双指移动 / 缩放画布 · <kbd>⌘,</kbd> 设置 · <kbd>`</kbd> 或 <kbd>Esc</kbd> 退出
      </div>
    </div>
  );

  return { enabled, toggle, disable, handleKeyDown, handleChange, overlay };
}
