import type { CodecModules } from "./codecs.js";
import type { DecodeOptions, ImageInput } from "./preprocess.js";

export type Backend = "webgpu" | "wasm";

/** A download the worker reports progress for. */
export type Download = "model" | "runtime";

/** ONNX Runtime's JSEP build at `url` (a directory, such as a CDN path), and the SHA-256 of each of its two files. */
export interface RuntimeSource {
  url: string;
  sha256: { mjs: string; wasm: string };
}

export interface InitRequest {
  type: "init";
  modelUrl: string;
  /** Expected lowercase hex SHA-256 of the model file; `null` skips the check. */
  sha256: string | null;
  backends: Backend[];
  wasmPaths: string | undefined;
  runtime: RuntimeSource | undefined;
  numThreads: number | undefined;
  /**
   * Directory URL of the jSquash codec .wasm files, the compiled codecs, `null` for the browser decoders only, or
   * `undefined` for `codecs/` beside the worker script.
   */
  codecs: string | CodecModules | null | undefined;
  cacheName: string | null;
  /** Bytes of `ort-wasm-simd-threaded.jsep.wasm`; when set, both backends run the JSEP build and nothing is fetched. */
  wasmBinary: ArrayBuffer | undefined;
}

export interface EmbedRequest {
  type: "embed";
  id: number;
  images: ImageInput[];
  decode: DecodeOptions;
  /** Return the resized RGB bytes as well (for parity checks). */
  withPixels: boolean;
}

export type Request = InitRequest | EmbedRequest;

export interface ImageResult {
  /** Unit vector [512], or `null` when the image could not be decoded. */
  embedding: Float32Array | null;
  error: string | null;
  pixels?: Uint8Array;
}

export type Response =
  | { type: "progress"; what: Download; loaded: number; total: number | null }
  | { type: "loaded"; backend: Backend; threads: number | null }
  | { type: "ready"; backend: Backend; adapter: string | null }
  | { type: "embedded"; id: number; results: ImageResult[] }
  | { type: "error"; id: number | null; message: string };
