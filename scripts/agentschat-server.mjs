import http from "node:http";
import { readFile } from "node:fs/promises";
import { discover, chat } from "./magpie.mjs";
const host = "127.0.0.1:14327";
const files = new URL("../dist/", import.meta.url);
const types = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  jpg: "image/jpeg",
  webp: "image/webp",
  png: "image/png",
  svg: "image/svg+xml",
  woff2: "font/woff2",
};
const server = http.createServer(async (req, res) => {
  const end = (code, value) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(value));
  };
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  if (req.headers.host !== host) return end(403, {});
  try {
    if (req.url === "/api/models" && req.method === "GET")
      return end(200, await discover());
    if (req.url === "/api/chat" && req.method === "POST") {
      if (
        req.headers.origin !== "http://" + host ||
        req.headers["content-type"] !== "application/json"
      )
        return end(403, {});
      let bytes = 0;
      const chunks = [];
      for await (const part of req) {
        if ((bytes += part.length) > 256000)
          return end(413, { error: "对话过长，请新建会话" });
        chunks.push(part);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString());
      const controller = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      return end(200, await chat(input, controller.signal));
    }
    const path = req.url === "/" ? "index.html" : req.url.slice(1);
    if (
      req.method !== "GET" ||
      (path !== "index.html" &&
        !/^assets\/[\w.-]+\.(js|css|svg|png|jpg|webp|woff2)$/.test(path))
    )
      return end(404, {});
    const file = await readFile(new URL(path, files));
    res.writeHead(200, { "content-type": types[path.split(".").pop()] });
    res.end(file);
  } catch (e) {
    end(502, {
      error:
        e instanceof SyntaxError
          ? "无效 JSON"
          : e.code === "ENOENT"
            ? "请先 npm run build"
            : e.message,
    });
  }
});
server.listen(14327, "127.0.0.1", () =>
  console.log("AgentsChat http://" + host),
);
