import { useEffect, useRef } from "react";
import { trackpadSource } from "./bridge";
import {
  DEFAULT_PEN_SETTINGS,
  PEN_SETTINGS_RANGE,
  pressThresholds,
  setPenSettings,
  usePenSettings,
  type PenSettings,
} from "./settings";

interface Props {
  theme: "light" | "dark";
  onClose: () => void;
}

/**
 * 手写设置。打开期间读取触控板但不冻结光标，用实时力度条帮助校准「落笔力度」：
 * 手指在触控板上按，力度条越过竖线就会出墨。
 */
export function PenSettingsDialog({ theme, onClose }: Props) {
  const settings = usePenSettings();
  const meterRef = useRef<HTMLDivElement>(null);
  const meterLabelRef = useRef<HTMLSpanElement>(null);
  const press = pressThresholds(settings.pressLevel).press;
  const pressRef = useRef(press);
  pressRef.current = press;

  useEffect(() => {
    if (!trackpadSource) return;
    const source = trackpadSource;
    void source
      .start((frame) => {
        const z = frame.touches
          .filter((t) => t.state >= 1 && t.state <= 4)
          .reduce((max, t) => Math.max(max, t.z), 0);
        const meter = meterRef.current;
        if (meter) {
          meter.style.width = `${Math.min(z, 1) * 100}%`;
          meter.classList.toggle("rd-pen-meter__fill--ink", z >= pressRef.current);
        }
        if (meterLabelRef.current) {
          meterLabelRef.current.textContent = z === 0 ? "手指放到触控板上试试" : z >= pressRef.current ? "会出墨" : "不出墨";
        }
      })
      .catch(() => {});
    return () => void source.stop().catch(() => {});
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const slider = (key: keyof PenSettings, label: string, left: string, right: string, value: string, hint: string) => (
    <label className="rd-pen-setting">
      <span className="rd-pen-setting__head">
        <span>{label}</span>
        <span className="rd-pen-setting__value">{value}</span>
      </span>
      <span className="rd-pen-setting__row">
        <span className="rd-pen-setting__end">{left}</span>
        <input
          type="range"
          min={PEN_SETTINGS_RANGE[key].min}
          max={PEN_SETTINGS_RANGE[key].max}
          step={PEN_SETTINGS_RANGE[key].step}
          value={settings[key]}
          onChange={(e) => setPenSettings({ [key]: Number(e.target.value) })}
        />
        <span className="rd-pen-setting__end">{right}</span>
      </span>
      <span className="rd-pen-setting__hint">{hint}</span>
    </label>
  );

  return (
    <div className="rd-formula-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`rd-formula rd-formula--${theme} rd-pen-settings`} role="dialog" aria-label="手写设置">
        <div className="rd-formula__title">手写设置</div>

        {slider(
          "pressLevel",
          "落笔力度",
          "轻触",
          "按实",
          String(settings.pressLevel),
          "越轻越容易出墨；太轻的话，手指只是搭着也会画。",
        )}
        {trackpadSource && (
          <div className="rd-pen-meter" aria-hidden>
            <div className="rd-pen-meter__track">
              <div className="rd-pen-meter__fill" ref={meterRef} />
              <div className="rd-pen-meter__mark" style={{ left: `${press * 100}%` }} />
            </div>
            <span className="rd-formula__hint" ref={meterLabelRef}>
              手指放到触控板上试试
            </span>
          </div>
        )}

        {slider(
          "smoothLevel",
          "平滑",
          "跟手",
          "平稳",
          settings.smoothLevel === 0 ? "关" : String(settings.smoothLevel),
          "越高线条越稳、抖动越少，但写得快时笔迹会稍微落后于手指。",
        )}

        <div className="rd-formula__footer">
          <button className="rd-pen-settings__reset" onClick={() => setPenSettings(DEFAULT_PEN_SETTINGS)}>
            恢复默认
          </button>
          <span className="rd-formula__hint">设置在下次进入手写时生效 · Esc 关闭</span>
          <button className="rd-formula__submit" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
