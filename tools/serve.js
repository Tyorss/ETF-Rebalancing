#!/usr/bin/env node
/* 초경량 정적 서버 (로컬 미리보기·검증용).  사용: node tools/serve.js [port]  → http://localhost:8799 */
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..", "web");
const PORT = parseInt(process.argv[2] || "8799", 10);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  const fp = path.join(ROOT, p);
  if (!fp.startsWith(ROOT)) { res.writeHead(403); return res.end("forbidden"); }
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(fp)] || "application/octet-stream",
      "Cache-Control": "no-store" });
    res.end(buf);
  });
}).listen(PORT, () => console.log(`serving ${ROOT} → http://localhost:${PORT}`));
