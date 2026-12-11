"""Draw Pascal-VOC boxes on sample Bengaluru frames for each label code.

Saves a few annotated preview images per code into:
    data/bengaluru/reports/check/<code>/

Run from repo root:
    python src/vision/check_bengaluru_labels.py
"""
import argparse
import random
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

import cv2

CODE_COLORS = {
    "D00": (255, 100, 0),
    "D10": (0, 200, 0),
    "D20": (0, 200, 255),
    "D40": (0, 0, 255),
    "Clean": (180, 180, 180),
}
DEFAULT_COLOR = (255, 0, 255)
IMG_EXTS = (".jpg", ".jpeg", ".png")


def find_image(img_dir: Path, filename: str, stem: str):
    if filename:
        p = img_dir / filename
        if p.exists():
            return p
    for ext in IMG_EXTS:
        p = img_dir / f"{stem}{ext}"
        if p.exists():
            return p
    return None


def parse_xml_objects(xml_path: Path):
    root = ET.parse(xml_path).getroot()
    filename = (root.findtext("filename") or "").strip()
    objs = []
    for obj in root.findall("object"):
        code = (obj.findtext("name") or "").strip()
        box = obj.find("bndbox")
        if box is None or not code:
            continue
        xmin = float(box.findtext("xmin"))
        ymin = float(box.findtext("ymin"))
        xmax = float(box.findtext("xmax"))
        ymax = float(box.findtext("ymax"))
        objs.append((code, xmin, ymin, xmax, ymax))
    return filename, objs


def draw_frame(img_path: Path, objs, max_side: int):
    img = cv2.imread(str(img_path))
    if img is None:
        return None
    h, w = img.shape[:2]
    scale = 1.0
    if max_side > 0 and max(h, w) > max_side:
        scale = max_side / float(max(h, w))
        new_w, new_h = int(round(w * scale)), int(round(h * scale))
        img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
    nh, nw = img.shape[:2]
    for code, xmin, ymin, xmax, ymax in objs:
        x1 = max(0, min(nw - 1, int(round(xmin * scale))))
        y1 = max(0, min(nh - 1, int(round(ymin * scale))))
        x2 = max(0, min(nw - 1, int(round(xmax * scale))))
        y2 = max(0, min(nh - 1, int(round(ymax * scale))))
        color = CODE_COLORS.get(code, DEFAULT_COLOR)
        cv2.rectangle(img, (x1, y1), (x2, y2), color, 3)
        cv2.putText(
            img,
            code,
            (x1, max(24, y1 - 8)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.8,
            color,
            2,
        )
    return img


def main():
    ap = argparse.ArgumentParser(description="Draw sample Bengaluru frames per code.")
    ap.add_argument("--root", default="data/bengaluru/raw/dataset")
    ap.add_argument("--out", default="data/bengaluru/reports/check")
    ap.add_argument("--per-code", type=int, default=5)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--max-side", type=int, default=1280)
    args = ap.parse_args()

    root = Path(args.root)
    xml_dir = root / "annotations" / "xmls"
    img_dir = root / "images"
    out_dir = Path(args.out)

    by_code = defaultdict(list)
    parsed = {}
    for xp in sorted(xml_dir.glob("*.xml")):
        filename, objs = parse_xml_objects(xp)
        ip = find_image(img_dir, filename, xp.stem)
        if ip is None:
            continue
        parsed[xp] = (ip, objs)
        for code in {c for c, *_ in objs}:
            by_code[code].append(xp)

    rng = random.Random(args.seed)
    print(f"Found {len(parsed)} XML+image pairs across {len(by_code)} codes.")
    for code in sorted(by_code):
        xmls = list(by_code[code])
        rng.shuffle(xmls)
        chosen = xmls[: args.per_code]
        safe_code = code.replace(" ", "_")
        code_dir = out_dir / safe_code
        code_dir.mkdir(parents=True, exist_ok=True)
        saved = 0
        for xp in chosen:
            ip, objs = parsed[xp]
            canvas = draw_frame(ip, objs, args.max_side)
            if canvas is None:
                continue
            cv2.imwrite(str(code_dir / ip.name), canvas)
            saved += 1
        print(f"  {code:12s}: {len(xmls):4d} frames -> saved {saved} previews in {code_dir}")


if __name__ == "__main__":
    main()
