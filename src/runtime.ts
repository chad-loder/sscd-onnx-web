import type { RuntimeSource } from "./protocol.js";

/**
 * ONNX Runtime's JSEP build on jsDelivr, at the onnxruntime-web version in package.json. jsDelivr serves npm releases
 * unchanged, so the hashes are those of the files in the npm package; `pnpm build` fails if they drift apart.
 */
export const CDN_RUNTIME: RuntimeSource = {
  url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/",
  sha256: {
    mjs: "7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3",
    wasm: "5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f",
  },
};
