/**
 * The worker script and the image decoders, inlined into the page by the build. ONNX Runtime and the model are the
 * only downloads.
 */

import workerSource from "inline:worker";
import avif from "inline:avif_dec.wasm";
import jxl from "inline:jxl_dec.wasm";
import jpeg from "inline:mozjpeg_dec.wasm";
import png from "inline:squoosh_png_bg.wasm";
import webp from "inline:webp_dec.wasm";
import type { CodecModules, EmbedderOptions } from "../src/index.js";

export async function inlinedAssets(): Promise<Pick<EmbedderOptions, "workerUrl" | "codecModules">> {
  const entries = Object.entries({
    "avif_dec.wasm": avif,
    "jxl_dec.wasm": jxl,
    "mozjpeg_dec.wasm": jpeg,
    "squoosh_png_bg.wasm": png,
    "webp_dec.wasm": webp,
  });
  const compiled = await Promise.all(entries.map(([, bytes]) => WebAssembly.compile(bytes.slice().buffer)));
  return {
    workerUrl: URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" })),
    codecModules: Object.fromEntries(entries.map(([file], i) => [file, compiled[i]])) as CodecModules,
  };
}
