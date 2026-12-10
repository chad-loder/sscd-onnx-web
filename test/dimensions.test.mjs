// headerSize() on files written by Pillow 13 (JPEG, PNG, WebP, AVIF) and cjxl (bare and boxed JPEG XL); each file
// name carries its size. 4096x2304 exercises the 16:9 ratio code, 1000x3 the long form.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { sniff } from "../dist/codecs.js";
import { headerSize } from "../dist/dimensions.js";

const dir = new URL("fixtures/", import.meta.url);

for (const name of readdirSync(dir).filter((f) => f.startsWith("size"))) {
  test(`headerSize ${name}`, () => {
    const b = new Uint8Array(readFileSync(new URL(name, dir)));
    const [, w, h] = name.match(/^size(\d+)x(\d+)\./).map(Number);
    assert.deepEqual(headerSize(b, sniff(b)), { width: w, height: h });
  });
}

test("headerSize: truncated headers read as unknown", () => {
  // Each cut ends inside the bytes that hold the size.
  for (const [name, keep] of [["size37x23.jpg", 12], ["size37x23.webp", 12], ["size37x23.jxl", 3]]) {
    const b = new Uint8Array(readFileSync(new URL(name, dir))).subarray(0, keep);
    assert.equal(headerSize(b, sniff(b)), null, name);
  }
});

test("headerSize: a PNG header declaring 40000x40000 is read without decoding", () => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, 40000);
  dv.setUint32(20, 40000);
  assert.deepEqual(headerSize(b, "png"), { width: 40000, height: 40000 });
});
