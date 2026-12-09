"""Compare a browser run over the format corpus with what the Python package computes.

Usage: python -I check_formats.py CORPUS_DIR RESULT_JSON [RESULT_JSON ...]

Per file: whether the browser decoded it, whether the 320 x 320 resized bytes equal Pillow's, the largest byte
difference and the cosine between the browser and Python embeddings. Run parity.html with
``list=/formats/list.json&images=/formats/&exif=1&bench=0&raw=1``.
"""

import base64
import json
import sys
from pathlib import Path

import numpy as np
import pillow_heif
import pillow_jxl  # noqa: F401  registers the JPEG XL plugin

pillow_heif.register_heif_opener()
sys.path.insert(0, str(Path(__file__).parent))
from make_format_corpus import load, resize


def main() -> None:
    corpus = Path(sys.argv[1])
    expected = json.loads((corpus / "expected.json").read_text())
    for p in sys.argv[2:]:
        r = json.loads(Path(p).read_text())
        if "failed" in r:
            print(f"{p}: failed: {r['failed']}")
            continue
        emb = np.frombuffer(base64.b64decode(r["embeddings"]), dtype="<f4").reshape(-1, 512)
        print(f"\n{Path(p).name}: {r['backend']} | {r['userAgent']}")
        print(f"{'file':28} {'result':10} {'max|d|px':>8} {'cos':>9}")
        for i, n in enumerate(r["names"]):
            e = expected[n]
            if r["errors"][i]:
                print(f"{n:28} {'NO DECODE':10} {'':>8} {'':>9}  {r['errors'][i][:70]}")
                continue
            want = np.frombuffer(base64.b64decode(e["embedding"]), dtype="<f4")
            cos = float(emb[i].astype(np.float64) @ want.astype(np.float64))
            if r["pixelSha256"][i] == e["resizedSha256"]:
                print(f"{n:28} {'exact':10} {0:>8} {cos:9.6f}")
                continue
            got = np.frombuffer(base64.b64decode(r["rawPixels"][i]), np.uint8).reshape(320, 320, 3).astype(int)
            ref = np.asarray(resize(load(corpus / n))).astype(int)
            print(f"{n:28} {'differs':10} {np.abs(got - ref).max():>8} {cos:9.6f}")


if __name__ == "__main__":
    main()
