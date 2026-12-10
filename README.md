# sscd-onnx-web

Detect duplicate images in the browser: crops, rescales, recompressions, filters, mirrored and edited reposts. Images
never leave the device.

**Try it:** [chad-loder.github.io/sscd-onnx-web](https://chad-loder.github.io/sscd-onnx-web/) compares two images
side by side. Paste, drop or choose an image for each side.

[![The demo calls a captioned, rescaled repost a copy of the original, at cosine similarity 0.671](docs/demo.webp)](https://chad-loder.github.io/sscd-onnx-web/)

[SSCD](https://arxiv.org/abs/2202.10261) turns each image into a vector, a list of 512 numbers, and two images are
copies when their vectors are close. `sscd-onnx-web` runs the model from
[`sscd-onnx`](https://github.com/chad-loder/sscd-onnx) and computes the same vectors as the Python package, so a browser
and a server can compare images against each other with one threshold.

```ts
import { SSCDEmbedder, THRESHOLD, cosine } from "sscd-onnx-web";

const sscd = await SSCDEmbedder.create({ wasmPaths: "/ort/" });
const [a, b] = await sscd.embed([fileA, fileB]); // Blob, ArrayBuffer, ImageBitmap or ImageData
const isCopy = cosine(a, b) >= THRESHOLD; // 0.37
sscd.close();
```

The model runs in a worker, on WebGPU when the browser has it and on WebAssembly otherwise, so the page stays
responsive. Each vector is a `Float32Array` of 512 unit-length values; store them as you would the Python
package's.

## How it compares

Perceptual hashes such as [pHash](https://www.phash.org/) and
[PDQ](https://github.com/facebook/ThreatExchange/tree/main/pdq) hold up to resizing, recompression and mild color
edits, but the hash describes the entire frame, so crops, mirroring, small rotations, borders and meme captions move it
too far to match: crop away 30% of an image and PDQ finds none of the copies. SSCD learns the descriptor instead of
designing it by hand, from the edits people make to reposted images, including text pasted over the top, so a meme
usually matches the photo it was made from. At one false match in 10 million pairs it finds about 71% of a broad mix of
edited copies, where PDQ finds about 50%. It looks for copies of the same image, unlike semantic embeddings such as
[CLIP](https://arxiv.org/abs/2103.00020), which will happily match two different photos of the same dog. The
[Python package's README](https://github.com/chad-loder/sscd-onnx#is-sscd-right-for-your-images) covers the history
and where SSCD falls short.

## Install

```sh
npm install sscd-onnx-web
```

Releases from v0.1.2 on are published from GitHub Actions with npm provenance, which `npm audit signatures` checks.
Each release's tarball also carries a GitHub build attestation:

```sh
npm pack sscd-onnx-web@0.1.2
gh attestation verify sscd-onnx-web-0.1.2.tgz --repo chad-loder/sscd-onnx-web
```

To build from a clone instead:

```sh
pnpm install && pnpm build    # writes dist/, and the demo to site/index.html
```

## The demo

The demo is a single 4 MB HTML file, `site/index.html`, built with React 19. It inlines the worker and the image
decoders, so it needs no server of its own: open it from any static host, or attach it to an email. It downloads two
things, in parallel and with a progress bar each: the model from Hugging Face (98 MB) and ONNX Runtime from jsDelivr
(30 MB). Both are checked against pinned SHA-256 hashes and kept in Cache Storage, so later visits start offline. Add
`?backend=wasm` to the URL to skip WebGPU.

## Serving it

The embedder fetches a few files at runtime. Serve them from your own origin:

- **The model.** By default `create()` downloads the published 98 MB FP32 graph from Hugging Face, checks its SHA-256
  and keeps it in Cache Storage. To host it yourself, pass `modelUrl` and `sha256`.
- **ONNX Runtime.** Copy `ort-wasm-simd-threaded.jsep.{mjs,wasm}` and `ort-wasm-simd-threaded.{mjs,wasm}` from
  `onnxruntime-web/dist` into one directory and pass it as `wasmPaths`.
- **Image decoders.** Copy the five jSquash `.wasm` files (`mozjpeg_dec`, `squoosh_png_bg`, `webp_dec`, `avif_dec`,
  `jxl_dec`) into `codecs/` beside the worker script, or pass `codecPath`. Vite, webpack and Parcel bundle the
  worker themselves and give it a hashed name, so with a bundler pass `codecPath`.
- **Or ONNX Runtime from a CDN.** Pass `runtime: CDN_RUNTIME` and the worker fetches the JSEP build from jsDelivr,
  checks both files against hashes pinned in this package, and caches them with the model. Pass `codecModules` (the
  five decoders, compiled) to serve nothing but the page. `scripts/build-demo.mjs` does both for the demo.
- **Headers, for fast WebAssembly.** Multithreaded WebAssembly needs `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp`. Without them it runs on one thread. WebGPU does not need them.

## Options

`SSCDEmbedder.create(options)`:

| option | default | |
|---|---|---|
| `modelUrl`, `sha256` | the published FP32 graph and its hash | a self-hosted model; `sha256: null` skips the check |
| `backends` | `["webgpu", "wasm"]` | backends to try, in order |
| `wasmPaths` | | URL of the ONNX Runtime files |
| `codecPath` | `codecs/` beside the worker | URL of the decoder files; `null` uses the browser's decoders |
| `runtime` | | ONNX Runtime's JSEP build from a URL with pinned hashes, in place of `wasmPaths`; `CDN_RUNTIME` is jsDelivr |
| `onProgress` | | `(what, loaded, total)` as the model and the runtime download |
| `wasmBinary` | | ONNX Runtime's JSEP binary, in place of `wasmPaths`; both backends then run it |
| `codecModules` | | the decoders as compiled `WebAssembly.Module`s by file name (`CODEC_FILES`), in place of `codecPath` |
| `cacheName` | `"sscd-onnx"` | Cache Storage bucket for the model and runtime, each re-checked against its hash; `null` disables caching, and a model without `sha256` is never cached |
| `numThreads` | chosen by ONNX Runtime | WebAssembly threads |
| `warmupTimeoutMs` | 10,000 | how long multithreaded WebAssembly may take to warm up before falling back to one thread |
| `workerUrl` | `worker.js` beside the module | the worker script, when it is not bundled or served beside the module |

`embed(images, { exif, maxPixels })` applies EXIF orientation by default and rejects images over 50 megapixels.
`embedDetailed` returns a result per image, with an error instead of a vector for images that fail to decode,
rather than rejecting the whole batch.

## Image formats

JPEG, PNG, WebP, AVIF and JPEG XL decode in WebAssembly rather than with the browser's own decoders, because those
differ from Pillow, most of all in Safari. With them, JPEG, PNG and WebP give the same pixels as the Python package,
and AVIF and JPEG XL are within a few levels, which moves scores on ordinary photos by less than 0.001. GIF and BMP use the browser's
decoder and also match.

HEIC decodes only in Safari, with Safari's own decoder. Some CDNs serve HEIC to Safari and JPEG or WebP to other
browsers for the same URL. The two copies are different encodings, so their vectors differ slightly: SSCD still
matches them as copies, but they are not identical. If exact agreement with a server matters, give both sides the same
file bytes.

## Speed

On an Apple M-series Mac mini, per image, including decoding and resizing:

| browser | WebGPU | WebAssembly |
|---|---|---|
| Chrome | 17 ms | 107 ms (12 threads) |
| Safari | 57 ms | 1.4 to 2.9 s (1 thread) |

Use WebGPU in Safari. Multithreaded WebAssembly does not complete in Safari 26, so the embedder detects that during
warm-up and falls back to one thread, which is slow.

## Checking it against the Python package

The vectors match the Python package's float64 reference on all 470 parity images, in Chrome and Safari, within
the same bound `sscd-onnx verify` enforces. To rerun the check:

```sh
python -I test/check_parity.py list REFERENCE_NPZ www/parity-list.json
node scripts/serve.mjs --model MODEL_DIR --images PARITY_IMAGES_DIR --results /tmp/results
# open http://127.0.0.1:8320/parity.html?backend=webgpu&name=chrome-webgpu
python -I test/check_parity.py check REFERENCE_NPZ PARITY_IMAGES_DIR /tmp/results/chrome-webgpu.json
```

`pnpm test` checks the resize and EXIF orientation code against Pillow.
