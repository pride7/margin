import { useSyncExternalStore } from "react";

/** 手写设置，存在 localStorage，跨草稿保留 */
export interface PenSettings {
  /** 落笔力度 1（轻触即出墨）–10（按实才出墨） */
  pressLevel: number;
  /** 平滑 0（不平滑，最跟手）–10（最平稳） */
  smoothLevel: number;
}

export const PEN_SETTINGS_RANGE = {
  pressLevel: { min: 1, max: 10, step: 1 },
  smoothLevel: { min: 0, max: 10, step: 1 },
} as const;

export const DEFAULT_PEN_SETTINGS: PenSettings = { pressLevel: 4, smoothLevel: 4 };

const STORAGE_KEY = "research-draft:pen-settings";

function clamp(value: unknown, { min, max }: { min: number; max: number }, fallback: number): number {
  return typeof value === "number" && value >= min && value <= max ? value : fallback;
}

function load(): PenSettings {
  let saved: Partial<PenSettings> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    // 损坏的设置直接用默认值
  }
  return {
    pressLevel: clamp(saved.pressLevel, PEN_SETTINGS_RANGE.pressLevel, DEFAULT_PEN_SETTINGS.pressLevel),
    smoothLevel: clamp(saved.smoothLevel, PEN_SETTINGS_RANGE.smoothLevel, DEFAULT_PEN_SETTINGS.smoothLevel),
  };
}

let current = load();
const listeners = new Set<() => void>();

export function getPenSettings(): PenSettings {
  return current;
}

export function setPenSettings(patch: Partial<PenSettings>) {
  current = { ...current, ...patch };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePenSettings(): PenSettings {
  return useSyncExternalStore(subscribe, getPenSettings);
}

/**
 * 落笔力度 → 接触强度门槛。实测轻触约 0.1–0.3，按实约 0.6–0.9。
 * 收笔门槛低于落笔门槛（滞回），写快时压力略降不会断笔。
 */
export function pressThresholds(level: number): { press: number; release: number } {
  const press = 0.1 + (level - 1) * 0.05; // 1 → 0.10，10 → 0.55
  return { press, release: Math.max(0.06, press * 0.55) };
}

/** 平滑程度 → One Euro 滤波参数；0 表示不滤波 */
export function smoothingParams(level: number): { minCutoff: number; beta: number } | null {
  if (level <= 0) return null;
  // 截止频率越低越平稳；level 4 ≈ 2.4Hz / 0.25
  return { minCutoff: 10 * 0.7 ** level, beta: 0.6 * 0.8 ** level };
}
