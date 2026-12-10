// Compares orient() with Pillow's ImageOps.exif_transpose for EXIF orientations 1..8, and readOrientation() on
// encoded headers. Fixtures come from make_resample_fixtures.py via SSCD_RESAMPLE_FIXTURES.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { orient, readOrientation } from "../dist/orientation.js";

globalThis.ImageData ??= class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};

const dir = process.env.SSCD_RESAMPLE_FIXTURES;
const cases = dir ? JSON.parse(readFileSync(join(dir, "orient.json"), "utf8")) : [];

for (const { orientation, width, height } of cases) {
  test(`exif_transpose orientation ${orientation}`, () => {
    const src = new Uint8ClampedArray(readFileSync(join(dir, "orient.in")));
    const out = orient(new ImageData(src, 5, 3), orientation);
    assert.equal(out.width, width);
    assert.equal(out.height, height);
    assert.deepEqual(new Uint8Array(out.data.buffer), new Uint8Array(readFileSync(join(dir, `orient${orientation}.out`))));
  });
}

function tiff(o, le) {
  const b = new DataView(new ArrayBuffer(26));
  b.setUint16(0, le ? 0x4949 : 0x4d4d);
  b.setUint16(2, 42, le);
  b.setUint32(4, 8, le);
  b.setUint16(8, 1, le);
  b.setUint16(10, 0x0112, le);
  b.setUint16(12, 3, le);
  b.setUint32(14, 1, le);
  b.setUint16(18, o, le);
  return new Uint8Array(b.buffer);
}

test("readOrientation: JPEG APP1, both byte orders", async () => {
  for (const le of [true, false]) {
    const t = tiff(6, le);
    const app1 = [0xff, 0xe1, 0, t.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0];
    const jpeg = new Uint8Array([0xff, 0xd8, ...app1, ...t, 0xff, 0xda]);
    assert.equal(await readOrientation(jpeg, "jpeg"), 6);
  }
});

// orient<N>.avif: Pillow 13 saved with EXIF orientation N, which it writes as irot/imir and reads back as N.
test("readOrientation: AVIF irot/imir as Pillow reports them", async () => {
  for (let o = 1; o <= 8; o++) {
    const b = new Uint8Array(readFileSync(new URL(`fixtures/orient${o}.avif`, import.meta.url)));
    assert.equal(await readOrientation(b, "avif"), o, `orientation ${o}`);
  }
});

// fixtures/orientation: make_orientation_corpus.py's files, with the orientation Pillow 13 reports for each.
const corpus = new URL("fixtures/orientation/", import.meta.url);
const expected = JSON.parse(readFileSync(new URL("expected.json", corpus), "utf8"));
for (const [name, want] of Object.entries(expected)) {
  test(`readOrientation matches Pillow: ${name}`, async () => {
    const b = new Uint8Array(readFileSync(new URL(name, corpus)));
    assert.equal(await readOrientation(b, name.split("-")[0]), want);
  });
}

test("readOrientation: no EXIF and truncated EXIF read as 1", async () => {
  assert.equal(await readOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda]), "jpeg"), 1);
  assert.equal(await readOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 40, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49]), "jpeg"), 1);
});
