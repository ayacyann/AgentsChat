// Run after npm run build. Only the desktop transport is simulated. No model calls.
import assert from "node:assert/strict";
import { preview } from "vite";
import { chromium } from "playwright";
import { models } from "../src/agents/workbuddy.ts";
import { familyIds } from "../src/agents/catalog.ts";

const badgeNames = {
  deepseek: "DeepSeek",
  gpt: "OpenAI",
  claude: "Claude",
  gemini: "Gemini",
  qwen: "Qwen",
  glm: "Z.ai",
  kimi: "Kimi",
  minimax: "Minimax",
  grok: "Grok",
  doubao: "Doubao",
  ernie: "Wenxin",
  mistral: "Mistral",
  hunyuan: "Hunyuan",
  llama: "Meta",
  gemma: "Gemma",
  perplexity: "Perplexity",
};

import { seedProfile } from "./sample-pool.mjs";
const server = await preview({
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
let browser;
try {
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : undefined,
  });
  for (const width of [820, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 760 } });
    page.setDefaultTimeout(8000);
    await page.addInitScript((ids) => {
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        async invoke(method, args) {
          if (method === "available_agents")
            return { dsh: false, claude: false };
          if (method === "inspect_magpie")
            return {
              base: "http://127.0.0.1:3425/v1",
              status: "online",
              models: ids,
              bindings: {},
            };
          if (method === "credential_status") return {};
          if (method === "route_chat") return "测试回复";
          if (method === "workbuddy_chat")
            return {
              model: args.model,
              choices: [{ message: { content: "测试回复" } }],
            };
          throw new Error(method);
        },
      };
    }, models);
    await seedProfile(page);
    page.on("dialog", (d) => d.accept());
    await page.goto(origin);
    const sizes = new Set();
    async function check(selector) {
      const portraits = page.locator(selector + " .portrait");
      await portraits.first().waitFor();
      const records = await portraits.evaluateAll(async (nodes) =>
        Promise.all(
          nodes.map(async (node) => {
            const face = node.querySelector(".face");
            const badge = node.querySelector(".brand-badge");
            await Promise.all([
              face.decode(),
              badge.querySelector("img").decode(),
            ]);
            const r = face.getBoundingClientRect();
            const b = badge.getBoundingClientRect();
            const parent = node.closest("button, .saved, article, .card");
            const bounds = parent?.getBoundingClientRect();
            return {
              family: node.dataset.family,
              size: r.width,
              clear:
                b.bottom <= r.y + r.height * 0.25 + 0.1 &&
                b.left >= r.x + r.width * 0.75 - 0.1,
              outside:
                b.top < r.top &&
                b.right > r.right &&
                getComputedStyle(node).overflow === "visible",
              clipped:
                parent?.matches("nav button") &&
                (b.top < bounds.top || b.right > bounds.right),
              readable: b.width >= 12 && b.height >= 12,
            };
          }),
        ),
      );
      for (const item of records) {
        sizes.add(item.size);
        assert(
          item.clear && item.outside && !item.clipped && item.readable,
          selector + " " + JSON.stringify(item),
        );
      }
      return records.map((r) => r.family);
    }
    await check(".intro");
    await page.setViewportSize({ width, height: 900 });
    await check(".intro");
    await page.setViewportSize({ width, height: 760 });
    if (width < 1080) await page.getByLabel("切换模型池").click();
    await check(".card");
    if (width < 1080) await page.locator("aside .close").click();
    await page.locator("nav .solo-start:has(.portrait)").first().click();
    await check("nav");
    await page.locator("textarea").fill("test");
    await page.getByLabel("发送", { exact: true }).click();
    await check("article");
    if (width === 1280 && process.argv.includes("--preview")) {
      await page.locator("nav").screenshot({ path: ".dev/nav-portraits.png" });
    }
    await page.getByText("配置供应商", { exact: true }).click();
    await page.getByRole("button", { name: "形象与名称" }).click();
    assert.deepEqual(await check(".gallery"), familyIds);
    const names = await page
      .locator(".gallery .portrait")
      .evaluateAll(async (nodes) =>
        Object.fromEntries(
          await Promise.all(
            nodes.map(async (node) => {
              const icon = node.querySelector(".brand-badge img");
              const source = await (await fetch(icon.currentSrc)).text();
              const xml = new DOMParser().parseFromString(
                source,
                "image/svg+xml",
              );
              return [
                node.dataset.family,
                xml.querySelector("title")?.textContent,
              ];
            }),
          ),
        ),
      );
    assert.deepEqual(names, badgeNames);
    await check(".saved");
    const avatarSources = await page
      .locator(".gallery .face")
      .evaluateAll((nodes) => nodes.map((n) => n.currentSrc));
    assert.equal(new Set(avatarSources).size, familyIds.length);
    await page.getByRole("button", { name: "查看原画" }).click();
    const art = await page
      .locator(".gallery .artwork")
      .evaluateAll(async (nodes) =>
        Promise.all(
          nodes.map(async (img) => {
            await img.decode();
            if (
              img.naturalWidth !== img.naturalHeight ||
              img.naturalWidth < 800
            )
              throw Error("Invalid square artwork: " + img.alt);
            return img.currentSrc;
          }),
        ),
      );
    assert.deepEqual(art, avatarSources);
    assert.equal(await page.locator(".gallery .brand-badge").count(), 0);
    await page.getByRole("button", { name: "返回圆形头像" }).click();
    assert.deepEqual(await check(".gallery"), familyIds);
    assert.deepEqual(
      [...sizes].sort((a, b) => a - b),
      [20, 28, 36, 46, 48, 50, 64, 76],
    );
    console.log(
      "PASS",
      width,
      "px,",
      familyIds.length,
      "families,",
      sizes.size,
      "sizes",
    );
    if (width === 1280 && process.argv.includes("--preview")) {
      // Present the real component at a larger size after testing normal layout.
      await page.setViewportSize({ width: 1440, height: 1640 });
      await page.addStyleTag({
        content: `
        .dialog {width: 1326px; max-height: 1550px}
        .gallery {grid-template-columns: repeat(4,1fr); gap: 16px;
          padding: 24px; background: #242531}
        .gallery button {padding: 18px 0 12px; gap: 10px}
        .gallery .portrait {width: 232px!important; height: 232px!important}
        .gallery small {font-size: 22px; color: #efeff8}
      `,
      });
      const gallery = page.locator(".gallery");
      await gallery.screenshot({ path: ".dev/portraits-large.png" });
      await page.getByRole("button", { name: "查看原画" }).click();
      await page.addStyleTag({
        content: `
        .gallery.art {grid-template-columns: repeat(4,1fr)}
        .gallery .artwork {width: 272px}
        .gallery.art small {font-size: 22px}
        .gallery.art button {padding: 8px 0}
      `,
      });
      await page
        .locator(".gallery .artwork")
        .evaluateAll((nodes) => Promise.all(nodes.map((n) => n.decode())));
      await gallery.screenshot({ path: ".dev/portraits-art.png" });
      // Keep the two unmodified references beside GPT for a same-scale pose check.
      await page.addStyleTag({
        content: `
        .gallery.art {grid-template-columns: repeat(3,1fr)}
        .gallery.art button:not(:is([aria-label="Claude"],[aria-label="GPT"],[aria-label="Gemini"])) {display:none}
        .gallery.art [aria-label="Claude"] {order:-1}
        .gallery.art .artwork {width:388px}
      `,
      });
      assert.equal(await gallery.locator("button:visible").count(), 3);
      await gallery.screenshot({ path: ".dev/gpt-reference.png" });
    }
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
