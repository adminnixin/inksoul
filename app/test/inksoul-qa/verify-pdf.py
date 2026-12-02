"""Read PDFs exported by the running app and render their actual pages with Poppler."""
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys

from PIL import Image
import pypdf
from pypdf import PdfReader


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check(case):
    file = Path(case["path"])
    reader = PdfReader(file, strict=True)
    assert len(reader.pages) == 1
    page = reader.pages[0]
    width, height = case["width"], case["height"]
    page_w, page_h = map(float, (page.mediabox.width, page.mediabox.height))
    paper_mm = [297, 210] if width > height else [210, 297]
    for actual, expected in zip([page_w, page_h], paper_mm):
        assert math.isclose(actual * 25.4 / 72, expected, abs_tol=0.001)
    images = page["/Resources"]["/XObject"]
    assert len(images) == 1
    ops = page.get_contents().operations
    assert [op for args, op in ops] == [b"q", b"cm", b"Do", b"Q"]
    image = images[ops[2][0][0]]
    assert (image["/Width"], image["/Height"]) == (width, height)
    assert (image["/Subtype"], image["/ColorSpace"], image["/BitsPerComponent"], image["/Filter"]) == (
        "/Image", "/DeviceRGB", 8, "/FlateDecode"
    )
    rgb = image.get_data()
    assert len(rgb) == width * height * 3 and sha(rgb) == case["rgbSha256"], file.name
    dw, skew_y, skew_x, dh, x, y = map(float, ops[1][0])
    assert dw > 0 and dh > 0 and skew_x == skew_y == 0
    assert math.isclose(dw / dh, width / height, rel_tol=1e-6)
    assert abs(page_w - 2 * x - dw) < 0.001 and abs(page_h - 2 * y - dh) < 0.001
    assert abs(min(x, y) * 25.4 / 72 - 10) < 0.001

    target = Path(case.get("render", file.with_suffix(".png")))
    subprocess.run([os.environ.get("PDFTOPPM", "pdftoppm"), "-r", "96", "-png", "-singlefile",
                    str(file), str(target.with_suffix(""))], check=True, capture_output=True)
    with Image.open(target) as render:
        for px in [1, render.width - 2]:
            for py in [1, render.height - 2]:
                assert render.getpixel((px, py)) == (255, 255, 255)
        if case.get("quadrants"):
            # rendered image coordinates have their origin at the upper left
            for u in (.18, .82):
                for v in (.18, .82):
                    px = int((x + u * dw) * 96 / 72)
                    py = int((page_h - y - dh + v * dh) * 96 / 72)
                    i = 3 * (int(v * height) * width + int(u * width))
                    assert render.getpixel((px, py)) == tuple(rgb[i:i + 3])
    return {"file": file.name, "sha256": sha(file.read_bytes()), "pixels": [width, height],
            "rgbSha256": sha(rgb), "comparedPixels": width * height, "paperMm": paper_mm,
            "marginsMm": {"horizontal": round(x * 25.4 / 72, 3), "vertical": round(y * 25.4 / 72, 3)},
            "renderSha256": sha(target.read_bytes())}


if __name__ == "__main__":
    poppler = subprocess.run([os.environ.get("PDFTOPPM", "pdftoppm"), "-v"], capture_output=True, text=True, check=True)
    print(json.dumps({"pypdf": pypdf.__version__, "poppler": (poppler.stderr or poppler.stdout).splitlines()[0],
                      "pages": [check(case) for case in json.load(sys.stdin)]}))
