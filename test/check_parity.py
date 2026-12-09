"""Prepare and check a browser parity run against the float64 reference.

Usage:
    python -I check_parity.py list REFERENCE_NPZ OUT_JSON
    python -I check_parity.py check REFERENCE_NPZ IMAGES_DIR RESULT_JSON [RESULT_JSON ...]

``list`` writes the image file names in reference order for parity.html. ``check`` compares each browser result with
the reference: resized pixels byte for byte against Pillow (SSCD's loader, no EXIF), then the descriptors under the
FP32 bounds ``sscd-onnx verify`` uses, plus copy/non-copy decision flips over all pairs. Exit status 1 on any failure.
"""

import base64
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

MIN_COS = 0.9999
MAX_ABS = 4e-5
THRESHOLDS = (0.30, 0.368, 0.45)


def pillow_pixels(path: Path) -> bytes:
    img = Image.open(path).convert("RGB")
    # Width first, then height: Pillow 13 does not always keep that order in one call.
    img = img.resize((320, img.height), Image.Resampling.BILINEAR).resize((320, 320), Image.Resampling.BILINEAR)
    return np.asarray(img).tobytes()


def check(ref_path: Path, images: Path, result_path: Path) -> list[str]:
    ref = np.load(ref_path)
    names = [Path(k).name for k in ref["keys"]]
    r = json.loads(result_path.read_text())
    if "failed" in r:
        return [f"browser run failed: {r['failed']}"]
    failures = []
    if r["names"] != names[: len(r["names"])]:
        return ["image order differs from the reference"]
    n = len(r["names"])
    want = ref["emb"][:n]
    flat = ref["flat"][:n]
    got = np.frombuffer(base64.b64decode(r["embeddings"]), dtype="<f4").reshape(n, 512).astype(np.float64)

    pix_bad = [
        name
        for name, h in zip(r["names"], r["pixelSha256"], strict=True)
        if h != hashlib.sha256(pillow_pixels(images / name)).hexdigest()
    ]
    errors = [e for e in r["errors"] if e]
    cos = (got / np.linalg.norm(got, axis=1, keepdims=True) * want).sum(axis=1)
    absd = np.abs(got - want).max(axis=1)
    flips = {t: int(((got @ got.T >= t) != (want @ want.T >= t)).sum() // 2) for t in THRESHOLDS}

    print(f"{result_path.name}: {r['backend']} {r.get('adapter') or ''} | {r['userAgent']}")
    print(
        f"  isolated={r['crossOriginIsolated']} cores={r['hardwareConcurrency']} load {r['loadMs']:.0f} ms, "
        f"{n} images in {r['runMs']:.0f} ms, warm {r['warmMsPerImage']:.1f} ms/image"
    )
    print(f"  pixels differing from Pillow: {len(pix_bad)}/{n} {pix_bad[:5]}")
    print(
        f"  min cos {cos.min():.7f} (flat {cos[flat].min():.7f}), max |d| {absd.max():.2e} "
        f"(flat {absd[flat].max():.2e}), median max |d| {np.median(absd):.2e}"
    )
    print(f"  decision flips {flips}")
    if errors:
        failures.append(f"{len(errors)} decode errors, first: {errors[0]}")
    if pix_bad:
        failures.append(f"{len(pix_bad)} images resize differently from Pillow")
    if cos.min() < MIN_COS:
        failures.append(f"min cos {cos.min():.6f} < {MIN_COS}")
    if absd.max() > MAX_ABS:
        failures.append(f"max |d| {absd.max():.2e} > {MAX_ABS}")
    if any(flips.values()):
        failures.append(f"decision flips {flips}")
    return failures


def main() -> int:
    cmd, ref = sys.argv[1], Path(sys.argv[2])
    if cmd == "list":
        names = [Path(k).name for k in np.load(ref)["keys"]]
        Path(sys.argv[3]).write_text(json.dumps(names))
        return 0
    images = Path(sys.argv[3])
    status = 0
    for p in sys.argv[4:]:
        failures = check(ref, images, Path(p))
        print("  " + ("PASS" if not failures else "FAIL: " + "; ".join(failures)))
        status |= bool(failures)
    return status


if __name__ == "__main__":
    sys.exit(main())
