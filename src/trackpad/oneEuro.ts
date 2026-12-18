/**
 * One Euro 滤波（Casiez et al., CHI 2012）：慢速时强平滑去抖，快速时弱平滑减少滞后。
 * 输入单位为 mm、时间为秒。
 */

const DERIVATIVE_CUTOFF = 1.0;

/**
 * minCutoff：静止时的截止频率（Hz），越小越稳，但慢写时越「跟不上」；
 * beta：速度对截止频率的放大系数，越大，快写时越跟手。见 settings.ts 的 smoothingParams
 */
export interface OneEuroParams {
  minCutoff: number;
  beta: number;
}

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

class OneEuro1D {
  private value: number | null = null;
  private derivative = 0;

  constructor(private readonly params: OneEuroParams) {}

  filter(x: number, dt: number): number {
    if (this.value === null || dt <= 0) {
      this.value = x;
      return x;
    }
    const rawDerivative = (x - this.value) / dt;
    this.derivative += alpha(DERIVATIVE_CUTOFF, dt) * (rawDerivative - this.derivative);
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(this.derivative);
    this.value += alpha(cutoff, dt) * (x - this.value);
    return this.value;
  }
}

/** params 为 null 时不滤波，原样输出 */
export class OneEuroFilter2D {
  private readonly x: OneEuro1D | null;
  private readonly y: OneEuro1D | null;
  private lastTime: number | null = null;

  constructor(params: OneEuroParams | null) {
    this.x = params && new OneEuro1D(params);
    this.y = params && new OneEuro1D(params);
  }

  filter(point: { x: number; y: number }, time: number): { x: number; y: number } {
    if (!this.x || !this.y) return point;
    const dt = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;
    return { x: this.x.filter(point.x, dt), y: this.y.filter(point.y, dt) };
  }
}
