import type { KeyboardEvent } from "react";

// WebView2 does not insert a newline on Ctrl+Enter in a textarea. Keep
// Shift+Enter native, and let the IME finish choosing a candidate first.
export function composerKey(
  e: KeyboardEvent<HTMLTextAreaElement>,
  update: (text: string) => void,
  submit: () => void,
) {
  if (
    e.key !== "Enter" ||
    e.defaultPrevented ||
    e.nativeEvent.isComposing ||
    e.nativeEvent.keyCode === 229
  )
    return;
  if (e.ctrlKey) {
    e.preventDefault();
    const field = e.currentTarget;
    const {
      selectionStart: start,
      selectionEnd: end,
      value,
      maxLength,
    } = field;
    if (
      field.readOnly ||
      field.disabled ||
      (maxLength >= 0 && value.length - (end - start) >= maxLength)
    )
      return;
    // Use the browser's own edit history where available (including undo).
    if (
      field.ownerDocument.activeElement === field &&
      field.ownerDocument.execCommand?.("insertText", false, "\n")
    )
      return;
    field.setRangeText("\n", start, end, "end");
    update(field.value);
    return;
  }
  if (e.shiftKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  if (!e.repeat) submit();
}
