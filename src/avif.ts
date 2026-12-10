/**
 * The primary item's size (`ispe`) and transforms (`irot`, `imir`) from an AVIF file's `meta` box. libavif leaves the
 * transforms to the caller; Pillow turns them into an EXIF orientation, ignoring any Orientation tag in the file's
 * own EXIF, and `exif_transpose` applies that. This reads the same orientation.
 */

export interface AvifInfo {
  width: number | null;
  height: number | null;
  orientation: number;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

function* boxes(b: Uint8Array, dv: DataView, start: number, end: number): Generator<Box> {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(...b.subarray(p + 4, p + 8));
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) {
        return;
      }
      size = Number(dv.getBigUint64(p + 8));
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header || p + size > end) {
      return;
    }
    yield { type, start: p + header, end: p + size };
    p += size;
  }
}

function child(b: Uint8Array, dv: DataView, parent: Box, type: string, skip = 0): Box | undefined {
  for (const box of boxes(b, dv, parent.start + skip, parent.end)) {
    if (box.type === type) {
      return box;
    }
  }
  return undefined;
}

/** EXIF orientation for HEIF's anticlockwise `irot` quarter turns followed by an `imir` mirror (axis 0: top-bottom). */
function toOrientation(angle: number, axis: number | null): number {
  if (axis === null) {
    return [1, 8, 3, 6][angle] as number;
  }
  return (axis === 0 ? [4, 5, 2, 7] : [2, 7, 4, 5])[angle] as number;
}

/** Size and orientation of the primary image; `null` sizes and orientation 1 when the boxes are missing. */
export function avifInfo(b: Uint8Array): AvifInfo {
  const info: AvifInfo = { width: null, height: null, orientation: 1 };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const meta = child(b, dv, { type: "", start: 0, end: b.length }, "meta");
  if (!meta) {
    return info;
  }
  // meta, pitm and ipma are full boxes: one version byte and three flag bytes before the payload.
  const pitm = child(b, dv, meta, "pitm", 4);
  const iprp = child(b, dv, meta, "iprp", 4);
  const ipco = iprp && child(b, dv, iprp, "ipco");
  const ipma = iprp && child(b, dv, iprp, "ipma");
  if (!pitm || !ipco || !ipma) {
    return info;
  }
  const primary = b[pitm.start] === 0 ? dv.getUint16(pitm.start + 4) : dv.getUint32(pitm.start + 4);
  const props = [...boxes(b, dv, ipco.start, ipco.end)];

  const version = b[ipma.start] as number;
  const wide = ((b[ipma.start + 3] as number) & 1) === 1;
  let p = ipma.start + 4;
  const entries = dv.getUint32(p);
  p += 4;
  let indices: number[] = [];
  for (let e = 0; e < entries && p < ipma.end; e++) {
    const item = version < 1 ? dv.getUint16(p) : dv.getUint32(p);
    p += version < 1 ? 2 : 4;
    const n = b[p++] as number;
    const found: number[] = [];
    for (let i = 0; i < n; i++) {
      found.push(wide ? dv.getUint16(p) & 0x7fff : (b[p] as number) & 0x7f);
      p += wide ? 2 : 1;
    }
    if (item === primary) {
      indices = found;
      break;
    }
  }

  let angle = 0;
  let axis: number | null = null;
  for (const index of indices) {
    const prop = props[index - 1];
    if (prop?.type === "ispe" && prop.end - prop.start >= 12) {
      info.width = dv.getUint32(prop.start + 4);
      info.height = dv.getUint32(prop.start + 8);
    } else if (prop?.type === "irot" && prop.end > prop.start) {
      angle = (b[prop.start] as number) & 3;
    } else if (prop?.type === "imir" && prop.end > prop.start) {
      axis = (b[prop.start] as number) & 1;
    }
  }
  info.orientation = toOrientation(angle, axis);
  return info;
}
