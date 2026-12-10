"""Write small files that carry orientation in each place Pillow looks, and the orientation Pillow reports for each.

Run with the sscd-onnx environment's Python: `python test/make_orientation_corpus.py test/fixtures/orientation`.
Each expected value is `Image.open(f).getexif().get(274, 1)`, what `ImageOps.exif_transpose` acts on.
"""

import io
import json
import struct
import sys
import zlib
from pathlib import Path

from PIL import Image

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def tiff(orientation: int | None) -> bytes:
    """Big-endian TIFF with IFD0 holding Orientation, or an unrelated Software tag when `orientation` is None."""
    tag, kind, value = (0x0112, 3, struct.pack(">HH", orientation, 0)) if orientation else (0x0131, 2, b"x\0\0\0")
    return b"MM\0*" + struct.pack(">IH", 8, 1) + struct.pack(">HHI", tag, kind, 2 if not orientation else 1) + value + b"\0\0\0\0"


def xmp(orientation: int, attribute: bool = True) -> bytes:
    inner = f'tiff:Orientation="{orientation}"' if attribute else f"><tiff:Orientation>{orientation}</tiff:Orientation"
    return (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        f'<rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" {inner}/></rdf:RDF></x:xmpmeta>'
    ).encode()


def base(fmt: str, **kw: bytes) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (6, 4), (200, 30, 30)).save(buf, fmt, **kw)
    return buf.getvalue()


def jpeg(*segments: tuple[bytes, bytes]) -> bytes:
    body = base("JPEG")
    app = b"".join(b"\xff" + m + struct.pack(">H", len(d) + 2) + d for m, d in segments)
    return body[:2] + app + body[2:]


def png_chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png(before: list[bytes], after: list[bytes]) -> bytes:
    body = base("PNG")
    ihdr_end = 8 + 25
    iend = body.rindex(b"IEND") - 4
    return body[:ihdr_end] + b"".join(before) + body[ihdr_end:iend] + b"".join(after) + body[iend:]


def raw_profile(data: bytes) -> bytes:
    hexed = data.hex()
    return f"\nexif\n{len(data):8d}\n" .encode() + "\n".join(hexed[i : i + 72] for i in range(0, len(hexed), 72)).encode() + b"\n"


def exif_app1(o: int | None) -> tuple[bytes, bytes]:
    return b"\xe1", b"Exif\0\0" + tiff(o)


def xmp_app1(o: int, attr: bool = True) -> tuple[bytes, bytes]:
    return b"\xe1", b"http://ns.adobe.com/xap/1.0/\0" + xmp(o, attr)


def text(key: bytes, value: bytes) -> bytes:
    return png_chunk(b"tEXt", key + b"\0" + value)


def ztext(key: bytes, value: bytes) -> bytes:
    return png_chunk(b"zTXt", key + b"\0\0" + zlib.compress(value))


def itext(key: bytes, value: bytes, z: bool) -> bytes:
    flags = b"\1\0" if z else b"\0\0"
    return png_chunk(b"iTXt", key + b"\0" + flags + b"\0\0" + (zlib.compress(value) if z else value))

cases: dict[str, bytes] = {
    "jpeg-exif.jpg": jpeg(exif_app1(6)),
    "jpeg-xmp.jpg": jpeg(xmp_app1(8)),
    "jpeg-xmp-element.jpg": jpeg(xmp_app1(5, attr=False)),
    "jpeg-exif-without-tag-xmp.jpg": jpeg(exif_app1(None), xmp_app1(3)),
    "jpeg-exif-1-xmp.jpg": jpeg(exif_app1(1), xmp_app1(6)),
    "jpeg-two-xmp.jpg": jpeg(xmp_app1(6), xmp_app1(7)),
    "jpeg-two-exif.jpg": jpeg(exif_app1(6), exif_app1(3)),
    "png-exif-before.png": png([png_chunk(b"eXIf", tiff(6))], []),
    "png-exif-after.png": png([], [png_chunk(b"eXIf", tiff(3))]),
    "png-exif-both.png": png([png_chunk(b"eXIf", tiff(6))], [png_chunk(b"eXIf", tiff(3))]),
    "png-exif-before-without-tag-xmp-after.png": png([png_chunk(b"eXIf", tiff(None))], [itext(b"XML:com.adobe.xmp", xmp(5), False)]),
    "png-text-exif.png": png([text(b"exif", b"Exif\0\0" + tiff(2))], []),
    "png-raw-profile.png": png([text(b"Raw profile type exif", raw_profile(b"Exif\0\0" + tiff(6)))], []),
    "png-raw-profile-z.png": png([], [ztext(b"Raw profile type exif", raw_profile(b"Exif\0\0" + tiff(8)))]),
    "png-xmp-itxt.png": png([itext(b"XML:com.adobe.xmp", xmp(4), False)], []),
    "png-xmp-itxt-z.png": png([], [itext(b"XML:com.adobe.xmp", xmp(7), True)]),
    "webp-exif.webp": base("WEBP", exif=b"Exif\0\0" + tiff(6)),
    "webp-xmp.webp": base("WEBP", xmp=xmp(5)),
    "webp-exif-without-tag-xmp.webp": base("WEBP", exif=tiff(None), xmp=xmp(4)),
    "avif-xmp.avif": base("AVIF", xmp=xmp(6)),
    "avif-exif-6.avif": base("AVIF", exif=b"Exif\0\0" + tiff(6)),
    "avif-exif-without-tag-xmp.avif": base("AVIF", exif=tiff(None), xmp=xmp(3)),
}

expected = {}
for name, data in cases.items():
    (out / name).write_bytes(data)
    expected[name] = Image.open(out / name).getexif().get(0x0112, 1)
(out / "expected.json").write_text(json.dumps(expected, indent=1) + "\n")
print(json.dumps(expected, indent=1))
