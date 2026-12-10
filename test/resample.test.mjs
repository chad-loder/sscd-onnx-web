// Compares resizeBilinearRGB with Pillow byte for byte. Fixtures come from make_resample_fixtures.py; set
// SSCD_RESAMPLE_FIXTURES to their directory, or the test is skipped.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resizeBilinearRGB } from "../dist/resample.js";

const dir = process.env.SSCD_RESAMPLE_FIXTURES;
const cases = dir ? JSON.parse(readFileSync(join(dir, "cases.json"), "utf8")) : [];

test("fixtures present", { skip: !dir && "SSCD_RESAMPLE_FIXTURES unset" }, () => {
  assert.ok(cases.length > 0);
});

for (const { name, width, height } of cases) {
  test(`Pillow bilinear ${name} -> 320x320`, () => {
    const rgb = new Uint8Array(readFileSync(join(dir, `${name}.in`)));
    const want = new Uint8Array(readFileSync(join(dir, `${name}.out`)));
    assert.deepEqual(resizeBilinearRGB(rgb, width, height, 3, 320, 320), want);

    const rgba = new Uint8Array(width * height * 4).fill(77);
    for (let i = 0; i < width * height; i++) {
      rgba.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
    }
    assert.deepEqual(resizeBilinearRGB(rgba, width, height, 4, 320, 320), want);
  });
}
