"""Build the image-format corpus for formats.html and the Pillow-side expected results.

Usage: python -I make_format_corpus.py MODEL_ONNX OUT_DIR SOURCE_IMAGE [SOURCE_IMAGE ...]

Each source is re-encoded into every format a browser may receive from a CDN that negotiates on the Accept header
(JPEG variants, PNG variants, GIF, BMP, WebP, AVIF, JPEG XL, HEIC), and some files carry an EXIF orientation or an
ICC profile. ``expected.json`` records, per file, what the Python package computes: the decoded size, SHA-256 of the
320 x 320 resized RGB bytes and the FP32 embedding (ONNX Runtime CPU). Formats Pillow cannot read without a plugin
(JPEG XL, HEIC) use pillow-jxl-plugin and pillow-heif. Needs cjxl, avifenc and heif-enc on PATH for the variants
Pillow cannot write.
"""

import base64
import hashlib
import io
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import pillow_heif
import pillow_jxl  # noqa: F401  registers the JPEG XL plugin
from PIL import Image, ImageCms, ImageOps

pillow_heif.register_heif_opener()

MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def load(path: Path) -> Image.Image:
    """``sscd_onnx.preprocess.load_image`` with exif=True."""
    img = Image.open(path)
    if getattr(img, "n_frames", 1) > 1:
        img.seek(0)
    img = ImageOps.exif_transpose(img)
    if img.mode in {"I;16", "I;16B", "I;16L", "I;16N", "I"}:
        arr = np.asarray(img, dtype=np.int64)
        img = Image.fromarray(np.clip(arr >> 8, 0, 255).astype(np.uint8))
    return img.convert("RGB")


def resize(img: Image.Image) -> Image.Image:
    """``sscd_onnx.preprocess``'s resize: width first, then height, which Pillow 13 does not always do in one call."""
    return img.resize((320, img.height), Image.Resampling.BILINEAR).resize((320, 320), Image.Resampling.BILINEAR)


def run(*cmd: str) -> None:
    subprocess.run(cmd, check=True, capture_output=True)


def variants(src: Image.Image, stem: str, out: Path) -> list[str]:
    rgb = src.convert("RGB")
    w, h = rgb.size
    rgba = rgb.copy()
    alpha = Image.linear_gradient("L").resize((w, h))
    rgba.putalpha(alpha)
    exif = Image.Exif()
    exif[274] = 6
    p3_path = Path("/System/Library/ColorSync/Profiles/Display P3.icc")
    p3 = (
        p3_path.read_bytes() if p3_path.exists() else ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    )
    names = []

    def save(name: str, img: Image.Image, **kw: object) -> None:
        img.save(out / f"{stem}.{name}", **kw)
        names.append(f"{stem}.{name}")

    save("baseline420.jpg", rgb, quality=85)
    save("q95-444.jpg", rgb, quality=95, subsampling=0)
    save("progressive.jpg", rgb, quality=85, progressive=True)
    save("gray.jpg", rgb.convert("L"), quality=85)
    save("exif6.jpg", rgb, quality=85, exif=exif)
    save("icc.jpg", rgb, quality=85, icc_profile=p3)
    save("cmyk.jpg", rgb.convert("CMYK"), quality=90)
    save("rgb8.png", rgb)
    save("rgba8.png", rgba)
    save("palette.png", rgb.quantize(256))
    save("gray8.png", rgb.convert("L"))
    arr16 = (np.asarray(rgb, dtype=np.uint16) * 257 + np.random.default_rng(0).integers(0, 257, (h, w, 3))).astype(
        ">u2"
    )
    (out / f"{stem}.rgb16.png").write_bytes(png16(arr16))
    names.append(f"{stem}.rgb16.png")
    gray16 = arr16[..., 1].astype(np.uint16)
    # The dark variant holds only values below 256, which must decode to black, not be read as 8-bit data.
    for name, g in (("gray16.png", gray16), ("gray16-dark.png", gray16 >> 8)):
        (out / f"{stem}.{name}").write_bytes(png16(g[..., None].astype(">u2"), color_type=0))
        names.append(f"{stem}.{name}")
    save("exif6.png", rgb, exif=exif)
    save("gif", rgb.quantize(256))
    save("bmp", rgb)
    save("lossy.webp", rgb, quality=80)
    save("lossless.webp", rgb, lossless=True)
    save("alpha.webp", rgba, quality=80)
    save("q60.avif", rgb, quality=60)
    save("q90-444.avif", rgb, quality=90, subsampling="4:4:4")
    tmp_png = out / f"{stem}._tmp.png"
    rgb.save(tmp_png)
    run("avifenc", "-q", "70", "-d", "10", "-y", "420", str(tmp_png), str(out / f"{stem}.10bit.avif"))
    names.append(f"{stem}.10bit.avif")
    run("cjxl", "-d", "1.0", str(tmp_png), str(out / f"{stem}.d1.jxl"))
    names.append(f"{stem}.d1.jxl")
    run("cjxl", "-d", "0", str(tmp_png), str(out / f"{stem}.lossless.jxl"))
    names.append(f"{stem}.lossless.jxl")
    run("cjxl", "--lossless_jpeg=1", str(out / f"{stem}.baseline420.jpg"), str(out / f"{stem}.fromjpeg.jxl"))
    names.append(f"{stem}.fromjpeg.jxl")
    run("heif-enc", "-q", "70", "-o", str(out / f"{stem}.heic"), str(tmp_png))
    names.append(f"{stem}.heic")
    tmp_png.unlink()
    return names


def png16(arr: np.ndarray, color_type: int = 2) -> bytes:
    """A 16-bit PNG from a big-endian [h, w, channels] array: RGB (color type 2) or grayscale (0)."""
    import struct
    import zlib

    h, w, _ = arr.shape
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))

    ihdr = struct.pack(">IIBBBBB", w, h, 16, color_type, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


def main() -> None:
    model, out = sys.argv[1], Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    names: list[str] = []
    for i, s in enumerate(sys.argv[3:]):
        names += variants(Image.open(s), f"s{i}", out)
    sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    expected = {}
    for n in names:
        try:
            img = load(out / n)
        except Exception as exc:
            expected[n] = {"error": repr(exc)}
            continue
        resized = resize(img)
        x = ((np.asarray(resized, dtype=np.float32) / np.float32(255.0) - MEAN) / STD).transpose(2, 0, 1)[None]
        emb = sess.run(None, {"image": np.ascontiguousarray(x, dtype=np.float32)})[0][0]
        buf = io.BytesIO(np.asarray(img).tobytes())
        expected[n] = {
            "size": list(img.size),
            "decodedSha256": hashlib.sha256(buf.getvalue()).hexdigest(),
            "resizedSha256": hashlib.sha256(np.asarray(resized).tobytes()).hexdigest(),
            "embedding": base64.b64encode(emb.astype("<f4").tobytes()).decode(),
        }
    (out / "list.json").write_text(json.dumps(names))
    (out / "expected.json").write_text(json.dumps(expected))
    print(f"{len(names)} files in {out}")


if __name__ == "__main__":
    main()
