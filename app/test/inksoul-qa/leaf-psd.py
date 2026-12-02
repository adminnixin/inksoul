"""Compare the M4.1 ORA, PSD and optional PNG exported by SAI (psd-tools and Pillow)."""
import argparse
import hashlib
import json
import sys
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

import psd_tools
from PIL import Image, ImageChops
from psd_tools import PSDImage


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def walk_psd(layers, parent=()):
    for layer in layers:  # psd-tools exposes siblings in bottom-to-top drawing order.
        path = (*parent, layer.name)
        yield path, layer
        if layer.is_group():
            yield from walk_psd(layer, path)


def walk_ora(stack, parent=()):
    for node in reversed(list(stack)):  # stack.xml lists top first.
        path = (*parent, node.get("name"))
        yield path, node
        if node.tag == "stack":
            yield from walk_ora(node, path)


def compare_sai_png(reference, png_path, failures):
    with Image.open(png_path) as source:
        actual = source.convert("RGBA")
    report = {"file": png_path.name, "sha256": digest(png_path.read_bytes()), "size": list(actual.size)}
    if actual.size != reference.size:
        failures.append("SAI export dimensions")
        return report

    red, green, blue, alpha = ImageChops.difference(reference, actual).split()
    rgb_max = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    pixels = actual.width * actual.height
    report["exactRGBPixels"] = rgb_max.histogram()[0]
    report["totalPixels"] = pixels
    report["maxRGBChannelError"] = rgb_max.getextrema()[1]
    report["meanAbsoluteRGBError"] = sum(
        delta * count for channel in (red, green, blue)
        for delta, count in enumerate(channel.histogram())
    ) / (pixels * 3)
    report["maxAlphaError"] = alpha.getextrema()[1]
    report["cornerRGBA"] = list(actual.getpixel((0, 0)))
    if report["maxRGBChannelError"] > 1 or report["maxAlphaError"] != 0:
        failures.append("SAI composite pixels")
    return report


def compare_files(ora_path, psd_path, sai_png=None):
    psd = PSDImage.open(psd_path)
    actual = list(walk_psd(psd))
    failures = []
    rows = []
    with ZipFile(ora_path) as ora:
        root = ElementTree.fromstring(ora.read("stack.xml"))
        expected = list(walk_ora(root.find("stack")))
        preview = Image.open(BytesIO(ora.read("mergedimage.png"))).convert("RGBA")
        composite = psd.topil().convert("RGBA")
        if psd.size != preview.size or composite.tobytes() != preview.tobytes():
            failures.append("merged preview")
        if [path for path, _ in actual] != [path for path, _ in expected]:
            failures.append("tree or stacking order")
        entries = {node.get("name"): node for _, node in expected}
        for path, layer in actual:
            row = {"path": list(path), "group": layer.is_group(), "visible": layer.visible,
                   "opacity": layer.opacity, "blend": layer.blend_mode.value.decode(), "clip": layer.clipping}
            rows.append(row)
            node = entries.get(layer.name)
            if node is None:
                failures.append(f"unexpected layer {layer.name}")
                continue
            clip = any("clip" in key.rsplit("}", 1)[-1] and val in ("1", "true") for key, val in node.attrib.items())
            if layer.clipping != clip or layer.visible != (node.get("visibility") == "visible"):
                failures.append(f"visibility or clipping: {layer.name}")
            if layer.opacity != round(float(node.get("opacity", "1")) * 255):
                failures.append(f"opacity: {layer.name}")
            mode = node.get("composite-op", "svg:src-over")
            blend = "pass" if node.tag == "stack" and node.get("isolation") == "auto" else {"svg:src-over": "norm", "svg:multiply": "mul "}.get(mode)
            if blend != row["blend"]:
                failures.append(f"blend: {layer.name} {mode} {row['blend']}")
            if not layer.is_group():
                mask_path = f".weebpaint/masks-v1/{node.get('src')}.gray8"
                if layer.has_mask() != (mask_path in ora.namelist()):
                    failures.append(f"missing or unexpected user mask: {layer.name}")
                elif layer.has_mask():
                    expected_mask = ora.read(mask_path)
                    decoded_mask = layer.mask.topil(real=False, layer_sized=False)
                    row["maskSha256"] = digest(decoded_mask.tobytes())
                    row["maskBounds"] = list(layer.mask.bbox)
                    row["maskLevels"] = len(set(expected_mask))
                    if (tuple(layer.mask.bbox) != (0, 0, *psd.size) or layer.mask.disabled or layer.mask.background_color != 255 or
                            decoded_mask.mode != "L" or decoded_mask.tobytes() != expected_mask):
                        failures.append(f"user mask pixels, bounds or flags: {layer.name}")
                raw = Image.open(BytesIO(ora.read(node.get("src")))).convert("RGBA")
                decoded = Image.merge("RGBA", [layer.topil(channel=c, apply_icc=False) for c in (0, 1, 2, -1)])
                row["rgbaSha256"] = digest(decoded.tobytes())
                origin = (int(node.get("x", "0")), int(node.get("y", "0")))
                if (layer.left, layer.top) != origin or decoded.size != raw.size or decoded.tobytes() != raw.tobytes():
                    failures.append(f"layer pixels or bounds: {layer.name}")
        result = {"reader": f"psd-tools {psd_tools.__version__}", "size": list(psd.size),
                  "sha256": digest(psd_path.read_bytes()), "layersBottomToTop": rows,
                  "previewSha256": digest(composite.tobytes()), "failures": failures}
        if sai_png is not None:
            result["saiComposite"] = compare_sai_png(preview, sai_png, failures)
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("ora", "psd", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--sai-png", type=Path, help="PNG exported from the opened PSD in SAI")
    args = parser.parse_args()
    report = compare_files(args.ora, args.psd, args.sai_png)
    args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(report["failures"] or "PASS all requested comparisons")
    sys.exit(bool(report["failures"]))
