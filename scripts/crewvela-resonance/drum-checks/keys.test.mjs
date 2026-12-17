import assert from "node:assert/strict"
import {test} from "node:test"
import {bind} from "./src/keys.ts"

function exercise() {
  const button = new EventTarget()
  let count = 0
  const unbind = bind(button, () => count++)
  const click = () => button.dispatchEvent(new Event("click"))
  const key = (code = "Space", repeat = false) => {
    const event = Object.assign(new Event("keydown", {cancelable: true}), {code, repeat})
    const runDefault = button.dispatchEvent(event)
    if (runDefault && code === "Space" && !repeat) click()
    return event.defaultPrevented
  }
  return { key, click, unbind, hits: () => count }
}

test("a single space plays once", () => {
  const t = exercise()
  assert.ok(t.key())
  assert.equal(t.hits(), 1)
})
test("holding space does not retrigger", () => {
  const t = exercise()
  t.key()
  for (let i = 0; i < 12; i++) assert.ok(t.key("Space", true))
  assert.equal(t.hits(), 1)
})
test("two discrete taps play twice", () => {
  const t = exercise()
  t.key()
  t.key()
  assert.equal(t.hits(), 2)
})
test("pointer trigger", () => {
  const t = exercise()
  t.click()
  assert.equal(t.hits(), 1)
})
test("other keys preserve default behavior", () => {
  const t = exercise()
  assert.equal(t.key("Tab"), false)
  assert.equal(t.hits(), 0)
})
test("unmount removes both listeners", () => {
  const t = exercise()
  t.unbind()
  t.click()
  assert.equal(t.key("Space", true), false)
  assert.equal(t.hits(), 0)
})
