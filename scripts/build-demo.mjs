// Build the demo as one HTML file in site/, and the parity harness with its runtime files in www/.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ortDist = dirname(createRequire(import.meta.url).resolve("onnxruntime-web"));
const jsquash = join(root, "node_modules/@jsquash");
const target = ["chrome120", "safari18", "firefox130"];
const CODECS = {
  "mozjpeg_dec.wasm": "jpeg/codec/dec/mozjpeg_dec.wasm",
  "squoosh_png_bg.wasm": "png/codec/pkg/squoosh_png_bg.wasm",
  "webp_dec.wasm": "webp/codec/dec/webp_dec.wasm",
  "avif_dec.wasm": "avif/codec/dec/avif_dec.wasm",
  "jxl_dec.wasm": "jxl/codec/dec/jxl_dec.wasm",
};

// --- Demo: site/index.html -------------------------------------------------------------------------------------------

// CDN_RUNTIME pins the hashes of the npm files; a version bump without new hashes would fail in every browser.
const pinned = readFileSync(join(root, "src/runtime.ts"), "utf8");
const version = JSON.parse(readFileSync(join(ortDist, "../package.json"), "utf8")).version;
for (const ext of ["mjs", "wasm"]) {
  const sha = createHash("sha256").update(readFileSync(join(ortDist, `ort-wasm-simd-threaded.jsep.${ext}`))).digest("hex");
  if (!pinned.includes(`onnxruntime-web@${version}/`) || !pinned.includes(`${ext}: "${sha}"`)) {
    throw new Error(`src/runtime.ts does not pin onnxruntime-web ${version}: set ${ext} to ${sha}`);
  }
}

// The worker becomes a string the page starts from a blob: URL. With the extern-wasm condition, onnxruntime-web
// leaves its WebAssembly loader out; the worker fetches it and the binary from the CDN and checks both.
const worker = await esbuild.build({
  entryPoints: [join(root, "src/worker.ts")],
  bundle: true,
  format: "esm",
  target,
  conditions: ["onnxruntime-web-use-extern-wasm"],
  // The decoders' loaders resolve their .wasm against import.meta.url as they load, which throws for a blob: URL. The
  // URL is never fetched, because every binary is passed in; this is the base jSquash itself falls back to.
  define: { "import.meta.url": '"https://localhost/"' },
  minify: true,
  write: false,
  logLevel: "warning",
});

const inline = {
  name: "inline",
  setup(build) {
    build.onResolve({ filter: /^inline:/ }, (args) => {
      const name = args.path.slice("inline:".length);
      if (name === "worker") {
        return { path: name, namespace: "inline-worker" };
      }
      return { path: join(jsquash, CODECS[name]) };
    });
    build.onLoad({ filter: /.*/, namespace: "inline-worker" }, () => ({
      contents: `export default ${JSON.stringify(worker.outputFiles[0].text)};`,
      loader: "js",
    }));
  },
};

const demo = await esbuild.build({
  entryPoints: [join(root, "demo/main.tsx")],
  bundle: true,
  format: "esm",
  target,
  minify: true,
  write: false,
  jsx: "automatic",
  loader: { ".wasm": "binary" },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [inline],
  logLevel: "warning",
});

// An inline script ends at the first "</script", wherever it appears; escaping the slash keeps the JavaScript the same.
const script = demo.outputFiles[0].text.replaceAll("</script", "<\\/script");
const page = readFileSync(join(root, "demo/index.html"), "utf8").replace(
  "</body>",
  () => `  <script type="module">${script}</script>\n</body>`,
);
mkdirSync(join(root, "site"), { recursive: true });
writeFileSync(join(root, "site/index.html"), page);
console.log(`site/index.html: ${(Buffer.byteLength(page) / 1e6).toFixed(1)} MB`);

// --- Parity harness: www/ --------------------------------------------------------------------------------------------

const out = join(root, "www");
await esbuild.build({
  entryPoints: { parity: join(root, "test/parity.ts"), worker: join(root, "src/worker.ts") },
  outdir: out,
  bundle: true,
  // Each codec loads as its own chunk on first use.
  splitting: true,
  format: "esm",
  target,
  minify: true,
  sourcemap: true,
  // The wasm loader is fetched from wasmPaths at run time, not bundled.
  conditions: ["onnxruntime-web-use-extern-wasm"],
  logLevel: "warning",
});
mkdirSync(join(out, "ort"), { recursive: true });
for (const f of [
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
]) {
  copyFileSync(join(ortDist, f), join(out, "ort", f));
}
mkdirSync(join(out, "codecs"), { recursive: true });
for (const [name, path] of Object.entries(CODECS)) {
  copyFileSync(join(jsquash, path), join(out, "codecs", name));
}
copyFileSync(join(root, "test/parity.html"), join(out, "parity.html"));
