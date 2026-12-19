// Drives each viewer in a fresh headless Chromium per run, samples process-tree RSS, writes JSONL.
// usage: node scripts/run-browser-bench.mjs <viewer> <model> [frames]
//   viewer: legacy | webifc | frag-ifc | frag | frag-full
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const [, , viewer, model, framesArg] = process.argv;
const frames = +(framesArg || 120);
const TIMEOUT_MS = 20 * 60 * 1000;
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };

const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split("?")[0]));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream", "Content-Length": fs.statSync(p).size });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const port = server.address().port;

function treeRssMB(rootPid) {
  try {
    const out = execSync("ps -eo pid=,ppid=,rss=", { encoding: "utf8" });
    const kids = new Map(); const rss = new Map();
    for (const l of out.trim().split("\n")) {
      const [pid, ppid, r] = l.trim().split(/\s+/).map(Number);
      rss.set(pid, r); if (!kids.has(ppid)) kids.set(ppid, []); kids.get(ppid).push(pid);
    }
    let sum = 0; const st = [rootPid];
    while (st.length) { const p = st.pop(); sum += rss.get(p) || 0; st.push(...(kids.get(p) || [])); }
    return Math.round(sum / 1024);
  } catch { return null; }
}

const browser = await chromium.launch({
  args: ["--enable-precise-memory-info", "--js-flags=--max-old-space-size=12288", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
// Chromium runs as a child of this node process: sample the whole tree minus node itself.
const browserRss = () => (treeRssMB(process.pid) ?? 0) - Math.round(process.memoryUsage().rss / 2 ** 20);
let peak = 0; const baseline = browserRss();
const sampler = setInterval(() => { peak = Math.max(peak, browserRss()); }, 100);
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const logs = [];
page.on("console", (m) => { if (m.type() === "error") logs.push(m.text().slice(0, 300)); });
page.on("response", (r) => { if (r.status() >= 400) logs.push("HTTP " + r.status() + " " + r.url()); });
page.on("pageerror", (e) => logs.push(String(e).slice(0, 300)));
let crashed = false; page.on("crash", () => { crashed = true; });

const html = viewer.startsWith("frag") ? "frag" : viewer;
const args = { ifcUrl: `/models/${model}.ifc`, fragUrl: `/frag/${model}.frag`, mode: viewer === "frag-ifc" ? "ifc" : "frag", lod: viewer === "frag-full" ? "full" : "default", frames, closeFrames: +(process.env.CLOSE_FRAMES || 0) };
let result;
const t0 = Date.now();
try {
  await page.goto(`http://localhost:${port}/${html}.html`);
  await page.waitForFunction(() => typeof window.runBench === "function");
  result = await Promise.race([
    page.evaluate((a) => window.runBench(a), args),
    new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), TIMEOUT_MS)),
  ]);
  result.ok = true;
  await page.screenshot({ path: path.join(ROOT, "results/shots", `${model}__${viewer}.png`) });
} catch (e) {
  result = { ok: false, error: (crashed ? "renderer crashed (likely OOM) " : "") + String(e.message || e).split("\n")[0].slice(0, 300) };
}
clearInterval(sampler);
Object.assign(result, { viewerKey: viewer, model, wallMs: Date.now() - t0, peakProcRssMB: peak, baselineProcRssMB: baseline, errors: logs.slice(0, 5) });
fs.mkdirSync(path.join(ROOT, "results"), { recursive: true });
fs.appendFileSync(path.join(ROOT, process.env.OUT_FILE || "results/browser.jsonl"), JSON.stringify(result) + "\n");
console.log(JSON.stringify(result));
await browser.close().catch(() => {});
server.close();
process.exit(0);
