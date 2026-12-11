"""Inspect the Bengaluru collection (images + Pascal-VOC XML with GPS) and write tidy tables.

Run from repo root:
    python src/vision/inspect_bengaluru.py --root data/bengaluru/raw/dataset
Outputs in data/bengaluru/reports/: frames.csv, boxes.csv
"""
import argparse
import math
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

import pandas as pd
from PIL import Image

IMG_EXTS = {".jpg", ".jpeg", ".png"}
OUR_CODES = {"D00", "D10", "D20", "D40"}
LAT_MIN, LAT_MAX, LON_MIN, LON_MAX = 12.7, 13.3, 77.3, 77.9  # rough Bengaluru box


def to_int(s):
    return int(float(s))


def num(el, tag, cast=float):
    text = el.findtext(tag) if el is not None else None
    try:
        return cast(text)
    except (TypeError, ValueError):
        return None


def haversine(la1, lo1, la2, lo2):
    r = 6371000.0
    p1, p2 = math.radians(la1), math.radians(la2)
    a = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lo2 - lo1) / 2) ** 2)
    return 2 * r * math.asin(math.sqrt(a))


def step_m(la1, lo1, la2, lo2):
    if any(pd.isna(v) for v in (la1, lo1, la2, lo2)):
        return float("nan")
    return haversine(la1, lo1, la2, lo2)


def parse_xml(path):
    root = ET.parse(path).getroot()
    src, size = root.find("source"), root.find("size")
    rec = {
        "xml": path.name,
        "filename": (root.findtext("filename") or "").strip(),
        "timestamp_ist": root.findtext("source/timestamp_ist"),
        "lat": num(src, "latitude"), "lon": num(src, "longitude"),
        "speed_mps": num(src, "speed_mps"), "gps_accuracy_m": num(src, "gps_accuracy_m"),
        "xml_w": num(size, "width", to_int), "xml_h": num(size, "height", to_int),
    }
    objs = []
    for o in root.findall("object"):
        bb = o.find("bndbox")
        objs.append({"code": (o.findtext("name") or "").strip(),
                     "xmin": num(bb, "xmin"), "ymin": num(bb, "ymin"),
                     "xmax": num(bb, "xmax"), "ymax": num(bb, "ymax")})
    return rec, objs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True, help="folder containing images/ and annotations/")
    ap.add_argument("--out", default="data/bengaluru/reports")
    args = ap.parse_args()
    root, out = Path(args.root), Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    images = {p.name: p for p in (root / "images").rglob("*") if p.suffix.lower() in IMG_EXTS}
    xml_files = sorted((root / "annotations").rglob("*.xml"))
    print(f"Images found: {len(images)}   XML files found: {len(xml_files)}")

    recs, objs, bad = [], [], []
    for xp in xml_files:
        try:
            rec, ob = parse_xml(xp)
        except ET.ParseError:
            bad.append(xp.name)
            continue
        rec["n_boxes"] = len(ob)
        recs.append(rec)
        objs.extend({"filename": rec["filename"], **o} for o in ob)
    if bad:
        print("Unreadable XML files:", len(bad), bad[:5])
    if not recs:
        raise SystemExit("No readable XML files found. Check --root.")
    df, bx = pd.DataFrame(recs), pd.DataFrame(objs)

    df["has_image"] = df["filename"].isin(images)
    print(f"\nXML with a matching image: {int(df.has_image.sum())} / {len(df)}")
    no_xml = sorted(set(images) - set(df["filename"]))
    print(f"Images WITHOUT an XML: {len(no_xml)}  e.g. {no_xml[:5]}")

    w, h, orient = [], [], []
    for fn in df["filename"]:
        p = images.get(fn)
        if p is None:
            w.append(None); h.append(None); orient.append(None)
            continue
        with Image.open(p) as im:
            w.append(im.size[0]); h.append(im.size[1])
            orient.append(im.getexif().get(274))
    df["img_w"], df["img_h"], df["exif_orientation"] = w, h, orient
    print("\nImage sizes (w, h):", Counter(zip(df.img_w, df.img_h)).most_common(3))
    print("XML sizes   (w, h):", Counter(zip(df.xml_w, df.xml_h)).most_common(3))
    mism = df[df.has_image & ((df.img_w != df.xml_w) | (df.img_h != df.xml_h))]
    print("XML size differs from the real image size:", len(mism))
    print("EXIF orientation values:", dict(Counter(df.exif_orientation.fillna(0).astype(int))))

    df["image_id"] = df["filename"].str.rsplit(".", n=1).str[0]
    df["survey_id"] = df["filename"].str.split("_frame_").str[0]
    df["frame_no"] = df["filename"].str.extract(r"frame_(\d+)", expand=False).astype(float)
    df["ts"] = pd.to_datetime(df["timestamp_ist"], errors="coerce")
    df = df.sort_values(["survey_id", "frame_no"]).reset_index(drop=True)
    print("\nSurveys (images with XML):", df.survey_id.value_counts().to_dict())
    print("Duplicate image_ids:", int(df.image_id.duplicated().sum()))
    print("Missing timestamp / lat / lon:", int(df.ts.isna().sum()),
          int(df.lat.isna().sum()), int(df.lon.isna().sum()))
    outside = df[(df.lat < LAT_MIN) | (df.lat > LAT_MAX) | (df.lon < LON_MIN) | (df.lon > LON_MAX)]
    print("GPS outside a rough Bengaluru box:", len(outside))
    print("GPS accuracy (m):", df.gps_accuracy_m.describe().round(2).to_dict())
    print("Speed (m/s):", df.speed_mps.describe().round(2).to_dict(),
          "| share below 1 m/s:", round(float((df.speed_mps < 1).mean()), 2))

    g = df.groupby("survey_id")
    df["dt_s"] = g["ts"].diff().dt.total_seconds()
    df["dframes"] = g["frame_no"].diff()
    df["step_m"] = [step_m(a, b, c, d) for a, b, c, d in
                    zip(g["lat"].shift(), g["lon"].shift(), df.lat, df.lon)]
    print("\nBetween consecutive annotated frames:")
    print("  seconds:", df.dt_s.describe().round(2).to_dict())
    print("  metres :", df.step_m.describe().round(1).to_dict())
    print("  non-increasing timestamps:", int((df.dt_s <= 0).sum()))
    fps = (df.dframes / df.dt_s)[df.dt_s > 0]
    print("  implied video fps (median):", round(float(fps.median()), 2))

    if len(bx):
        sz = df.drop_duplicates("filename").set_index("filename")[["xml_w", "xml_h"]]
        bx = bx.join(sz, on="filename")
        bx["area_ratio"] = (bx.xmax - bx.xmin) * (bx.ymax - bx.ymin) / (bx.xml_w * bx.xml_h)
        print("\nBoxes:", len(bx), "| per code:", dict(Counter(bx.code)))
        print("Codes outside our 4 classes:", sorted(set(bx.code) - OUR_CODES))
        print("XML with >=1 box:", int((df.n_boxes > 0).sum()),
              "| XML with 0 boxes:", int((df.n_boxes == 0).sum()))
        print("area_ratio quantiles (10/50/90/99%):",
              bx.area_ratio.quantile([.1, .5, .9, .99]).round(3).tolist(),
              "| max", round(float(bx.area_ratio.max()), 3))
        print("Boxes covering more than 40% of the image:", int((bx.area_ratio > 0.4).sum()))
        bad_box = bx[(bx.xmax <= bx.xmin) | (bx.ymax <= bx.ymin) | (bx.xmin < 0) | (bx.ymin < 0)
                     | (bx.xmax > bx.xml_w) | (bx.ymax > bx.xml_h)]
        print("Invalid or out-of-image boxes:", len(bad_box))
    else:
        print("\nNo boxes found in any XML.")

    for p in root.rglob("sync_audit_log.csv"):
        log = pd.read_csv(p)
        print(f"\n{p.name}: {len(log)} rows; columns: {list(log.columns)}")
        print(log.head(3).to_string())

    df.drop(columns=["ts"]).to_csv(out / "frames.csv", index=False)
    bx.to_csv(out / "boxes.csv", index=False)
    print(f"\nSaved {out / 'frames.csv'} and {out / 'boxes.csv'}")


if __name__ == "__main__":
    main()
