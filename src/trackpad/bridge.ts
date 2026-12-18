import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

/** 与 src-tauri/src/trackpad.rs 中的结构一致 */
export interface Touch {
  /** 同一根手指从按下到抬起保持不变 */
  id: number;
  /** 1 刚接触、3 按下、4 按住、5 抬起中、6 残留、7 离开 */
  state: number;
  /** 归一化坐标 0..1，原点在左下角 */
  x: number;
  y: number;
  /** 接触强度，按实后约 0.6–0.9 */
  z: number;
  /** 接触椭圆长轴（mm） */
  size: number;
}

export interface TouchFrame {
  /** 秒 */
  time: number;
  touches: Touch[];
}

export interface TrackpadInfo {
  devices: number;
  widthMm: number;
  heightMm: number;
}

export interface TrackpadSource {
  start(onFrame: (frame: TouchFrame) => void): Promise<TrackpadInfo>;
  stop(): Promise<void>;
  /** 冻结 / 解冻系统光标 */
  lockCursor(locked: boolean): Promise<void>;
}

const tauriSource: TrackpadSource = {
  start(onFrame) {
    const channel = new Channel<TouchFrame>();
    channel.onmessage = onFrame;
    return invoke<TrackpadInfo>("trackpad_start", { channel });
  },
  stop: () => invoke<void>("trackpad_stop"),
  lockCursor: (locked) => invoke<void>("lock_cursor", { locked }),
};

/**
 * 普通浏览器里（npm run dev）没有触控板数据。开发时用模拟源：
 * 在控制台调用 window.__rdFakeTrackpad.emit(frame) 注入触点。
 */
function createFakeSource(): TrackpadSource {
  let listener: ((frame: TouchFrame) => void) | null = null;
  (window as unknown as { __rdFakeTrackpad: unknown }).__rdFakeTrackpad = {
    emit: (frame: TouchFrame) => listener?.(frame),
  };
  return {
    async start(onFrame) {
      listener = onFrame;
      return { devices: 1, widthMm: 121.94, heightMm: 74.08 };
    },
    async stop() {
      listener = null;
    },
    async lockCursor() {},
  };
}

export const trackpadSource: TrackpadSource | null = isTauri()
  ? tauriSource
  : import.meta.env.DEV
    ? createFakeSource()
    : null;
