import {
  CaptureUpdateAction,
  getFreeDrawSvgPath,
  newElementWith,
  restoreElements,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawFreeDrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

type LocalPoint = ExcalidrawFreeDrawElement["points"][number];

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * 笔画粗细用固定压力，不用 Excalidraw 的「按速度模拟压力」：触控板每秒约 120 个点，
 * 比鼠标密得多，会被当成写得很慢，线条整体变粗、粗细忽大忽小。
 */
const PRESSURE = 0.5;

/**
 * 抬指时接触面迅速缩小，位置会漂移出一个小尾巴。收笔时，末尾强度低于「最近一段峰值」这个比例的点视为抬指过程，去掉。
 * 用最近一段而不是整笔的峰值：写字过程中压力本来就会慢慢变化。
 */
const TAIL_Z_RATIO = 0.75;
const TAIL_WINDOW = 20;
const MAX_TAIL_POINTS = 8;

/** Excalidraw 暗色模式对画布的处理，预览要一致 */
const DARK_FILTER = "invert(93%) hue-rotate(180deg)";

function randomInt(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function randomId(): string {
  return `ink-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 一条笔迹（触控板手写和按住 D 书写共用），保留送来的每一个点（Excalidraw 自己的指针处理会按动画帧节流，丢掉一半以上的点）。
 *
 * 书写过程中只在覆盖层上用 SVG 画预览（形状与 Excalidraw 渲染一致），不碰场景：
 * 不触发整个画布重绘和 onChange，延迟更低。收笔时才把元素加入场景，整笔是一个撤销步骤。
 * （若逐帧把半成品放进场景，Excalidraw 提交撤销记录时会把它当作「本地未完成的元素」过滤掉，撤销失效。）
 */
export class InkStroke {
  private template: ExcalidrawFreeDrawElement;
  private points: LocalPoint[] = [];
  private zs: number[] = [];
  private frame = 0;
  private readonly path: SVGPathElement;

  constructor(
    private readonly api: ExcalidrawImperativeAPI,
    previewLayer: SVGSVGElement,
    origin: { x: number; y: number },
    z: number,
  ) {
    const appState = api.getAppState();
    const [element] = restoreElements(
      [
        {
          type: "freedraw",
          id: randomId(),
          x: origin.x,
          y: origin.y,
          // restoreElements 会丢掉少于 2 个点的笔迹（视为看不见），先占位，实际的点由 add() 填入
          points: [
            [0, 0],
            [0, 0],
          ],
          pressures: [PRESSURE, PRESSURE],
          simulatePressure: false,
          strokeColor: appState.currentItemStrokeColor,
          backgroundColor: appState.currentItemBackgroundColor,
          fillStyle: appState.currentItemFillStyle,
          strokeWidth: appState.currentItemStrokeWidth,
          strokeStyle: appState.currentItemStrokeStyle,
          roughness: appState.currentItemRoughness,
          opacity: appState.currentItemOpacity,
          seed: randomInt(),
          versionNonce: randomInt(),
        } as unknown as ExcalidrawElement,
      ],
      null,
    );
    this.template = element as ExcalidrawFreeDrawElement;

    this.path = document.createElementNS(SVG_NS, "path");
    this.path.setAttribute("fill", this.template.strokeColor);
    this.path.setAttribute("opacity", String(this.template.opacity / 100));
    previewLayer.style.filter = appState.theme === "dark" ? DARK_FILTER : "none";
    previewLayer.appendChild(this.path);
    this.add(origin, z);
  }

  /** 追加一个点（画布坐标），下一帧刷新预览 */
  add(point: { x: number; y: number }, z: number) {
    const local = [point.x - this.template.x, point.y - this.template.y] as unknown as LocalPoint;
    const last = this.points[this.points.length - 1];
    if (last && last[0] === local[0] && last[1] === local[1]) return;
    this.points.push(local);
    this.zs.push(z);
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.renderPreview();
    });
  }

  /** 结束笔画：去掉抬指时漂移的尾巴，加入场景，作为一个撤销步骤 */
  finish() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const peak = Math.max(...this.zs.slice(-TAIL_WINDOW));
    let trim = 0;
    while (
      trim < MAX_TAIL_POINTS &&
      this.points.length - trim > 1 &&
      this.zs[this.zs.length - 1 - trim] < peak * TAIL_Z_RATIO
    ) {
      trim++;
    }
    if (trim) this.points = this.points.slice(0, -trim);

    this.api.updateScene({
      elements: [...this.api.getSceneElementsIncludingDeleted(), this.build(true)],
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    // 等 Excalidraw 把正式的笔画画出来再移除预览，避免闪一下
    requestAnimationFrame(() => requestAnimationFrame(() => this.path.remove()));
  }

  /** 放弃这一笔：不加入场景，只移除预览 */
  cancel() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.path.remove();
  }

  private build(final: boolean): ExcalidrawFreeDrawElement {
    // 轻点只有一个点；Excalidraw 自己画点时也是两个相同的点，否则重新打开草稿时会被当成空元素丢掉
    const points = this.points.length === 1 ? [this.points[0], this.points[0]] : [...this.points];
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return newElementWith(this.template, {
      points,
      pressures: points.map(() => PRESSURE),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      // Excalidraw 在抬笔时才设置，影响笔画末端的形状
      lastCommittedPoint: final ? points[points.length - 1] : null,
    });
  }

  private renderPreview() {
    const element = this.build(false);
    const { zoom, scrollX, scrollY, offsetLeft, offsetTop } = this.api.getAppState();
    // 画布坐标 → 屏幕坐标：(x + scroll) * zoom + offset
    const tx = (element.x + scrollX) * zoom.value + offsetLeft;
    const ty = (element.y + scrollY) * zoom.value + offsetTop;
    this.path.setAttribute("d", getFreeDrawSvgPath(element));
    this.path.setAttribute("transform", `translate(${tx} ${ty}) scale(${zoom.value})`);
  }
}
