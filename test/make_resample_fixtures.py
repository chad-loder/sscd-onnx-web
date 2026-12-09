"""Write Pillow fixtures for resample.test.mjs and orientation.test.mjs.

Usage: python -I make_resample_fixtures.py OUT_DIR

Each resize case is a seeded random RGB image (with a smooth gradient so both flat and busy regions are covered) and
the bytes Pillow produces for ``resize((320, 320), BILINEAR)``; ``cases.json`` lists them. ``orient*.out`` hold
``ImageOps.exif_transpose`` of one small RGBA image for each EXIF orientation.
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

SIZES = [
    (320, 320),
    (321, 320),
    (320, 999),
    (1, 1),
    (7, 3),
    (160, 240),
    (640, 480),
    (1023, 769),
    (4032, 3024),
    (3000, 41),
]


def main() -> None:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(320)
    cases = []
    for w, h in SIZES:
        yy, xx = np.mgrid[0:h, 0:w]
        grad = ((xx * 255) // max(w - 1, 1) + (yy * 255) // max(h - 1, 1)) // 2
        noise = rng.integers(0, 256, (h, w, 3))
        mask = rng.random((h, w, 1)) < 0.5
        arr = np.where(mask, noise, grad[..., None]).astype(np.uint8)
        # Width first, then height: Pillow 13 does not always keep that order in one call.
        wide = Image.fromarray(arr, "RGB").resize((320, h), Image.Resampling.BILINEAR)
        resized = np.asarray(wide.resize((320, 320), Image.Resampling.BILINEAR))
        name = f"{w}x{h}"
        (out / f"{name}.in").write_bytes(arr.tobytes())
        (out / f"{name}.out").write_bytes(resized.tobytes())
        cases.append({"name": name, "width": w, "height": h})
    (out / "cases.json").write_text(json.dumps(cases))

    # EXIF orientations 1..8 applied by ImageOps.exif_transpose to a 5 x 3 RGBA image.
    src = Image.fromarray(rng.integers(0, 256, (3, 5, 4), dtype=np.uint8), "RGBA")
    (out / "orient.in").write_bytes(src.tobytes())
    orient = []
    for o in range(1, 9):
        img = src.copy()
        img.getexif()[274] = o
        img.info["exif"] = img.getexif().tobytes()
        t = ImageOps.exif_transpose(img)
        (out / f"orient{o}.out").write_bytes(t.tobytes())
        orient.append({"orientation": o, "width": t.width, "height": t.height})
    (out / "orient.json").write_text(json.dumps(orient))


if __name__ == "__main__":
    main()
