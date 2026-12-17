// Run locally from this project. Native key activation is left to Edge.
import { chromium } from "playwright"
import { readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import assert from "node:assert/strict"

const source = stripTypeScriptTypes(readFileSync(new URL("./src/keys.ts",import.meta.url),"utf8"))
const browser = await chromium.launch({channel:"msedge",headless:true})
try {
  for (const [state, variant, expected] of [
    ["first",source.replace("event.preventDefault()", "").replace("if (event.repeat) return",""),[2,4,1]],
    ["after handover",source.replace("if (event.repeat) return",""),[1,3,1]],
    ["after review",source,[1,1,1]]
  ]) {
    const page = await browser.newPage({offline:true})
    await page.setContent('<button>SPACE</button>')
    await page.addScriptTag({content:variant.replaceAll("export function","function")+
      "\nwindow.hitCount=0; bind(document.querySelector('button'),()=>window.hitCount++);"})
    await page.locator("button").focus()
    const read=()=>page.evaluate(()=>{const n=window.hitCount;window.hitCount=0;return n})
    await page.keyboard.press("Space")
    const tap=await read()
    for(let j=0;j<3;j++) await page.keyboard.down("Space")
    await page.keyboard.up("Space")
    const hold=await read()
    await page.locator('button').click()
    const actual=[tap,hold,await read()]
    console.log(state,actual)
    assert.deepEqual(actual,expected)
    await page.close()
  }
} finally {await browser.close()}
