import type { Touch, TouchFrame } from "./bridge";

/** 第二根手指按到这个强度才算双指手势；轻轻搭在触控板上的拇指不打断书写 */
const GESTURE_Z = 0.25;
/** 接触长轴超过这个值（mm）视为手掌，忽略（手指约 8mm） */
const PALM_MM = 15;
/**
 * 落笔后延迟这么久（秒）才开始画。双指手势的第二根手指通常在这段时间内落下，
 * 这样双指平移/缩放不会先画出一个小点。期间的点会缓存，开始画时一并补上。
 */
const START_DELAY_S = 0.03;

/** 归一化坐标（0..1，原点左下）+ 接触强度 + 时间（秒） */
export interface InkPoint {
  x: number;
  y: number;
  z: number;
  t: number;
}

export type PenAction = { kind: "down" | "move" | "up" } & InkPoint;

export interface TrackResult {
  actions: PenAction[];
  /** 当前书写手指（用于显示指示点）；没有手指或在做双指手势时为 null */
  cursor: (InkPoint & { pressed: boolean }) | null;
}

function isFinger(touch: Touch): boolean {
  // 1–4：接触到按住；5–7 是抬起过程，位置会漂移，不再使用
  return touch.state >= 1 && touch.state <= 4 && touch.size < PALM_MM;
}

/**
 * 把触控板的原始帧转换成「落笔 / 移动 / 收笔」。
 * 只用一根手指书写；出现按实的第二根手指就结束当前笔画，直到所有手指抬起。
 */
export class StrokeTracker {
  /**
   * @param thresholds press：接触强度达到它才落笔；release：落笔后降到它以下才收笔
   *   （比 press 低，写得快、压力略降时不会断笔）。见 settings.ts 的 pressThresholds
   */
  constructor(private readonly thresholds: { press: number; release: number }) {}

  private strokeId: number | null = null;
  private drawing = false;
  private pending: { since: number; points: InkPoint[] } | null = null;
  private last: InkPoint | null = null;
  private multiTouch = false;

  process(frame: TouchFrame): TrackResult {
    const actions: PenAction[] = [];
    const fingers = frame.touches.filter(isFinger);
    const pressing = fingers.filter((t) => t.state >= 3 && t.z >= GESTURE_Z);

    if (pressing.length >= 2) {
      // 双指手势：丢弃还没开始画的点
      this.multiTouch = true;
      this.endStroke(actions, false);
      return { actions, cursor: null };
    }
    if (fingers.length === 0) {
      this.multiTouch = false;
      this.endStroke(actions, true);
      return { actions, cursor: null };
    }
    // 双指手势后要等所有手指都抬起，剩下的那根手指不能接着画
    if (this.multiTouch) return { actions, cursor: null };

    const current = this.strokeId === null ? undefined : fingers.find((t) => t.id === this.strokeId);
    if (this.strokeId !== null && !current) this.endStroke(actions, true);
    const finger = current ?? fingers.reduce((a, b) => (b.z > a.z ? b : a));
    const point: InkPoint = { x: finger.x, y: finger.y, z: finger.z, t: frame.time };
    const pressed = current
      ? finger.z >= this.thresholds.release
      : finger.state >= 3 && finger.z >= this.thresholds.press;

    if (current && !pressed) this.endStroke(actions, true);
    if (pressed) {
      if (this.strokeId === null) {
        this.strokeId = finger.id;
        this.pending = { since: frame.time, points: [] };
      }
      if (this.pending) {
        this.pending.points.push(point);
        if (frame.time - this.pending.since >= START_DELAY_S) this.flushPending(actions);
      } else {
        actions.push({ kind: "move", ...point });
      }
      this.last = point;
    }
    return { actions, cursor: { ...point, pressed } };
  }

  /** 立即结束当前笔画（退出手写模式时调用） */
  cancel(): PenAction[] {
    const actions: PenAction[] = [];
    this.endStroke(actions, true);
    this.multiTouch = false;
    return actions;
  }

  /** 把延迟期间缓存的点作为笔画开头发出去 */
  private flushPending(actions: PenAction[]) {
    if (!this.pending) return;
    const [first, ...rest] = this.pending.points;
    actions.push({ kind: "down", ...first }, ...rest.map((p) => ({ kind: "move" as const, ...p })));
    this.pending = null;
    this.drawing = true;
  }

  /** 结束当前笔画。keepPending：单指快速轻点（如 i 上的点）也要画出来 */
  private endStroke(actions: PenAction[], keepPending: boolean) {
    if (keepPending) this.flushPending(actions);
    if (this.drawing && this.last) actions.push({ kind: "up", ...this.last });
    this.strokeId = null;
    this.drawing = false;
    this.pending = null;
    this.last = null;
  }
}
