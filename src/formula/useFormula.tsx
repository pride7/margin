import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { FormulaEditor } from "./FormulaEditor";
import {
  getSelectedFormula,
  insertFormula,
  isFormulaElement,
  isInViewport,
  preloadMathJax,
  updateFormula,
  viewportCenter,
} from "./formula";

type EditorState = {
  latex: string;
  color: string;
  theme: "light" | "dark";
} & ({ mode: "insert"; center: { x: number; y: number } } | { mode: "edit"; elementId: string });

function isWritable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function focusCanvas() {
  document.querySelector<HTMLElement>(".excalidraw-container")?.focus();
}

/**
 * 公式输入：⌘E 打开公式框，插入到鼠标位置（鼠标不在可见区域时插入到视口中心）。
 * 选中一个公式时，⌘E、回车或双击都会打开编辑。
 */
export function useFormula(getApi: () => ExcalidrawImperativeAPI | null) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [formulaSelected, setFormulaSelected] = useState(false);
  const lastSelectionRef = useRef<AppState["selectedElementIds"] | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const editorOpenRef = useRef(false);
  editorOpenRef.current = editor !== null;

  // 空闲时预加载 MathJax，第一次打开公式框不用等
  useEffect(() => {
    const timer = setTimeout(() => void preloadMathJax(), 1500);
    return () => clearTimeout(timer);
  }, []);

  const open = useCallback(() => {
    const api = getApi();
    if (!api || editorOpenRef.current) return;
    const appState = api.getAppState();
    const selected = getSelectedFormula(api);
    if (selected) {
      const { latex, color } = selected.customData;
      setEditor({ mode: "edit", elementId: selected.id, latex, color, theme: appState.theme });
    } else {
      const pointer = pointerRef.current;
      const center = pointer && isInViewport(api, pointer) ? pointer : viewportCenter(api);
      setEditor({
        mode: "insert",
        center,
        latex: "",
        color: appState.currentItemStrokeColor,
        theme: appState.theme,
      });
    }
  }, [getApi]);

  /** 关闭公式框，不移动焦点（切换草稿时用） */
  const dismiss = useCallback(() => setEditor(null), []);

  const close = useCallback(() => {
    setEditor(null);
    focusCanvas();
  }, []);

  const submit = useCallback(
    async (latex: string) => {
      const api = getApi();
      if (!api || !editor) return;
      if (editor.mode === "edit") {
        // 打开公式框后元素可能被移动或缩放过，用场景里的最新版本
        const element = api.getSceneElements().find((e) => e.id === editor.elementId);
        if (!isFormulaElement(element)) throw new Error("要编辑的公式已被删除");
        await updateFormula(api, element, latex);
      } else {
        await insertFormula(api, latex, editor.center);
      }
      close();
    },
    [getApi, editor, close],
  );

  /** 全局快捷键，在 window 捕获阶段调用。返回 true 表示已处理 */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      if (editorOpenRef.current || isWritable(event.target) || event.altKey || event.shiftKey) {
        return false;
      }
      const mod = event.metaKey || event.ctrlKey;
      const api = getApi();
      // Excalidraw 把 E 键绑给了橡皮擦，回车会进入图片裁剪，这里先拦下
      if ((mod && event.key.toLowerCase() === "e") || (!mod && event.key === "Enter" && api && getSelectedFormula(api))) {
        open();
        return true;
      }
      return false;
    },
    [getApi, open],
  );

  /** 双击公式进入编辑，而不是 Excalidraw 默认的图片裁剪 */
  const onDoubleClickCapture = useCallback(
    (event: React.MouseEvent) => {
      const api = getApi();
      if (!(event.target instanceof HTMLCanvasElement) || !api || !getSelectedFormula(api)) return;
      event.preventDefault();
      event.stopPropagation();
      open();
    },
    [getApi, open],
  );

  /** 跟踪是否选中了公式，用来替换 Excalidraw「双击裁剪图片」的提示 */
  const handleChange = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: AppState) => {
      if (appState.selectedElementIds === lastSelectionRef.current) return;
      lastSelectionRef.current = appState.selectedElementIds;
      const ids = Object.keys(appState.selectedElementIds);
      setFormulaSelected(ids.length === 1 && isFormulaElement(elements.find((e) => e.id === ids[0])));
    },
    [],
  );

  const onPointerUpdate = useCallback((payload: { pointer: { x: number; y: number } }) => {
    pointerRef.current = { x: payload.pointer.x, y: payload.pointer.y };
  }, []);

  const editorElement = editor && (
    <FormulaEditor
      mode={editor.mode}
      initialLatex={editor.latex}
      theme={editor.theme}
      color={editor.color}
      onSubmit={submit}
      onClose={close}
    />
  );

  return {
    open,
    dismiss,
    handleKeyDown,
    handleChange,
    onDoubleClickCapture,
    onPointerUpdate,
    formulaSelected,
    editorElement,
  };
}
