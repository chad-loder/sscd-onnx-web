// Local server for the demo and the parity harness.
//
// Usage: node scripts/serve.mjs [--port 8320] [--model DIR] [--images DIR] [--formats DIR] [--results DIR]
//
// Serves www/ at /, the model directory at /model/, the parity images at /images/, the format corpus at /formats/,
// and accepts parity results as
// POST /results/<name>.json. Every response is cross-origin isolated (COOP + COEP), which multithreaded WebAssembly
// needs for SharedArrayBuffer. Binds to 127.0.0.1 only: localhost is a secure context, so WebGPU, Cache Storage and
// crypto.subtle work without TLS.
import { createReadStream, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    port: { type: "string", default: "8320" },
    model: { type: "string" },
    images: { type: "string" },
    results: { type: "string" },
    formats: { type: "string" },
  },
});
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mounts = [
  ["/model/", args.model],
  ["/images/", args.images],
  ["/formats/", args.formats],
  ["/", join(root, "www")],
].filter(([, dir]) => dir);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".map": "application/json",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".jxl": "image/jxl",
  ".heic": "image/heic",
};
const ISOLATION = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-cache",
};

function resolveFile(urlPath) {
  for (const [prefix, dir] of mounts) {
    if (urlPath.startsWith(prefix)) {
      const base = resolve(dir);
      const file = normalize(join(base, decodeURIComponent(urlPath.slice(prefix.length)) || "index.html"));
      return file === base || file.startsWith(base + sep) ? file : null;
    }
  }
  return null;
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "POST" && url.pathname.startsWith("/results/") && args.results) {
    const name = url.pathname.slice("/results/".length);
    if (!/^[\w.-]+\.json$/.test(name)) {
      res.writeHead(400, ISOLATION).end();
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      mkdirSync(args.results, { recursive: true });
      writeFileSync(join(args.results, name), Buffer.concat(chunks));
      res.writeHead(204, ISOLATION).end();
      console.log(`wrote ${join(args.results, name)}`);
    });
    return;
  }
  const file = resolveFile(url.pathname);
  let st;
  try {
    st = file && statSync(file);
  } catch {
    st = null;
  }
  if (!file || !st?.isFile()) {
    res.writeHead(404, ISOLATION).end();
    return;
  }
  res.writeHead(200, {
    ...ISOLATION,
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": st.size,
  });
  createReadStream(file).pipe(res);
}).listen(Number(args.port), "127.0.0.1", () => {
  console.log(`http://127.0.0.1:${args.port}/`);
});
