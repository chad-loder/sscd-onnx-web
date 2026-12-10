/**
 * Detect duplicate images in the browser: SSCD vectors that match the `sscd-onnx` Python package.
 *
 * ```ts
 * const sscd = await SSCDEmbedder.create({ wasmPaths: "/ort/" });
 * const [a, b] = await sscd.embed([fileA, fileB]);
 * const copy = cosine(a, b) >= THRESHOLD;
 * ```
 *
 * The model runs in a dedicated worker on WebGPU when the browser has an adapter, else on WebAssembly (SIMD, and
 * multithreaded when the page is cross-origin isolated). Both run the FP32 graph; descriptors match the Python package
 * to within the FP32 bound its `verify` command enforces.
 */

import type { CodecModules } from "./codecs.js";
import type { DecodeOptions, ImageInput } from "./preprocess.js";
import type { Backend, Download, ImageResult, InitRequest, Response, RuntimeSource } from "./protocol.js";

export { CODEC_FILES } from "./codecs.js";
export type { CodecFile, CodecModules } from "./codecs.js";
export { EMBED_SIZE, INPUT_SIZE, ImageDecodeError, preprocess } from "./preprocess.js";
export type { DecodeOptions, ImageInput } from "./preprocess.js";
export type { Backend, Download, ImageResult, RuntimeSource } from "./protocol.js";
export { CDN_RUNTIME } from "./runtime.js";

/** Cosine at or above which two images are treated as copies; raise toward 0.5 if a false match is costly. */
export const THRESHOLD = 0.37;

/** The published FP32 graph with a dynamic batch dimension. */
export const MODEL = {
  url: "https://huggingface.co/chadloder/sscd-onnx/resolve/64cf75b8702a1aeb196477dfbd115f099e4e0da4/sscd_disc_mixup_fp32.onnx",
  sha256: "c3c0732a3113bf29858902431e3fdbf054687e3c6ad621954775797dfc9d656a",
  size: 98152742,
} as const;

export interface EmbedderOptions {
  /** Model URL (default: the published FP32 graph). */
  modelUrl?: string;
  /** Expected SHA-256 of the model; `null` skips the check. Defaults to the published hash when `modelUrl` is unset. */
  sha256?: string | null;
  /** Backends to try in order (default `["webgpu", "wasm"]`). */
  backends?: Backend[];
  /**
   * URL prefix serving onnxruntime-web's `ort-wasm-simd-threaded.jsep.{mjs,wasm}` (WebGPU) and
   * `ort-wasm-simd-threaded.{mjs,wasm}` (WebAssembly).
   */
  wasmPaths?: string;
  /** WebAssembly threads; ONNX Runtime picks a default and uses 1 unless the page is cross-origin isolated. */
  numThreads?: number;
  /**
   * Directory URL serving the jSquash decoder .wasm files (default `codecs/` beside the worker script). `null` decodes
   * with the browser only, which differs from Pillow on Safari and for transparent images.
   */
  codecPath?: string | null;
  /** The decoders already compiled, by file name; overrides `codecPath`. For pages that ship as one file. */
  codecModules?: CodecModules;
  /**
   * Bytes of onnxruntime-web's `ort-wasm-simd-threaded.jsep.wasm`; overrides `wasmPaths`. Both backends then run this
   * build and ONNX Runtime fetches nothing. Requires bundling `onnxruntime-web` without the
   * `onnxruntime-web-use-extern-wasm` condition, so its loader script is part of the worker.
   */
  wasmBinary?: ArrayBuffer;
  /**
   * Cache Storage bucket for the model and runtime, re-verified against their hashes on every load; `null` disables
   * caching. A file without a hash is never cached. Caching is skipped where the browser refuses it.
   */
  cacheName?: string | null;
  /** How long multithreaded WebAssembly may take for the warm-up inference before falling back to one thread. */
  warmupTimeoutMs?: number;
  /** Worker script URL, for bundlers that emit the worker elsewhere. */
  workerUrl?: URL | string;
  /**
   * Load ONNX Runtime's JSEP build from a directory URL, such as a CDN, instead of `wasmPaths`: both files are
   * checked against `sha256`, kept in Cache Storage like the model, and both backends run this build. Use
   * `CDN_RUNTIME` for the onnxruntime-web release this package is built against.
   */
  runtime?: RuntimeSource;
  /** Called as the model and the runtime download; `total` is `null` when the server does not say. */
  onProgress?: (what: Download, loaded: number, total: number | null) => void;
}

export interface EmbedOptions extends DecodeOptions {
  /** Also return the resized 320 × 320 RGB bytes. */
  withPixels?: boolean;
}

class WarmupTimeoutError extends Error {
  constructor(threads: number | null) {
    super(`WebAssembly warm-up with ${threads ?? "default"} threads did not finish`);
  }
}

/** Cosine similarity of two unit vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    s += (a[i] as number) * (b[i] as number);
  }
  return s;
}

export class SSCDEmbedder {
  readonly backend: Backend;
  /** WebGPU adapter description, or `null` on WebAssembly. */
  readonly adapter: string | null;
  #worker: Worker;
  #next = 1;
  /** Why the embedder stopped, or `null` while it runs. */
  #closed: string | null = null;
  #pending = new Map<number, { resolve: (r: ImageResult[]) => void; reject: (e: Error) => void }>();

  private constructor(worker: Worker, backend: Backend, adapter: string | null) {
    this.#worker = worker;
    this.backend = backend;
    this.adapter = adapter;
    worker.onmessage = (ev: MessageEvent<Response>) => {
      const msg = ev.data;
      if (msg.type === "ready" || msg.type === "loaded" || msg.type === "progress" || msg.id === null) {
        return;
      }
      const p = this.#pending.get(msg.id);
      this.#pending.delete(msg.id);
      if (msg.type === "embedded") {
        p?.resolve(msg.results);
      } else {
        p?.reject(new Error(msg.message));
      }
    };
    // An uncaught worker error leaves its state unknown, so the embedder stops rather than risk lost replies.
    worker.onerror = (ev) => this.#shutDown(`worker failed: ${ev.message}`);
  }

  /**
   * Start the worker, fetch and verify the model, open a session on the first backend that works, and run one warm-up
   * inference. Multithreaded WebAssembly that does not finish the warm-up within `warmupTimeoutMs` (default 10 s;
   * ONNX Runtime 1.31 with more than one thread hangs in Safari 26.2) is replaced by a single-threaded session.
   */
  static async create(opts: EmbedderOptions = {}): Promise<SSCDEmbedder> {
    try {
      return await SSCDEmbedder.#start(opts);
    } catch (err) {
      if (err instanceof WarmupTimeoutError && opts.numThreads !== 1) {
        return SSCDEmbedder.#start({ ...opts, backends: ["wasm"], numThreads: 1 });
      }
      throw err;
    }
  }

  static async #start(opts: EmbedderOptions): Promise<SSCDEmbedder> {
    // Vite, webpack and Parcel bundle a worker only when it is constructed with this literal form.
    const worker =
      opts.workerUrl !== undefined
        ? new Worker(new URL(opts.workerUrl, location.href), { type: "module" })
        : new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    const init: InitRequest = {
      codecs:
        opts.codecModules ??
        (typeof opts.codecPath === "string" ? new URL(opts.codecPath, location.href).href : opts.codecPath),
      wasmBinary: opts.wasmBinary,
      runtime: opts.runtime,
      type: "init",
      modelUrl: opts.modelUrl ?? MODEL.url,
      sha256: opts.sha256 !== undefined ? opts.sha256 : opts.modelUrl === undefined ? MODEL.sha256 : null,
      backends: opts.backends ?? ["webgpu", "wasm"],
      wasmPaths: opts.wasmPaths,
      numThreads: opts.numThreads,
      cacheName: opts.cacheName !== undefined ? opts.cacheName : "sscd-onnx",
    };
    const warmupMs = opts.warmupTimeoutMs ?? 10_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ready = await new Promise<Extract<Response, { type: "ready" }>>((resolve, reject) => {
        worker.onmessage = (ev: MessageEvent<Response>) => {
          const msg = ev.data;
          if (msg.type === "progress") {
            opts.onProgress?.(msg.what, msg.loaded, msg.total);
          } else if (msg.type === "loaded" && msg.backend === "wasm" && msg.threads !== 1) {
            timer = setTimeout(() => reject(new WarmupTimeoutError(msg.threads)), warmupMs);
          } else if (msg.type === "ready") {
            resolve(msg);
          } else if (msg.type === "error") {
            reject(new Error(msg.message));
          }
        };
        worker.onerror = (ev) => reject(new Error(ev.message || "worker failed to start"));
        worker.postMessage(init);
      });
      return new SSCDEmbedder(worker, ready.backend, ready.adapter);
    } catch (err) {
      worker.terminate();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Embed images into unit vectors [512], one result per input in order. An image that cannot be decoded gets
   * `embedding: null` and an `error`; a runtime failure rejects the whole call.
   */
  embedDetailed(images: ImageInput[], opts: EmbedOptions = {}): Promise<ImageResult[]> {
    if (this.#closed !== null) {
      return Promise.reject(new Error(this.#closed));
    }
    const id = this.#next++;
    const { withPixels = false, ...decode } = opts;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      try {
        this.#worker.postMessage({ type: "embed", id, images, decode, withPixels });
      } catch (err) {
        // DataCloneError: a closed ImageBitmap, or a value the structured clone cannot copy.
        this.#pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** Embed images, throwing on the first one that cannot be decoded. */
  async embed(images: ImageInput[], opts: DecodeOptions = {}): Promise<Float32Array[]> {
    const results = await this.embedDetailed(images, opts);
    return results.map((r, i) => {
      if (r.embedding === null) {
        throw new Error(`image ${i}: ${r.error}`);
      }
      return r.embedding;
    });
  }

  /** Stop the worker and release the session; later calls reject. */
  close(): void {
    this.#shutDown("embedder closed");
  }

  #shutDown(reason: string): void {
    this.#closed ??= reason;
    this.#worker.terminate();
    for (const p of this.#pending.values()) {
      p.reject(new Error(reason));
    }
    this.#pending.clear();
  }
}
