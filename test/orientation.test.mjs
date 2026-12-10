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

test("readOrientation: JPEG APP1, both byte orders", () => {
  for (const le of [true, false]) {
    const t = tiff(6, le);
    const app1 = [0xff, 0xe1, 0, t.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0];
    const jpeg = new Uint8Array([0xff, 0xd8, ...app1, ...t, 0xff, 0xda]);
    assert.equal(readOrientation(jpeg, "jpeg"), 6);
  }
});

// orient<N>.avif: Pillow 13 saved with EXIF orientation N, which it writes as irot/imir and reads back as N.
test("readOrientation: AVIF irot/imir as Pillow reports them", () => {
  for (let o = 1; o <= 8; o++) {
    const b = new Uint8Array(readFileSync(new URL(`fixtures/orient${o}.avif`, import.meta.url)));
    assert.equal(readOrientation(b, "avif"), o, `orientation ${o}`);
  }
});

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  return out;
}

test("readOrientation: PNG eXIf before and after the image data", () => {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const ihdr = pngChunk("IHDR", new Uint8Array(13));
  const idat = pngChunk("IDAT", new Uint8Array(4));
  const exif = pngChunk("eXIf", tiff(3, true));
  const iend = pngChunk("IEND", new Uint8Array(0));
  const png = (...chunks) => new Uint8Array([...sig, ...chunks.flatMap((c) => [...c])]);
  assert.equal(readOrientation(png(ihdr, exif, idat, iend), "png"), 3);
  assert.equal(readOrientation(png(ihdr, idat, exif, iend), "png"), 3);
  assert.equal(readOrientation(png(ihdr, idat, iend, exif), "png"), 1);
});

test("readOrientation: no EXIF and truncated EXIF read as 1", () => {
  assert.equal(readOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda]), "jpeg"), 1);
  assert.equal(readOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 40, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49]), "jpeg"), 1);
});
