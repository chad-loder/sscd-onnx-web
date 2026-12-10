/**
 * Image size from the file header, read before decoding so `maxPixels` rejects a decompression bomb without
 * allocating its pixels, as Pillow's lazy `Image.open` lets the Python package do.
 */

import { avifInfo } from "./avif.js";
import type { Format } from "./codecs.js";

export interface Size {
  width: number;
  height: number;
}

function jpegSize(b: Uint8Array, dv: DataView): Size | null {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) {
      return null;
    }
    const marker = b[p + 1] as number;
    if (marker === 0xff) {
      p += 1;
      continue;
    }
    // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return p + 9 <= b.length ? { height: dv.getUint16(p + 5), width: dv.getUint16(p + 7) } : null;
    }
    if (marker === 0xda || marker === 0xd9) {
      return null;
    }
    p += 2 + dv.getUint16(p + 2);
  }
  return null;
}

function webpSize(b: Uint8Array, dv: DataView): Size | null {
  if (b.length < 30) {
    return null;
  }
  const chunk = String.fromCharCode(...b.subarray(12, 16));
  if (chunk === "VP8X") {
    const w = 1 + (dv.getUint16(24, true) | ((b[26] as number) << 16));
    const h = 1 + (dv.getUint16(27, true) | ((b[29] as number) << 16));
    return { width: w, height: h };
  }
  if (chunk === "VP8 ") {
    return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits = dv.getUint32(21, true);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
  }
  return null;
}

/** The JPEG XL codestream: bare, or in the container's `jxlc` box or first `jxlp` box. */
function jxlCodestream(b: Uint8Array, dv: DataView): number | null {
  if (b[0] === 0xff && b[1] === 0x0a) {
    return 0;
  }
  let p = 0;
  while (p + 8 <= b.length) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    let header = 8;
    if (size === 1) {
      if (p + 16 > b.length) {
        return null;
      }
      size = Number(dv.getBigUint64(p + 8));
      header = 16;
    } else if (size === 0) {
      size = b.length - p;
    }
    if (type === "jxlc") {
      return p + header;
    }
    if (type === "jxlp") {
      return p + header + 4;
    }
    if (size < header) {
      return null;
    }
    p += size;
  }
  return null;
}

const JXL_RATIOS: [number, number][] = [[1, 1], [12, 10], [4, 3], [3, 2], [16, 9], [5, 4], [2, 1]];

function jxlSize(b: Uint8Array, dv: DataView): Size | null {
  const start = jxlCodestream(b, dv);
  if (start === null || b[start] !== 0xff || b[start + 1] !== 0x0a) {
    return null;
  }
  // SizeHeader, least significant bit first, right after the 0xFF0A signature.
  let bit = (start + 2) * 8;
  const u = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) {
      const byte = b[bit >> 3];
      if (byte === undefined) {
        throw new RangeError("truncated");
      }
      v += ((byte >> (bit & 7)) & 1) * 2 ** i;
    }
    return v;
  };
  const u32 = (): number => 1 + u([9, 13, 18, 30][u(2)] as number);
  try {
    const small = u(1) === 1;
    const height = small ? (u(5) + 1) * 8 : u32();
    const ratio = u(3);
    let width: number;
    if (ratio === 0) {
      width = small ? (u(5) + 1) * 8 : u32();
    } else {
      const [num, den] = JXL_RATIOS[ratio - 1] as [number, number];
      width = Math.floor((height * num) / den);
    }
    return { width, height };
  } catch {
    return null;
  }
}

/** Width and height from the header, or `null` when the format is not parsed here or the header is malformed. */
export function headerSize(b: Uint8Array, format: Format): Size | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    switch (format) {
      case "jpeg":
        return jpegSize(b, dv);
      case "png":
        return b.length >= 24 ? { width: dv.getUint32(16), height: dv.getUint32(20) } : null;
      case "webp":
        return webpSize(b, dv);
      case "avif": {
        const { width, height } = avifInfo(b);
        return width !== null && height !== null ? { width, height } : null;
      }
      case "jxl":
        return jxlSize(b, dv);
      default:
        return null;
    }
  } catch {
    return null;
  }
}
