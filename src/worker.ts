/// <reference lib="webworker" />
/**
 * Dedicated module worker that owns the ONNX Runtime session. Decoding, resizing and inference all run here, so the
 * page's main thread stays free. Requests are served one at a time in arrival order.
 */

import type * as Ort from "onnxruntime-web";
import { setCodecs } from "./codecs.js";
import { DEFAULT_MAX_PIXELS, EMBED_SIZE, INPUT_SIZE, decode, normalize, resize } from "./preprocess.js";
import type {
  Backend,
  Download,
  EmbedRequest,
  ImageResult,
  InitRequest,
  Request,
  Response,
  RuntimeSource,
} from "./protocol.js";

declare const self: DedicatedWorkerGlobalScope;

const INPUT_NAME = "image";
const OUTPUT_NAME = "embedding";
const NORM_TOLERANCE = 1e-5;
const BATCH = 8;
const JSEP = "ort-wasm-simd-threaded.jsep";

let ort: typeof Ort;
let session: Ort.InferenceSession | null = null;

/**
 * WebGPU uses the JSEP build (`ort-wasm-simd-threaded.jsep.*`). The C++ WebGPU EP (`onnxruntime-web/webgpu`) is no
 * faster in Chrome and slows to seconds per image in Safari 26.2. The WebAssembly backend uses the plain build
 * (`ort-wasm-simd-threaded.*`), which carries no JSEP code, unless the page supplied the JSEP binary for both.
 */
async function runtime(backend: Backend, jsepOnly: boolean): Promise<typeof Ort> {
  return backend === "webgpu" || jsepOnly ? import("onnxruntime-web") : import("onnxruntime-web/wasm");
}
let queue: Promise<void> = Promise.resolve();

function post(msg: Response, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verified(buf: ArrayBuffer, sha256: string | null): Promise<boolean> {
  return sha256 === null || hex(await crypto.subtle.digest("SHA-256", buf)) === sha256.toLowerCase();
}

const PROGRESS_MS = 100;

/** The response body, reporting bytes received at most every `PROGRESS_MS`, and once more at the end. */
async function readWithProgress(res: globalThis.Response, report: (loaded: number, total: number | null) => void): Promise<ArrayBuffer> {
  const header = Number(res.headers.get("content-length"));
  const total = header > 0 && !res.headers.get("content-encoding") ? header : null;
  const reader = res.body?.getReader();
  if (!reader) {
    const buf = await res.arrayBuffer();
    report(buf.byteLength, buf.byteLength);
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    loaded += value.byteLength;
    if (performance.now() - last >= PROGRESS_MS) {
      last = performance.now();
      report(loaded, total);
    }
  }
  report(loaded, loaded);
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

/** `op`'s result, or `undefined` when Cache Storage refuses (private windows, opaque origins, a full quota). */
async function bestEffort<T>(op: () => Promise<T>): Promise<T | undefined> {
  try {
    return await op();
  } catch {
    return undefined;
  }
}

/**
 * File bytes from the Cache Storage copy when it still matches `sha256`, else from the network, with progress. A file
 * without a hash is never cached, since nothing could tell a stale copy from the current one.
 */
async function loadVerified(
  what: Download,
  url: string,
  sha256: string | null,
  cacheName: string | null,
  quiet = false,
): Promise<ArrayBuffer> {
  const report = (loaded: number, total: number | null) => quiet || post({ type: "progress", what, loaded, total });
  const cache =
    cacheName !== null && sha256 !== null && "caches" in self ? await bestEffort(() => caches.open(cacheName)) : undefined;
  const hit = cache && (await bestEffort(() => cache.match(url)));
  if (hit) {
    const buf = await bestEffort(() => hit.arrayBuffer());
    if (buf && (await verified(buf, sha256))) {
      report(buf.byteLength, buf.byteLength);
      return buf;
    }
    await bestEffort(() => cache.delete(url));
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`${what} fetch ${url}: HTTP ${res.status}`);
  }
  const buf = await readWithProgress(res, report);
  if (!(await verified(buf, sha256))) {
    throw new Error(`${what} ${url} does not match SHA-256 ${sha256}`);
  }
  if (cache) {
    // The Response constructor copies the bytes, so `buf` stays usable without a second copy here.
    const copy = new globalThis.Response(buf, { headers: { "content-type": res.headers.get("content-type") ?? "" } });
    await bestEffort(() => cache.put(url, copy));
  }
  return buf;
}

/** ONNX Runtime's JSEP loader script and binary from `runtime.url`, each checked against its pinned hash. */
async function loadRuntime(runtime: RuntimeSource, cacheName: string | null): Promise<{ mjs: string; wasm: ArrayBuffer }> {
  const base = runtime.url.endsWith("/") ? runtime.url : `${runtime.url}/`;
  const [mjs, wasm] = await Promise.all([
    // The 50 KB loader reports nothing, so the runtime's progress is the 30 MB binary's.
    loadVerified("runtime", `${base}${JSEP}.mjs`, runtime.sha256.mjs, cacheName, true),
    loadVerified("runtime", `${base}${JSEP}.wasm`, runtime.sha256.wasm, cacheName),
  ]);
  // ONNX Runtime imports the loader by URL; a blob: URL of the checked bytes keeps it from fetching an unchecked copy.
  return { mjs: URL.createObjectURL(new Blob([mjs], { type: "text/javascript" })), wasm };
}

async function gpuAdapter(): Promise<string | null> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    return null;
  }
  const info = adapter.info;
  // Safari reports "apple" for both vendor and architecture.
  return [...new Set([info?.vendor, info?.architecture, info?.description].filter(Boolean))].join(" ") || "unknown";
}

/** `codecs/` beside this script; a blob: worker has no directory, so the page must name one or pass the modules. */
function defaultCodecs(): string {
  if (self.location.protocol === "blob:") {
    throw new Error("a worker started from a blob: URL needs codecPath or codecModules");
  }
  return new URL("codecs/", self.location.href).href;
}

async function init(req: InitRequest): Promise<void> {
  setCodecs(req.codecs === undefined ? defaultCodecs() : req.codecs);
  const [model, fetched] = await Promise.all([
    loadVerified("model", req.modelUrl, req.sha256, req.cacheName),
    req.runtime ? loadRuntime(req.runtime, req.cacheName) : null,
  ]);
  try {
    await openSession(req, model, fetched);
  } finally {
    // ONNX Runtime imports the loader while creating the first session; nothing reads the URL after that.
    if (fetched) {
      URL.revokeObjectURL(fetched.mjs);
    }
  }
}

async function openSession(req: InitRequest, model: ArrayBuffer, fetched: { mjs: string; wasm: ArrayBuffer } | null): Promise<void> {
  const wasmBinary = fetched?.wasm ?? req.wasmBinary;
  const wasmPaths = fetched ? { mjs: fetched.mjs } : req.wasmPaths;
  const errors: string[] = [];
  for (const backend of req.backends) {
    let adapter: string | null = null;
    if (backend === "webgpu") {
      adapter = await gpuAdapter();
      if (adapter === null) {
        errors.push("webgpu: no adapter");
        continue;
      }
    }
    try {
      ort = await runtime(backend, wasmBinary !== undefined);
      if (wasmBinary !== undefined) {
        ort.env.wasm.wasmBinary = wasmBinary;
      }
      if (wasmPaths !== undefined) {
        ort.env.wasm.wasmPaths = wasmPaths;
      }
      if (req.numThreads !== undefined) {
        ort.env.wasm.numThreads = req.numThreads;
      }
      // One provider per attempt, so the backend reported is the one that runs.
      session = await ort.InferenceSession.create(new Uint8Array(model), {
        executionProviders: [backend],
        graphOptimizationLevel: "all",
      });
    } catch (err) {
      errors.push(`${backend}: ${String(err)}`);
      continue;
    }
    if (!session.inputNames.includes(INPUT_NAME) || !session.outputNames.includes(OUTPUT_NAME)) {
      throw new Error(`model has inputs ${session.inputNames} and outputs ${session.outputNames}, not image/embedding`);
    }
    // The page times the warm-up run from "loaded" to "ready", so a runtime that hangs is detected and replaced.
    post({ type: "loaded", backend, threads: backend === "wasm" ? ort.env.wasm.numThreads ?? null : null });
    try {
      await run(normalize(new Uint8Array(3 * INPUT_SIZE ** 2).fill(128)), 1);
    } catch (err) {
      // A GPU can open the session and still fail or compute garbage; the next backend gets its turn.
      errors.push(`${backend} warm-up: ${String(err)}`);
      await session.release().catch(() => undefined);
      session = null;
      continue;
    }
    post({ type: "ready", backend, adapter });
    return;
  }
  throw new Error(`no backend could load the model: ${errors.join("; ")}`);
}

/** Unit-norm, finite rows only; anything else means the runtime computed garbage. */
function checkRow(e: Float32Array): void {
  let ss = 0;
  for (const v of e) {
    if (!Number.isFinite(v)) {
      throw new Error("non-finite embedding");
    }
    ss += v * v;
  }
  const err = Math.abs(Math.sqrt(ss) - 1);
  if (err > NORM_TOLERANCE) {
    throw new Error(`embedding misses unit norm by ${err.toExponential(2)}`);
  }
}

async function run(batch: Float32Array, n: number): Promise<Float32Array[]> {
  if (!session) {
    throw new Error("embedder is not initialized");
  }
  const input = new ort.Tensor("float32", batch.subarray(0, n * 3 * INPUT_SIZE ** 2), [n, 3, INPUT_SIZE, INPUT_SIZE]);
  const out = await session.run({ [INPUT_NAME]: input });
  const t = out[OUTPUT_NAME];
  if (!t) {
    throw new Error("no embedding output");
  }
  const data = (await t.getData(true)) as Float32Array;
  input.dispose();
  const rows: Float32Array[] = [];
  for (let i = 0; i < n; i++) {
    const row = data.slice(i * EMBED_SIZE, (i + 1) * EMBED_SIZE);
    checkRow(row);
    rows.push(row);
  }
  return rows;
}

async function embed(req: EmbedRequest): Promise<void> {
  const results: ImageResult[] = req.images.map(() => ({ embedding: null, error: null }));
  const opts = { exif: req.decode.exif ?? true, maxPixels: req.decode.maxPixels ?? DEFAULT_MAX_PIXELS };
  const per = 3 * INPUT_SIZE ** 2;
  const batch = new Float32Array(BATCH * per);
  let slots: number[] = [];
  const flush = async (): Promise<void> => {
    const rows = await run(batch, slots.length);
    slots.forEach((idx, j) => {
      (results[idx] as ImageResult).embedding = rows[j] as Float32Array;
    });
    slots = [];
  };
  for (const [idx, image] of req.images.entries()) {
    try {
      const rgb = resize(await decode(image, opts));
      if (req.withPixels) {
        (results[idx] as ImageResult).pixels = rgb;
      }
      normalize(rgb, batch, slots.length * per);
      slots.push(idx);
    } catch (err) {
      (results[idx] as ImageResult).error = String(err);
    }
    if (slots.length === BATCH) {
      await flush();
    }
  }
  if (slots.length) {
    await flush();
  }
  const transfer = results.flatMap((r) => [r.embedding?.buffer, r.pixels?.buffer]).filter((b) => b !== undefined);
  post({ type: "embedded", id: req.id, results }, transfer as Transferable[]);
}

self.onmessage = (ev: MessageEvent<Request>) => {
  const req = ev.data;
  queue = queue.then(async () => {
    try {
      await (req.type === "init" ? init(req) : embed(req));
    } catch (err) {
      post({ type: "error", id: req.type === "embed" ? req.id : null, message: String(err) });
    }
  });
};
