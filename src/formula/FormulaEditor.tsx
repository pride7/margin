import { useEffect, useRef, useState } from "react";
import { renderFormula, type RenderedFormula } from "./formula";

const PREVIEW_DELAY_MS = 120;
const PREVIEW_FONT_SIZE = 28;

interface Props {
  mode: "insert" | "edit";
  initialLatex: string;
  theme: "light" | "dark";
  color: string;
  /** 插入或更新公式；抛出异常时编辑框保持打开并显示错误 */
  onSubmit: (latex: string) => Promise<void>;
  onClose: () => void;
}

type Preview =
  | { state: "empty" }
  | { state: "loading" }
  | { state: "ok"; formula: RenderedFormula }
  | { state: "error"; message: string };

export function FormulaEditor({ mode, initialLatex, theme, color, onSubmit, onClose }: Props) {
  const [latex, setLatex] = useState(initialLatex);
  const [preview, setPreview] = useState<Preview>({ state: initialLatex.trim() ? "loading" : "empty" });
  const [submitting, setSubmitting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current!;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, []);

  // 停止输入片刻后渲染预览；只采用最后一次请求的结果
  useEffect(() => {
    if (!latex.trim()) {
      setPreview({ state: "empty" });
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const formula = await renderFormula(latex, { fontSize: PREVIEW_FONT_SIZE, color });
        if (!stale) setPreview({ state: "ok", formula });
      } catch (error) {
        if (!stale) setPreview({ state: "error", message: errorMessage(error) });
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [latex, color]);

  const canSubmit = latex.trim() !== "" && preview.state !== "error" && !submitting;

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onSubmit(latex.trim());
    } catch (error) {
      setPreview({ state: "error", message: errorMessage(error) });
      setSubmitting(false);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 输入法组字时按回车是在确认候选词，不能当作提交
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="rd-formula-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`rd-formula rd-formula--${theme}`} role="dialog" aria-label="公式">
        <div className="rd-formula__title">{mode === "edit" ? "编辑公式" : "插入公式"}</div>
        <textarea
          ref={textareaRef}
          className="rd-formula__input"
          value={latex}
          onChange={(e) => setLatex(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="LaTeX，例如 \int_0^1 f(x)\,\mathrm{d}x"
          rows={3}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <div className="rd-formula__preview" aria-live="polite">
          {preview.state === "ok" && (
            <img
              src={preview.formula.dataURL}
              width={preview.formula.width}
              height={preview.formula.height}
              alt={latex}
            />
          )}
          {preview.state === "loading" && <span className="rd-formula__hint">渲染中…</span>}
          {preview.state === "empty" && <span className="rd-formula__hint">预览</span>}
          {preview.state === "error" && <span className="rd-formula__error">{preview.message}</span>}
        </div>
        <div className="rd-formula__footer">
          <span className="rd-formula__hint">Enter {mode === "edit" ? "更新" : "插入"} · Shift+Enter 换行 · Esc 取消</span>
          <button className="rd-formula__submit" onClick={() => void submit()} disabled={!canSubmit}>
            {mode === "edit" ? "更新" : "插入"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** MathJax 的 TexError 不继承 Error，只带 message 字段 */
function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : String(error);
}
