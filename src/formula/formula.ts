import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  newElementWith,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawElement,
  ExcalidrawImageElement,
  FileId,
} from "@excalidraw/excalidraw/element/types";
import type { DataURL, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

/** 公式图片元素的 customData，跟随草稿文件保存，用于再次编辑 */
export interface FormulaData {
  kind: "latex";
  latex: string;
  /** 渲染时使用的字号（px）。手动缩放后，实际字号按 width / renderedWidth 换算 */
  fontSize: number;
  color: string;
  renderedWidth: number;
}

export type FormulaElement = ExcalidrawImageElement & { customData: FormulaData };

export interface RenderedFormula {
  dataURL: DataURL;
  width: number;
  height: number;
}

/** 公式四周留白（单位：em），避免选框紧贴字形 */
const PADDING_EM = 0.15;
/** MathJax 的 viewBox 以 1000 为 1em */
const UNITS_PER_EM = 1000;

let mathjaxModule: Promise<typeof import("./mathjax")> | null = null;

/** 提前加载 MathJax，第一次打开公式框时不用等 */
export function preloadMathJax() {
  mathjaxModule ??= import("./mathjax");
  return mathjaxModule;
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** 渲染成 SVG 图片：尺寸换算成 px、加留白、上色。语法错误时抛出异常 */
export async function renderFormula(
  latex: string,
  { fontSize, color }: { fontSize: number; color: string },
): Promise<RenderedFormula> {
  const { texToSvg } = await preloadMathJax();
  const source = await texToSvg(latex, true);

  // MathJax 按 HTML 规则序列化，属性里可能有未转义的 `<`（如 data-latex="<"），不是合法 XML。
  // 所以用 HTML 解析器读入，去掉 data-* 属性（重复的 TeX 源码，已存在 customData 里），
  // 最后用 XMLSerializer 输出合法的 SVG。
  const svg = new DOMParser().parseFromString(source, "text/html").querySelector("svg");
  const viewBox = svg?.getAttribute("viewBox")?.split(/\s+/).map(Number);
  if (!svg || !viewBox || viewBox.length !== 4 || viewBox.some(isNaN)) {
    throw new Error("MathJax 输出的 SVG 无法解析");
  }
  for (const element of [svg, ...svg.querySelectorAll("*")]) {
    for (const { name } of [...element.attributes]) {
      if (name.startsWith("data-")) element.removeAttribute(name);
    }
  }
  const pad = PADDING_EM * UNITS_PER_EM;
  const [x, y, w, h] = [viewBox[0] - pad, viewBox[1] - pad, viewBox[2] + 2 * pad, viewBox[3] + 2 * pad];
  const width = (w / UNITS_PER_EM) * fontSize;
  const height = (h / UNITS_PER_EM) * fontSize;
  svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  // 字形用的是 currentColor，在 <img> 里通过根元素的 color 指定颜色
  svg.setAttribute("style", `color: ${color}`);
  for (const attr of ["role", "focusable", "aria-hidden"]) svg.removeAttribute(attr);

  const markup = new XMLSerializer().serializeToString(svg);
  if (new DOMParser().parseFromString(markup, "image/svg+xml").querySelector("parsererror")) {
    throw new Error("生成的 SVG 不是合法的 XML");
  }
  return {
    dataURL: `data:image/svg+xml;base64,${toBase64(markup)}` as DataURL,
    width,
    height,
  };
}

export function isFormulaElement(element: ExcalidrawElement | null | undefined): element is FormulaElement {
  return (
    element?.type === "image" &&
    !element.isDeleted &&
    (element.customData as Partial<FormulaData> | undefined)?.kind === "latex" &&
    typeof element.customData?.latex === "string"
  );
}

/** 当前唯一选中的公式元素 */
export function getSelectedFormula(api: ExcalidrawImperativeAPI): FormulaElement | null {
  const selected = Object.keys(api.getAppState().selectedElementIds);
  if (selected.length !== 1) return null;
  const element = api.getSceneElements().find((e) => e.id === selected[0]);
  return isFormulaElement(element) ? element : null;
}

/** 元素当前实际显示的字号（考虑了手动缩放） */
export function effectiveFontSize(element: FormulaElement): number {
  const { fontSize, renderedWidth } = element.customData;
  return renderedWidth > 0 ? (fontSize * element.width) / renderedWidth : fontSize;
}

function newFileId(): FileId {
  return `formula-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` as FileId;
}

function addFile(api: ExcalidrawImperativeAPI, dataURL: DataURL): FileId {
  const id = newFileId();
  api.addFiles([{ id, dataURL, mimeType: "image/svg+xml", created: Date.now() }]);
  return id;
}

/** 视口中心对应的画布坐标 */
export function viewportCenter(api: ExcalidrawImperativeAPI): { x: number; y: number } {
  const appState = api.getAppState();
  return viewportCoordsToSceneCoords(
    {
      clientX: appState.offsetLeft + appState.width / 2,
      clientY: appState.offsetTop + appState.height / 2,
    },
    appState,
  );
}

/** 以 center 为中心插入新公式，并选中它 */
export async function insertFormula(
  api: ExcalidrawImperativeAPI,
  latex: string,
  center: { x: number; y: number },
) {
  const appState = api.getAppState();
  const fontSize = appState.currentItemFontSize;
  const color = appState.currentItemStrokeColor;
  const rendered = await renderFormula(latex, { fontSize, color });
  const fileId = addFile(api, rendered.dataURL);
  const customData: FormulaData = { kind: "latex", latex, fontSize, color, renderedWidth: rendered.width };
  const [element] = convertToExcalidrawElements([
    {
      type: "image",
      fileId,
      x: center.x - rendered.width / 2,
      y: center.y - rendered.height / 2,
      width: rendered.width,
      height: rendered.height,
      // 图片数据随草稿文件一起保存，不需要 Excalidraw 再上传
      status: "saved",
      customData,
    },
  ]);
  api.setActiveTool({ type: "selection" });
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), element],
    appState: { selectedElementIds: { [element.id]: true } },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** 画布上当前可见区域是否包含 point（画布坐标） */
export function isInViewport(api: ExcalidrawImperativeAPI, point: { x: number; y: number }): boolean {
  const appState = api.getAppState();
  const topLeft = viewportCoordsToSceneCoords(
    { clientX: appState.offsetLeft, clientY: appState.offsetTop },
    appState,
  );
  const bottomRight = viewportCoordsToSceneCoords(
    { clientX: appState.offsetLeft + appState.width, clientY: appState.offsetTop + appState.height },
    appState,
  );
  return point.x >= topLeft.x && point.x <= bottomRight.x && point.y >= topLeft.y && point.y <= bottomRight.y;
}

/** 用新的 LaTeX 重新渲染已有公式：保持左边缘和垂直中心不动，保持手动缩放后的字号和颜色 */
export async function updateFormula(api: ExcalidrawImperativeAPI, element: FormulaElement, latex: string) {
  const fontSize = effectiveFontSize(element);
  const { color } = element.customData;
  const rendered = await renderFormula(latex, { fontSize, color });
  const fileId = addFile(api, rendered.dataURL);
  const customData: FormulaData = { kind: "latex", latex, fontSize, color, renderedWidth: rendered.width };
  const updated = newElementWith(element, {
    fileId,
    width: rendered.width,
    height: rendered.height,
    y: element.y + element.height / 2 - rendered.height / 2,
    crop: null,
    status: "saved",
    customData,
  });
  api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === element.id ? updated : e)),
    appState: { selectedElementIds: { [element.id]: true } },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}
