/**
 * What an AVIF file's `meta` box says about the primary image: its size (`ispe`), its transforms (`irot`, `imir`),
 * and its Exif and XMP items. libavif leaves the transforms to the caller; Pillow turns them into an EXIF
 * orientation, and `exif_transpose` applies that.
 */

export interface AvifInfo {
  width: number | null;
  height: number | null;
  /** EXIF orientation equivalent of the `irot`/`imir` transforms; 1 when there are none. */
  transform: number;
  /** The Exif item from its TIFF header on, or `null`. */
  exif: Uint8Array | null;
  /** The XMP packet (a `mime` item of type application/rdf+xml), or `null`. */
  xmp: Uint8Array | null;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

interface Item {
  type: string;
  contentType: string;
  /** 0: offsets into the file, 1: into the `idat` box. */
  method: number;
  extents: { offset: number; length: number }[];
}

function fourcc(b: Uint8Array, p: number): string {
  return String.fromCharCode(...b.subarray(p, p + 4));
}

function* boxes(b: Uint8Array, dv: DataView, start: number, end: number): Generator<Box> {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = fourcc(b, p + 4);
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

/** A NUL-terminated string at `p`, and the offset after its NUL. */
function cstring(b: Uint8Array, p: number, end: number): [string, number] {
  let q = p;
  while (q < end && b[q] !== 0) {
    q++;
  }
  return [String.fromCharCode(...b.subarray(p, q)), q + 1];
}

/** EXIF orientation for HEIF's anticlockwise `irot` quarter turns followed by an `imir` mirror (axis 0: top-bottom). */
function toOrientation(angle: number, axis: number | null): number {
  if (axis === null) {
    return [1, 8, 3, 6][angle] as number;
  }
  return (axis === 0 ? [4, 5, 2, 7] : [2, 7, 4, 5])[angle] as number;
}

function readItems(b: Uint8Array, dv: DataView, meta: Box): Map<number, Item> {
  const items = new Map<number, Item>();
  const item = (id: number): Item => {
    let it = items.get(id);
    if (!it) {
      it = { type: "", contentType: "", method: 0, extents: [] };
      items.set(id, it);
    }
    return it;
  };
  const uint = (o: number, size: number): number =>
    size === 8 ? dv.getUint32(o) * 2 ** 32 + dv.getUint32(o + 4) : size === 4 ? dv.getUint32(o) : size === 2 ? dv.getUint16(o) : 0;
  for (const box of boxes(b, dv, meta.start + 4, meta.end)) {
    const version = b[box.start] as number;
    let o = box.start + 4;
    if (box.type === "iinf") {
      o += version ? 4 : 2;
      for (const infe of boxes(b, dv, o, box.end)) {
        const v = b[infe.start] as number;
        if (infe.type !== "infe" || v < 2) {
          continue;
        }
        let p = infe.start + 4;
        const it = item(v === 2 ? dv.getUint16(p) : dv.getUint32(p));
        p += (v === 2 ? 2 : 4) + 2;
        it.type = fourcc(b, p);
        if (it.type === "mime") {
          const [, afterName] = cstring(b, p + 4, infe.end);
          it.contentType = cstring(b, afterName, infe.end)[0];
        }
      }
    } else if (box.type === "iloc") {
      const offsetSize = (b[o] as number) >> 4;
      const lengthSize = (b[o] as number) & 15;
      const baseSize = (b[o + 1] as number) >> 4;
      const indexSize = version ? (b[o + 1] as number) & 15 : 0;
      o += 2;
      const count = version < 2 ? dv.getUint16(o) : dv.getUint32(o);
      o += version < 2 ? 2 : 4;
      for (let i = 0; i < count; i++) {
        const it = item(version < 2 ? dv.getUint16(o) : dv.getUint32(o));
        o += version < 2 ? 2 : 4;
        if (version) {
          it.method = dv.getUint16(o) & 15;
          o += 2;
        }
        o += 2;
        const base = uint(o, baseSize);
        o += baseSize;
        const extents = dv.getUint16(o);
        o += 2;
        for (let e = 0; e < extents; e++) {
          o += indexSize;
          const offset = uint(o, offsetSize);
          o += offsetSize;
          const length = uint(o, lengthSize);
          o += lengthSize;
          it.extents.push({ offset: base + offset, length });
        }
      }
    }
  }
  return items;
}

/** An item's bytes, or `null` when it is stored some way this does not read or runs past the file. */
function payload(b: Uint8Array, it: Item, idat: Box | undefined): Uint8Array | null {
  const origin = it.method === 0 ? 0 : it.method === 1 && idat ? idat.start : null;
  if (origin === null || it.extents.length === 0) {
    return null;
  }
  const parts: Uint8Array[] = [];
  for (const { offset, length } of it.extents) {
    const start = origin + offset;
    const end = length === 0 ? (it.method === 1 && idat ? idat.end : b.length) : start + length;
    if (end > b.length) {
      return null;
    }
    parts.push(b.subarray(start, end));
  }
  if (parts.length === 1) {
    return parts[0] as Uint8Array;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Size, transforms and metadata of the primary image; `null`s and transform 1 when the boxes are missing. */
export function avifInfo(b: Uint8Array): AvifInfo {
  const info: AvifInfo = { width: null, height: null, transform: 1, exif: null, xmp: null };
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

  const items = readItems(b, dv, meta);
  const idat = child(b, dv, meta, "idat", 4);
  for (const it of items.values()) {
    if (it.type === "Exif" && !info.exif) {
      // The item starts with the offset from its end to the TIFF header.
      const data = payload(b, it, idat);
      if (data && data.length >= 4) {
        const skip = 4 + new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
        info.exif = skip <= data.length ? data.subarray(skip) : null;
      }
    } else if (it.type === "mime" && it.contentType === "application/rdf+xml" && !info.xmp) {
      info.xmp = payload(b, it, idat);
    }
  }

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
    const id = version < 1 ? dv.getUint16(p) : dv.getUint32(p);
    p += version < 1 ? 2 : 4;
    const n = b[p++] as number;
    const found: number[] = [];
    for (let i = 0; i < n; i++) {
      found.push(wide ? dv.getUint16(p) & 0x7fff : (b[p] as number) & 0x7f);
      p += wide ? 2 : 1;
    }
    if (id === primary) {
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
  info.transform = toOrientation(angle, axis);
  return info;
}
