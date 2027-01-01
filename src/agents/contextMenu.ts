/**
 * Allow the browser/WebView native context menu inside editable fields or when
 * the user has selected text (copy/paste/select-all), while keeping blank
 * workspace chrome clean.
 */
export function allowNativeContextMenu(event: MouseEvent): boolean {
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest("input, textarea, [contenteditable='true']")
  ) {
    return true;
  }
  const selection = window.getSelection?.();
  return !!selection && selection.toString().trim().length > 0;
}
