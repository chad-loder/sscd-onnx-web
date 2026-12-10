/**
 * Image orientation as Pillow's `Image.getexif()` reports it, applied the way `ImageOps.exif_transpose` does. Values
 * outside 2..8 leave the image as is.
 *
 * The Orientation tag comes from the file's EXIF data; when that has no such tag, from `tiff:Orientation` in its XMP
 * packet. JPEG keeps both in APP1 segments, WebP in its EXIF and XMP chunks, PNG in eXIf and text chunks (with
 * ImageMagick's "Raw profile type exif" as a fallback for EXIF), and AVIF in Exif and XMP items. For AVIF, Pillow
 * sets the tag from the `irot`/`imir` transforms instead, so the file's own tag only counts as present.
 */

import { avifInfo } from "./avif.js";

const TAG_ORIENTATION = 0x0112;
const EXIF_PREFIX = [0x45, 0x78, 0x69, 0x66, 0, 0];
const XMP_JPEG = "http://ns.adobe.com/xap/1.0/\0";
const XMP_KEY = "XML:com.adobe.xmp";
const RAW_EXIF_KEY = "Raw profile type exif";

interface Metadata {
  exif: Uint8Array | null;
  xmp: Uint8Array | null;
}

const latin1 = new TextDecoder("latin1");

function startsWith(b: Uint8Array, at: number, prefix: readonly number[] | string): boolean {
  const codes = typeof prefix === "string" ? [...prefix].map((c) => c.charCodeAt(0)) : prefix;
  return codes.every((c, i) => b[at + i] === c);
}

/** The Orientation tag of EXIF data (a TIFF header, optionally after "Exif\0\0"), or `null` when it has none. */
function exifTag(data: Uint8Array | null): number | null {
  if (!data) {
    return null;
  }
  const tiff = startsWith(data, 0, EXIF_PREFIX) ? data.subarray(6) : data;
  if (tiff.length < 8) {
    return null;
  }
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const le = dv.getUint16(0) === 0x4949;
  if (!le && dv.getUint16(0) !== 0x4d4d) {
    return null;
  }
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > dv.byteLength) {
    return null;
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
  return null;
}

/** `tiff:Orientation` of an XMP packet, matched with Pillow's own pattern, or `null`. */
function xmpTag(xmp: Uint8Array | null): number | null {
  const match = xmp && /tiff:Orientation(="|>)([0-9])/.exec(latin1.decode(xmp));
  return match ? Number(match[2]) : null;
}

function jpegMetadata(b: Uint8Array): Metadata {
  const meta: Metadata = { exif: null, xmp: null };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const marker = b[p + 1] as number;
    if (marker === 0xda || marker === 0xd9) {
      break;
    }
    const end = Math.min(b.length, p + 2 + dv.getUint16(p + 2));
    if (marker === 0xe1) {
      // Pillow appends later Exif segments to the first, so IFD0, and its Orientation tag, come from the first.
      if (meta.exif === null && startsWith(b, p + 4, EXIF_PREFIX)) {
        meta.exif = b.subarray(p + 4, end);
      } else if (startsWith(b, p + 4, XMP_JPEG)) {
        meta.xmp = b.subarray(p + 4 + XMP_JPEG.length, end);
      }
    }
    p = end;
  }
  return meta;
}

function webpMetadata(b: Uint8Array): Metadata {
  const meta: Metadata = { exif: null, xmp: null };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 12;
  while (p + 8 <= b.length) {
    const type = latin1.decode(b.subarray(p, p + 4));
    const len = dv.getUint32(p + 4, true);
    const data = b.subarray(p + 8, Math.min(b.length, p + 8 + len));
    if (type === "EXIF") {
      meta.exif ??= data;
    } else if (type === "XMP ") {
      meta.xmp ??= data;
    }
    p += 8 + len + (len & 1);
  }
  return meta;
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** ImageMagick's hex dump: a blank line, the profile name, the length, then hex digits over many lines. */
function rawProfile(text: string): Uint8Array | null {
  const hex = text.split("\n").slice(3).join("").replace(/\s+/g, "");
  if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) {
    return null;
  }
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}

/** A text chunk's key and value, inflated when compressed; `null` for keys that do not matter here. */
async function pngText(type: string, data: Uint8Array): Promise<[string, Uint8Array] | null> {
  const nul = data.indexOf(0);
  if (nul < 0) {
    return null;
  }
  const key = latin1.decode(data.subarray(0, nul));
  if (key !== "exif" && key !== RAW_EXIF_KEY && key !== XMP_KEY) {
    return null;
  }
  const rest = data.subarray(nul + 1);
  if (type === "tEXt") {
    return [key, rest];
  }
  if (type === "zTXt") {
    const value = rest[0] === 0 ? await inflate(rest.subarray(1)) : null;
    return value && [key, value];
  }
  // iTXt: compression flag and method, then NUL-terminated language and translated keyword, then the text.
  const lang = rest.indexOf(0, 2);
  const keyword = lang < 0 ? -1 : rest.indexOf(0, lang + 1);
  if (keyword < 0) {
    return null;
  }
  const text = rest.subarray(keyword + 1);
  if (rest[0] === 0) {
    return [key, text];
  }
  const value = rest[1] === 0 ? await inflate(text) : null;
  return value && [key, value];
}

/**
 * Pillow reads the chunks before the image data when it opens a PNG, and the rest only when `getexif()` finds no
 * EXIF among the first; later chunks replace earlier ones under the same key.
 */
async function pngMetadata(b: Uint8Array): Promise<Metadata> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const before: { exif: Uint8Array | null; xmp: Uint8Array | null } = { exif: null, xmp: null };
  const all: { exif: Uint8Array | null; xmp: Uint8Array | null; raw: Uint8Array | null } = { exif: null, xmp: null, raw: null };
  let seenData = false;
  let p = 8;
  while (p + 8 <= b.length) {
    const len = dv.getUint32(p);
    const type = latin1.decode(b.subarray(p + 4, p + 8));
    const data = b.subarray(p + 8, Math.min(b.length, p + 8 + len));
    if (type === "IEND") {
      break;
    }
    seenData ||= type === "IDAT";
    let exif: Uint8Array | null = null;
    let xmp: Uint8Array | null = null;
    if (type === "eXIf") {
      exif = data;
    } else if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const text = await pngText(type, data);
      if (text?.[0] === XMP_KEY) {
        xmp = text[1];
      } else if (text?.[0] === RAW_EXIF_KEY) {
        all.raw = text[1];
      } else if (text?.[0] === "exif" && type === "tEXt") {
        exif = text[1];
      }
    }
    if (exif) {
      all.exif = exif;
      before.exif = seenData ? before.exif : exif;
    }
    if (xmp) {
      all.xmp = xmp;
      before.xmp = seenData ? before.xmp : xmp;
    }
    p += 12 + len;
  }
  if (before.exif) {
    return before;
  }
  return { exif: all.exif ?? (all.raw && rawProfile(latin1.decode(all.raw))), xmp: all.xmp };
}

/** Orientation of an encoded JPEG, PNG, WebP or AVIF file as Pillow reports it; 1 for anything else or when absent. */
export async function readOrientation(b: Uint8Array, format: string): Promise<number> {
  try {
    if (format === "avif") {
      const info = avifInfo(b);
      if (info.transform !== 1) {
        return info.transform;
      }
      return exifTag(info.exif) !== null ? 1 : xmpTag(info.xmp) ?? 1;
    }
    const meta =
      format === "jpeg" ? jpegMetadata(b) : format === "webp" ? webpMetadata(b) : format === "png" ? await pngMetadata(b) : null;
    return meta ? exifTag(meta.exif) ?? xmpTag(meta.xmp) ?? 1 : 1;
  } catch {
    // Truncated or malformed metadata reads as no orientation.
    return 1;
  }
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
