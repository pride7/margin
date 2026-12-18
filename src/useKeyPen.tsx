import { viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { isWritable } from "./dom";
import { InkStroke } from "./trackpad/inkStroke";

/** 落笔键。按物理键位判断，中文输入法打开时也能用 */
const PEN_KEY = "KeyD";
export const PEN_KEY_LABEL = "D";

/** InkStroke 按接触强度裁掉抬指时的尾巴；鼠标没有强度，给常数就不会被裁 */
const MOUSE_Z = 1;

interface Pointer {
  clientX: number;
  clientY: number;
  /** 指针是否在画布上（而不是工具栏、侧栏等界面上） */
  onCanvas: boolean;
}

function isCanvas(target: EventTarget | null): boolean {
  return target instanceof HTMLCanvasElement && target.closest(".excalidraw") !== null;
}

function toScene(api: ExcalidrawImperativeAPI, point: { clientX: number; clientY: number }) {
  return viewportCoordsToSceneCoords({ clientX: point.clientX, clientY: point.clientY }, api.getAppState());
}

/**
 * 按住 D 书写：画笔工具下按住 D 时，移动鼠标就出墨，松开 D 收笔，不用一直按着鼠标左键拖动。
 * 只在画笔工具下拦截 D（Excalidraw 里 D 本来是切到菱形工具），其他工具照常。
 * 笔迹与触控板手写共用 InkStroke：保留每个采样点，整笔是一个撤销步骤。
 */
export function useKeyPen(getApi: () => ExcalidrawImperativeAPI | null) {
  const [freedraw, setFreedraw] = useState(false);
  const pointerRef = useRef<Pointer | null>(null);
  const strokeRef = useRef<InkStroke | null>(null);
  const inkLayerRef = useRef<SVGSVGElement>(null);

  /** 收笔，把这一笔加入场景 */
  const finish = useCallback(() => {
    strokeRef.current?.finish();
    strokeRef.current = null;
  }, []);

  /** 丢掉没写完的一笔（切换草稿时用：旧画布已经不在了） */
  const cancel = useCallback(() => {
    strokeRef.current?.cancel();
    strokeRef.current = null;
  }, []);

  /** 全局快捷键（window 捕获阶段）。返回 true 表示已处理 */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.code !== PEN_KEY) {
        // 书写中按了别的键（比如 Ctrl+N 新建草稿），先收笔，免得这一笔丢掉或落到别处
        finish();
        return false;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isWritable(event.target)) {
        return false;
      }
      const api = getApi();
      if (!api || api.getAppState().activeTool.type !== "freedraw") return false;
      // 按住不放会连发 keydown：只在第一次落笔，但连发的也要拦下，免得 Excalidraw 切到菱形工具
      const pointer = pointerRef.current;
      const inkLayer = inkLayerRef.current;
      if (!event.repeat && !strokeRef.current && pointer?.onCanvas && inkLayer) {
        strokeRef.current = new InkStroke(api, inkLayer, toScene(api, pointer), MOUSE_Z);
      }
      return true;
    },
    [getApi, finish],
  );

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      pointerRef.current = { clientX: event.clientX, clientY: event.clientY, onCanvas: isCanvas(event.target) };
      const stroke = strokeRef.current;
      const api = getApi();
      if (!stroke || !api) return;
      // pointermove 按帧派发，两帧之间的采样点在合并事件里，全部用上笔画才顺滑
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length > 0 ? samples : [event]) {
        stroke.add(toScene(api, sample), MOUSE_Z);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === PEN_KEY) finish();
    };
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("keyup", onKeyUp, true);
    // 书写中点了鼠标（比如点侧栏切草稿）或切到别的应用，都先收笔
    window.addEventListener("pointerdown", finish, true);
    window.addEventListener("blur", finish);
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointerdown", finish, true);
      window.removeEventListener("blur", finish);
      cancel();
    };
  }, [getApi, finish, cancel]);

  /** 跟踪当前工具，画笔工具下在 Excalidraw 的提示后面补上「按住 D 书写」 */
  const handleChange = useCallback((appState: AppState) => {
    setFreedraw(appState.activeTool.type === "freedraw");
  }, []);

  // 书写中的预览层，收笔后笔画才加入 Excalidraw 场景（同触控板手写）
  const overlay = (
    <div className="rd-pen-overlay" aria-hidden>
      <svg className="rd-pen-ink" ref={inkLayerRef} />
    </div>
  );

  return { freedraw, handleKeyDown, handleChange, cancel, overlay };
}
