/**
 * EXIF orientation: read tag 0x0112 from JPEG (APP1), PNG (eXIf) and WebP (EXIF chunk) files, or AVIF's transform
 * boxes, and apply it the way Pillow's `ImageOps.exif_transpose` does. Values outside 2..8 leave the image as is.
 */

import { avifInfo } from "./avif.js";

const TAG_ORIENTATION = 0x0112;

/** Orientation from a TIFF-structured EXIF block (starting at the byte-order mark), or 1. */
function fromTiff(b: Uint8Array, start: number, end: number): number {
  if (end - start < 8) {
    return 1;
  }
  const dv = new DataView(b.buffer, b.byteOffset + start, end - start);
  const le = dv.getUint16(0) === 0x4949;
  if (!le && dv.getUint16(0) !== 0x4d4d) {
    return 1;
  }
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > dv.byteLength) {
    return 1;
  }
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > dv.byteLength) {
      break;
    }
    if (dv.getUint16(e, le) === TAG_ORIENTATION) {
      return dv.getUint16(e + 8, le);
    }
  }
  return 1;
}

function jpegOrientation(b: Uint8Array): number {
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1] as number;
    if (marker === 0xda || marker === 0xd9) {
      break;
    }
    const len = ((b[p + 2] as number) << 8) | (b[p + 3] as number);
    // APP1 "Exif\0\0"
    if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
      return fromTiff(b, p + 10, Math.min(b.length, p + 2 + len));
    }
    p += 2 + len;
  }
  return 1;
}

function pngOrientation(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 8;
  while (p + 8 <= b.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    if (type === "eXIf") {
      return fromTiff(b, p + 8, Math.min(b.length, p + 8 + len));
    }
    // Pillow's getexif() loads the image, so it also finds an eXIf chunk written after the image data.
    if (type === "IEND") {
      break;
    }
    p += 12 + len;
  }
  return 1;
}

function webpOrientation(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 12;
  while (p + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(p, p + 4));
    const len = dv.getUint32(p + 4, true);
    if (type === "EXIF") {
      let s = p + 8;
      // Some writers keep the JPEG "Exif\0\0" prefix.
      if (b[s] === 0x45 && b[s + 1] === 0x78 && b[s + 2] === 0x69 && b[s + 3] === 0x66) {
        s += 6;
      }
      return fromTiff(b, s, Math.min(b.length, p + 8 + len));
    }
    p += 8 + len + (len & 1);
  }
  return 1;
}

/**
 * Orientation of an encoded file as Pillow reports it: the EXIF tag for JPEG, PNG and WebP, the `irot`/`imir`
 * transforms for AVIF; 1 for anything else or when absent.
 */
export function readOrientation(b: Uint8Array, format: string): number {
  try {
    if (format === "avif") {
      return avifInfo(b).orientation;
    }
    if (format === "jpeg") {
      return jpegOrientation(b);
    }
    if (format === "png") {
      return pngOrientation(b);
    }
    if (format === "webp") {
      return webpOrientation(b);
    }
  } catch {
    // Truncated or malformed metadata reads as no orientation.
  }
  return 1;
}

/** Apply EXIF orientation `o` to RGBA pixels, as `ImageOps.exif_transpose` does. */
export function orient(img: ImageData, o: number): ImageData {
  if (o < 2 || o > 8) {
    return img;
  }
  const { width: w, height: h } = img;
  const swap = o >= 5;
  const ow = swap ? h : w;
  const oh = swap ? w : h;
  const src = new Uint32Array(img.data.buffer, img.data.byteOffset, w * h);
  const out = new Uint32Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let sx: number;
      let sy: number;
      switch (o) {
        case 2: sx = w - 1 - x; sy = y; break;
        case 3: sx = w - 1 - x; sy = h - 1 - y; break;
        case 4: sx = x; sy = h - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = h - 1 - x; break;
        case 7: sx = w - 1 - y; sy = h - 1 - x; break;
        default: sx = w - 1 - y; sy = x; break;
      }
      out[y * ow + x] = src[sy * w + sx] as number;
    }
  }
  return new ImageData(new Uint8ClampedArray(out.buffer), ow, oh);
}
