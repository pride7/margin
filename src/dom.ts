/** 焦点是否在可输入文字的地方（输入框、文本框、可编辑元素）。在这些地方不拦截快捷键 */
export function isWritable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}
