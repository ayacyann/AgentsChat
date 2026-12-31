import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_CSS_PATH = "src/agents/projects/project.css";
const MONITOR_CSS_PATH = "src/agents/monitor.css";

async function readProjectFile(relativePath) {
  return readFile(path.join(ROOT_DIR, ...relativePath.split("/")), "utf8");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripCssComments(css) {
  let out = "";
  let quote = "";
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    const next = css[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < css.length) {
        out += next;
        i += 1;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) break;
      out += " ";
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    out += ch;
  }
  return out;
}

function extractCssSelectors(css) {
  const cleaned = stripCssComments(css);
  const selectors = [];
  let buffer = "";
  let quote = "";
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (quote) {
      buffer += ch;
      if (ch === "\\" && i + 1 < cleaned.length) {
        buffer += cleaned[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buffer += ch;
      continue;
    }
    if (ch === ";" || ch === "}") {
      buffer = "";
      continue;
    }
    if (ch === "{") {
      const prelude = buffer.trim();
      if (prelude && !prelude.startsWith("@")) {
        selectors.push(prelude);
      }
      buffer = "";
      continue;
    }
    buffer += ch;
  }
  return selectors;
}

function findMissingHooks(css, hooks) {
  const selectors = extractCssSelectors(css).map((selector) =>
    selector.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""'),
  );
  return hooks.filter((hook) => {
    const pattern = new RegExp(`${escapeRegExp(hook)}(?![A-Za-z0-9_-])`);
    return !selectors.some((selector) => pattern.test(selector));
  });
}

test("layout-contract-required-hooks", async () => {
  const [projectCss, monitorCss] = await Promise.all([
    readProjectFile(PROJECT_CSS_PATH),
    readProjectFile(MONITOR_CSS_PATH),
  ]);
  const combinedCss = `${projectCss}\n${monitorCss}`;
  const requiredHooks = [".ux-recovery-card",".ux-recovery-headline",".ux-recovery-action",".ux-summary-strip",".ux-verdict-pill",".ux-usage-metric"];

  const missingCombined = findMissingHooks(combinedCss, requiredHooks);
  assert.equal(
    missingCombined.length,
    0,
    `Missing required UX CSS hooks across project.css and monitor.css: ${missingCombined.join(", ")}`,
  );

  const missingMonitor = findMissingHooks(monitorCss, [
    ".ux-recovery-card",
    ".ux-recovery-headline",
    ".ux-recovery-action",
  ]);
  assert.equal(
    missingMonitor.length,
    0,
    `Missing recovery hooks in ${MONITOR_CSS_PATH}: ${missingMonitor.join(", ")}`,
  );

  const missingAcceptance = findMissingHooks(projectCss, [
    ".ux-summary-strip",
    ".ux-verdict-pill",
    ".ux-usage-metric",
  ]);
  assert.equal(
    missingAcceptance.length,
    0,
    `Missing acceptance hooks in ${PROJECT_CSS_PATH}: ${missingAcceptance.join(", ")}`,
  );
});

test("layout-contract-detects-missing-hook", async () => {
  const [projectCss, monitorCss] = await Promise.all([
    readProjectFile(PROJECT_CSS_PATH),
    readProjectFile(MONITOR_CSS_PATH),
  ]);
  const combinedCss = `${projectCss}\n${monitorCss}`;
  const nonexistentHooks = [".ux-nonexistent-hook"];

  const missing = findMissingHooks(combinedCss, nonexistentHooks);
  assert.equal(
    missing.length,
    1,
    `Expected nonexistent hook count to be 1, got ${missing.length}`,
  );
  assert.deepEqual(missing, nonexistentHooks);

  const decoyCss = [
    "/* .ux-nonexistent-hook { display: block; } */",
    ".ux-nonexistent-hook-extra { display: block; }",
    '.other { content: ".ux-nonexistent-hook"; }',
    '.other[data-hook=".ux-nonexistent-hook"] { display: block; }',
  ].join("\n");
  assert.equal(findMissingHooks(decoyCss, nonexistentHooks).length, 1);

  const matchedCss = "@media (max-width: 480px) { button.ux-nonexistent-hook:focus-visible { outline: 2px solid; } }";
  assert.equal(findMissingHooks(matchedCss, nonexistentHooks).length, 0);
});

test("layout-contract-markdown-overflow-guard", async () => {
  const markdownCssPath = "src/components/MarkdownBody.css";
  const css = stripCssComments(await readProjectFile(markdownCssPath));

  assert.equal(
    css.includes("overflow-wrap"),
    true,
    `${markdownCssPath} must include overflow-wrap to prevent long-token overflow`,
  );
  assert.match(
    css,
    /\boverflow-wrap\s*:\s*(?:anywhere|break-word)\b/,
    `${markdownCssPath} must declare overflow-wrap as anywhere or break-word`,
  );
  assert.match(
    css,
    /\bmin-width\s*:\s*0(?:px)?(?:\s|;|})/,
    `${markdownCssPath} must include min-width: 0 shrink guards`,
  );
  assert.match(
    css,
    /\boverflow(?:-x)?\s*:\s*(?:auto|scroll)\b/,
    `${markdownCssPath} must keep horizontal scrolling for wide tables and code blocks`,
  );

  const missingCodeBlockHooks = findMissingHooks(css, [
    ".markdown-code-block",
    ".markdown-code-head",
  ]);
  assert.equal(
    missingCodeBlockHooks.length,
    0,
    `${markdownCssPath} missing markdown code block hooks: ${missingCodeBlockHooks.join(", ")}`,
  );
});
