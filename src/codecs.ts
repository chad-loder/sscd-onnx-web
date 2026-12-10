/**
 * WebAssembly image decoders (jSquash), loaded on first use per format. Each returns straight-alpha RGBA in the
 * file's own color values, without applying EXIF orientation. `setCodecs` takes either a directory serving the
 * `CODEC_FILES`, or those files already compiled.
 */

export type Format = "jpeg" | "png" | "webp" | "avif" | "jxl" | "other";

/** The decoder .wasm file for each format, as shipped by jSquash. */
export const CODEC_FILES = {
  jpeg: "mozjpeg_dec.wasm",
  png: "squoosh_png_bg.wasm",
  webp: "webp_dec.wasm",
  avif: "avif_dec.wasm",
  jxl: "jxl_dec.wasm",
} as const;

export type CodecFile = (typeof CODEC_FILES)[keyof typeof CODEC_FILES];

/** Compiled decoders by file name; a format missing here falls back to the browser decoder. */
export type CodecModules = Partial<Record<CodecFile, WebAssembly.Module>>;

type Decoder = (bytes: Uint8Array) => Promise<ImageData | null>;

let source: string | CodecModules | null = null;
const loaded = new Map<Format, Promise<Decoder>>();

/** Directory URL of the codec .wasm files, the compiled codecs, or `null` to decode with the browser only. */
export function setCodecs(codecs: string | CodecModules | null): void {
  source = typeof codecs === "string" && !codecs.endsWith("/") ? `${codecs}/` : codecs;
  loaded.clear();
}

function ascii(b: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...b.subarray(start, end));
}

/** Container format from the leading bytes. */
export function sniff(b: Uint8Array): Format {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return "jpeg";
  }
  if (b[0] === 0x89 && ascii(b, 1, 4) === "PNG") {
    return "png";
  }
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") {
    return "webp";
  }
  if ((b[0] === 0xff && b[1] === 0x0a) || ascii(b, 4, 8) === "JXL ") {
    return "jxl";
  }
  if (ascii(b, 4, 8) === "ftyp") {
    const boxEnd = Math.min(b.length, (((b[0] as number) << 24) | ((b[1] as number) << 16) | ((b[2] as number) << 8) | (b[3] as number)) >>> 0);
    const brands = [ascii(b, 8, 12)];
    for (let p = 16; p + 4 <= boxEnd; p += 4) {
      brands.push(ascii(b, p, p + 4));
    }
    if (brands.includes("avif") || brands.includes("avis")) {
      return "avif";
    }
  }
  return "other";
}

function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer
    ? bytes.buffer
    : bytes.slice().buffer;
}

/** An emscripten codec's `init`, which also accepts a compiled module though jSquash's types omit it. */
type EmscriptenInit = (moduleOrOptions: WebAssembly.Module | { locateFile: (f: string) => string }) => Promise<unknown>;

async function load(format: Exclude<Format, "other">, from: string | CodecModules): Promise<Decoder> {
  const file = CODEC_FILES[format];
  const compiled = typeof from === "string" ? undefined : from[file];
  if (typeof from !== "string" && compiled === undefined) {
    return async () => null;
  }
  const locateFile = (f: string) => new URL(f, from as string).href;
  const emscripten = (init: unknown) => (init as EmscriptenInit)(compiled ?? { locateFile });
  switch (format) {
    case "jpeg": {
      const m = await import("@jsquash/jpeg/decode.js");
      await emscripten(m.init);
      return async (b) => m.default(buffer(b), { preserveOrientation: false });
    }
    case "png": {
      const m = await import("@jsquash/png/decode.js");
      await m.init(compiled ?? locateFile(file));
      return async (b) => m.decode(buffer(b));
    }
    case "webp": {
      const m = await import("@jsquash/webp/decode.js");
      await emscripten(m.init);
      return async (b) => m.default(buffer(b));
    }
    case "avif": {
      const m = await import("@jsquash/avif/decode.js");
      await emscripten(m.init);
      return async (b) => m.default(buffer(b));
    }
    case "jxl": {
      const m = await import("@jsquash/jxl/decode.js");
      await emscripten(m.init);
      return async (b) => m.default(buffer(b));
    }
  }
}

/**
 * Decode with the WebAssembly codec for `format`, or return `null` when there is none, codecs are disabled, or the
 * codec rejects the file (CMYK JPEG, animated WebP), so the caller can fall back to the browser decoder.
 */
export async function decodeWasm(bytes: Uint8Array, format: Format): Promise<ImageData | null> {
  if (source === null || format === "other") {
    return null;
  }
  let p = loaded.get(format);
  if (!p) {
    p = load(format, source);
    loaded.set(format, p);
    // A failed load is retried by the next image of this format, so a network blip does not stick.
    p.catch(() => loaded.get(format) === p && loaded.delete(format));
  }
  // A codec that fails to load throws, so a misconfigured codec path is reported instead of silently degrading.
  const decode = await p;
  try {
    return await decode(bytes);
  } catch {
    return null;
  }
}
