/**
 * The SSCD preprocessing contract, matching the Python package's `sscd_onnx.preprocess`: decode, optionally apply the
 * EXIF orientation, drop alpha, squash to 320 × 320 with Pillow bilinear, scale to [0, 1], subtract the ImageNet mean
 * and divide by the ImageNet std. Output is float32 CHW.
 *
 * JPEG, PNG, WebP, AVIF and JPEG XL decode in WebAssembly (jSquash builds of libjpeg-turbo/MozJPEG, libpng, libwebp,
 * libavif with dav1d, and libjxl), because browser decoders disagree with Pillow: Safari's JPEG and AVIF decoders
 * round differently, and canvas readback premultiplies alpha, which loses the color under transparent pixels that
 * Pillow keeps. JPEG, PNG and WebP then match Pillow byte for byte; AVIF is within a few levels (libavif version and
 * YUV conversion), which matters only on near-flat images. Other formats (GIF, BMP, HEIC, CMYK JPEG) fall back to the
 * browser decoder with color management off.
 */

import { decodeWasm, sniff } from "./codecs.js";
import { headerSize } from "./dimensions.js";
import { orient, readOrientation } from "./orientation.js";
import { resizeBilinearRGB } from "./resample.js";

export const INPUT_SIZE = 320;
export const EMBED_SIZE = 512;
export const DEFAULT_MAX_PIXELS = 50_000_000;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

/** Anything the embedder accepts: encoded bytes, a decoded bitmap, or raw RGBA pixels. */
export type ImageInput = Blob | ArrayBuffer | ArrayBufferView | ImageBitmap | ImageData;

export interface DecodeOptions {
  /** Apply the EXIF orientation tag (default true). `false` reproduces SSCD's own loader. */
  exif?: boolean;
  /** Reject images with more pixels than this (default 50,000,000). */
  maxPixels?: number;
}

export class ImageDecodeError extends Error {
  override name = "ImageDecodeError";
}

/** Per channel, the float32 value numpy computes for `(v / 255 - mean) / std`, for every byte value. */
const LUT: Float32Array[] = [0, 1, 2].map((c) => {
  const lut = new Float32Array(256);
  const mean = Math.fround(MEAN[c] as number);
  const std = Math.fround(STD[c] as number);
  for (let v = 0; v < 256; v++) {
    lut[v] = Math.fround(Math.fround(Math.fround(v / 255) - mean) / std);
  }
  return lut;
});

function checkSize(width: number, height: number, maxPixels: number): void {
  if (width * height > maxPixels) {
    throw new ImageDecodeError(`${width}x${height} exceeds maxPixels=${maxPixels}`);
  }
  if (width === 0 || height === 0) {
    throw new ImageDecodeError("image has no pixels");
  }
}

function readPixels(bitmap: ImageBitmap): ImageData {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" });
  if (!ctx) {
    throw new ImageDecodeError("no 2d canvas context");
  }
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, bitmap.width, bitmap.height, { colorSpace: "srgb" });
}

/** Decode `src` into RGBA pixels under the contract. */
export async function decode(src: ImageInput, opts: DecodeOptions = {}): Promise<ImageData> {
  const maxPixels = opts.maxPixels ?? DEFAULT_MAX_PIXELS;
  if (src instanceof ImageData) {
    checkSize(src.width, src.height, maxPixels);
    return src;
  }
  let bitmap: ImageBitmap;
  if (src instanceof ImageBitmap) {
    bitmap = src;
  } else {
    const bytes =
      src instanceof Blob
        ? new Uint8Array(await src.arrayBuffer())
        : ArrayBuffer.isView(src)
          ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength)
          : new Uint8Array(src);
    const format = sniff(bytes);
    const header = headerSize(bytes, format);
    if (header) {
      checkSize(header.width, header.height, maxPixels);
    }
    const decoded = await decodeWasm(bytes, format);
    if (decoded) {
      checkSize(decoded.width, decoded.height, maxPixels);
      return opts.exif === false ? decoded : orient(decoded, await readOrientation(bytes, format));
    }
    try {
      bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), {
        imageOrientation: opts.exif === false ? "none" : "from-image",
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
    } catch (err) {
      throw new ImageDecodeError(`not a decodable image: ${String(err)}`);
    }
  }
  try {
    checkSize(bitmap.width, bitmap.height, maxPixels);
    return readPixels(bitmap);
  } finally {
    if (bitmap !== src) {
      bitmap.close();
    }
  }
}

/** The 320 × 320 packed RGB bytes the model sees before normalization. */
export function resize(pixels: ImageData): Uint8Array {
  return resizeBilinearRGB(pixels.data, pixels.width, pixels.height, 4, INPUT_SIZE, INPUT_SIZE);
}

/** Normalize packed 320 × 320 RGB bytes into `out` (float32 CHW) at element `offset`. */
export function normalize(rgb: Uint8Array, out: Float32Array = new Float32Array(3 * INPUT_SIZE ** 2), offset = 0): Float32Array {
  const plane = INPUT_SIZE * INPUT_SIZE;
  const [r, g, b] = LUT as [Float32Array, Float32Array, Float32Array];
  for (let i = 0, p = 0; i < plane; i++, p += 3) {
    out[offset + i] = r[rgb[p] as number] as number;
    out[offset + plane + i] = g[rgb[p + 1] as number] as number;
    out[offset + 2 * plane + i] = b[rgb[p + 2] as number] as number;
  }
  return out;
}

/** Decode, resize and normalize one image into float32 [3, 320, 320]. */
export async function preprocess(src: ImageInput, opts: DecodeOptions = {}): Promise<Float32Array> {
  return normalize(resize(await decode(src, opts)));
}
