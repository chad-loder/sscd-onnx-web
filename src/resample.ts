/**
 * Pillow's `Image.resize(size, Image.Resampling.BILINEAR)` for 8-bit RGB, ported from Pillow 12.2
 * `src/libImaging/Resample.c` (`precompute_coeffs`, `normalize_coeffs_8bpc`, `ImagingResampleInner`).
 *
 * The output is bit-identical to Pillow: coefficients are computed in float64 exactly as the C code does, rounded to
 * 22-bit fixed point, and each pass accumulates in integers and clips to uint8. The horizontal pass runs first and only
 * over the source rows the vertical pass reads. When downscaling, the filter support widens with the scale factor,
 * which is the antialiasing that `cv2.resize` and canvas `drawImage` lack.
 */

const PRECISION_BITS = 32 - 8 - 2;
const HALF = 1 << (PRECISION_BITS - 1);
const ONE = 1 << PRECISION_BITS;
const SUPPORT = 1.0;

interface Coeffs {
  /** Kernel length per output sample. */
  ksize: number;
  /** Per output sample: first source index and the number of taps. */
  bounds: Int32Array;
  /** Fixed-point weights, `ksize` per output sample. */
  kk: Int32Array;
}

function bilinear(x: number): number {
  const a = x < 0 ? -x : x;
  return a < 1 ? 1 - a : 0;
}

function precomputeCoeffs(inSize: number, outSize: number): Coeffs {
  const scale = inSize / outSize;
  const filterscale = scale < 1 ? 1 : scale;
  const support = SUPPORT * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Int32Array(outSize * ksize);
  const w = new Float64Array(ksize);
  const ss = 1 / filterscale;
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    // C `(int)` truncates toward zero.
    const xmin = Math.max(0, Math.trunc(center - support + 0.5));
    const xmax = Math.min(inSize, Math.trunc(center + support + 0.5)) - xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      const v = bilinear((x + xmin - center + 0.5) * ss);
      w[x] = v;
      ww += v;
    }
    for (let x = 0; x < xmax; x++) {
      const v = ww !== 0 ? (w[x] as number) / ww : (w[x] as number);
      kk[xx * ksize + x] = v < 0 ? Math.trunc(-0.5 + v * ONE) : Math.trunc(0.5 + v * ONE);
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}

function clip8(ss: number): number {
  const v = ss >> PRECISION_BITS;
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Resize interleaved 8-bit pixels with `channels` bytes per pixel (3 or 4) to `outW` × `outH`, returning packed RGB.
 * A fourth channel, if present, is ignored.
 */
export function resizeBilinearRGB(
  src: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  channels: 3 | 4,
  outW: number,
  outH: number,
): Uint8Array {
  if (src.length < srcW * srcH * channels) {
    throw new RangeError(`pixel buffer holds ${src.length} bytes, expected ${srcW * srcH * channels}`);
  }
  const out = new Uint8Array(outW * outH * 3);
  const needH = outW !== srcW;
  const needV = outH !== srcH;
  if (!needH && !needV) {
    for (let i = 0, o = 0; o < out.length; i += channels, o += 3) {
      out[o] = src[i] as number;
      out[o + 1] = src[i + 1] as number;
      out[o + 2] = src[i + 2] as number;
    }
    return out;
  }
  const v = precomputeCoeffs(srcH, outH);
  const yFirst = v.bounds[0] as number;
  const yLast = (v.bounds[outH * 2 - 2] as number) + (v.bounds[outH * 2 - 1] as number);

  // Horizontal pass over rows [yFirst, yLast) into packed RGB, or a plain RGB copy of those rows.
  const tmpH = needH ? yLast - yFirst : srcH;
  const rowOffset = needH ? yFirst : 0;
  const tmp = new Uint8Array(outW * tmpH * 3);
  if (needH) {
    const h = precomputeCoeffs(srcW, outW);
    for (let yy = 0; yy < tmpH; yy++) {
      const row = (yy + rowOffset) * srcW * channels;
      for (let xx = 0; xx < outW; xx++) {
        const xmin = h.bounds[xx * 2] as number;
        const xmax = h.bounds[xx * 2 + 1] as number;
        const k = xx * h.ksize;
        let s0 = HALF;
        let s1 = HALF;
        let s2 = HALF;
        for (let x = 0; x < xmax; x++) {
          const w = h.kk[k + x] as number;
          const p = row + (x + xmin) * channels;
          s0 += (src[p] as number) * w;
          s1 += (src[p + 1] as number) * w;
          s2 += (src[p + 2] as number) * w;
        }
        const o = (yy * outW + xx) * 3;
        tmp[o] = clip8(s0);
        tmp[o + 1] = clip8(s1);
        tmp[o + 2] = clip8(s2);
      }
    }
  } else {
    for (let i = 0, o = 0; o < tmp.length; i += channels, o += 3) {
      tmp[o] = src[i] as number;
      tmp[o + 1] = src[i + 1] as number;
      tmp[o + 2] = src[i + 2] as number;
    }
  }
  if (!needV) {
    return tmp;
  }

  // Vertical pass; bounds are relative to the first row the horizontal pass produced.
  const shift = needH ? yFirst : 0;
  const stride = outW * 3;
  for (let yy = 0; yy < outH; yy++) {
    const ymin = (v.bounds[yy * 2] as number) - shift;
    const ymax = v.bounds[yy * 2 + 1] as number;
    const k = yy * v.ksize;
    for (let xx = 0; xx < outW; xx++) {
      let s0 = HALF;
      let s1 = HALF;
      let s2 = HALF;
      for (let y = 0; y < ymax; y++) {
        const w = v.kk[k + y] as number;
        const p = (y + ymin) * stride + xx * 3;
        s0 += (tmp[p] as number) * w;
        s1 += (tmp[p + 1] as number) * w;
        s2 += (tmp[p + 2] as number) * w;
      }
      const o = (yy * outW + xx) * 3;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
    }
  }
  return out;
}
