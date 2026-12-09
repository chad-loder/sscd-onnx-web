// Embeds an image list in this browser and posts the descriptors, resized-pixel hashes and timings to the local server
// for check_parity.py or check_formats.py. By default it runs the parity set without EXIF orientation, as the float64
// reference does; `list=/formats/list.json&images=/formats/&exif=1&bench=0` runs the format corpus.
import { SSCDEmbedder, type Backend } from "../src/index.js";

const status = document.getElementById("status") as HTMLOutputElement;
const params = new URLSearchParams(location.search);
const backend = (params.get("backend") ?? "webgpu") as Backend;
const name = params.get("name") ?? `${backend}-${Date.now()}`;
const listUrl = params.get("list") ?? "parity-list.json";
const imagesUrl = params.get("images") ?? "/images/";
const exif = params.get("exif") === "1";
const bench = params.get("bench") !== "0";
const CHUNK = 16;

function say(msg: string): void {
  status.textContent = msg;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64(f: Float32Array | Uint8Array): string {
  const u8 = new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) {
    s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

async function main(): Promise<void> {
  const list: string[] = await (await fetch(listUrl)).json();
  const limit = Number(params.get("limit") ?? list.length);
  const names = list.slice(0, limit);
  const t0 = performance.now();
  const sscd = await SSCDEmbedder.create({
    modelUrl: "/model/sscd_disc_mixup_fp32.onnx",
    sha256: "c3c0732a3113bf29858902431e3fdbf054687e3c6ad621954775797dfc9d656a",
    backends: [backend],    wasmPaths: new URL("ort/", location.href).href,
    ...(params.has("threads") ? { numThreads: Number(params.get("threads")) } : {}),
  });
  const loadMs = performance.now() - t0;
  say(`${sscd.backend} ready in ${loadMs.toFixed(0)} ms`);

  const blobs = await Promise.all(names.map(async (n) => (await fetch(`${imagesUrl}${n}`)).blob()));
  const emb = new Float32Array(names.length * 512);
  const pixels: (string | null)[] = [];
  const rawPixels: (string | null)[] = [];
  const errors: (string | null)[] = [];
  const t1 = performance.now();
  for (let i = 0; i < names.length; i += CHUNK) {
    const results = await sscd.embedDetailed(blobs.slice(i, i + CHUNK), { exif, withPixels: true });
    for (const [j, r] of results.entries()) {
      if (r.embedding) {
        emb.set(r.embedding, (i + j) * 512);
      }
      pixels.push(r.pixels ? await sha256(r.pixels) : null);
      if (params.get("raw") === "1") {
        rawPixels.push(r.pixels ? base64(r.pixels) : null);
      }
      errors.push(r.error);
    }
    say(`${sscd.backend}: ${Math.min(i + CHUNK, names.length)}/${names.length}`);
  }
  const runMs = performance.now() - t1;

  // Steady state: the same 8 images, warm, five times; includes decode and resize.
  let warmMsPerImage = 0;
  if (bench) {
    const set = blobs.slice(0, 8);
    await sscd.embed(set, { exif });
    const t2 = performance.now();
    for (let k = 0; k < 5; k++) {
      await sscd.embed(set, { exif });
    }
    warmMsPerImage = (performance.now() - t2) / (5 * set.length);
  }
  sscd.close();

  const body = {
    backend: sscd.backend,
    adapter: sscd.adapter,
    userAgent: navigator.userAgent,
    crossOriginIsolated,
    hardwareConcurrency: navigator.hardwareConcurrency,
    names,
    pixelSha256: pixels,
    rawPixels,
    errors,
    embeddings: base64(emb),
    loadMs,
    runMs,
    warmMsPerImage,
  };
  await fetch(`/results/${name}.json`, { method: "POST", body: JSON.stringify(body) });
  say(`done: ${sscd.backend} ${warmMsPerImage.toFixed(1)} ms/image warm; posted ${name}.json`);
  document.title = `done ${name}`;
}

main().catch((err) => {
  say(`failed: ${String(err)}`);
  document.title = "failed";
  void fetch(`/results/${name}.json`, { method: "POST", body: JSON.stringify({ failed: String(err) }) });
});
