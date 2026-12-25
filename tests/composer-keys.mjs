import assert from "node:assert/strict";

// Exercise real text editing in both Chromium and the packaged WebView2.
export async function checkBreaks(field) {
  const caret = (start, end = start) =>
    field.evaluate((el, [a, b]) => el.setSelectionRange(a, b), [start, end]);
  const value = async (expected) =>
    assert.equal(await field.inputValue(), expected);
  for (const key of ["Control+Enter", "Shift+Enter"]) {
    await field.fill("甲乙");
    await caret(1);
    await field.press(key);
    await value("甲\n乙");
    assert.deepEqual(
      await field.evaluate((el) => [el.selectionStart, el.selectionEnd]),
      [2, 2],
    );
    await field.press("Control+z");
    await value("甲乙");
    await field.fill("甲替换乙");
    await caret(1, 3);
    await field.press(key);
    await value("甲\n乙");
  }
  const max = await field.evaluate((el) => el.maxLength);
  assert(max > 1 && max <= 8000);
  await field.fill("甲".repeat(max));
  await caret(max);
  await field.press("Control+Enter");
  await value("甲".repeat(max));
  await caret(max - 1, max);
  await field.press("Control+Enter");
  await value("甲".repeat(max - 1) + "\n");

  // An IME confirmation must stay with the input method. A held key should
  // not submit again. Synthetic keydowns do not perform browser editing.
  await field.fill("中文候选");
  assert.deepEqual(
    await field.evaluate((el) =>
      [{ isComposing: true }, { keyCode: 229 }, { repeat: true }].map(
        (init) => {
          const event = new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            bubbles: true,
            cancelable: true,
            ...init,
          });
          if (init.keyCode)
            Object.defineProperty(event, "keyCode", { value: 229 });
          return el.dispatchEvent(event);
        },
      ),
    ),
    [true, true, false],
  );
  await value("中文候选");
  assert.equal(await field.page().getByRole("dialog").count(), 0);
  await field.fill("");
}
