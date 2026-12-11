"""Location-based train/val/test split for Bengaluru road-damage frames.

Connects frames within --radius-m (default 30 m) across all sessions using
Haversine distance + Union-Find so near-duplicate / overlapping frames never
fall in different splits. Verifies 0% spatial leakage (< 30 m) between splits.

Run from repo root:
    # Proposal / dry-run mode (prints clusters, counts, and leakage check):
    python src/vision/split_bengaluru.py

    # Build data/bengaluru/yolo_split and docs/split_manifest.csv after approval:
    python src/vision/split_bengaluru.py --test-sessions road2 P7 --val-sessions P8 road3 --build --force
"""
import argparse
import shutil
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

CLASSES = ["longitudinal_crack", "transverse_crack", "alligator_crack", "pothole"]


def haversine_matrix(lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    r = 6371000.0
    lat_r = np.radians(lat)
    lon_r = np.radians(lon)
    dlat = lat_r[:, None] - lat_r[None, :]
    dlon = lon_r[:, None] - lon_r[None, :]
    a = np.sin(dlat / 2.0) ** 2 + np.cos(lat_r[:, None]) * np.cos(lat_r[None, :]) * np.sin(dlon / 2.0) ** 2
    return 2.0 * r * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def cluster_frames(dist_mat: np.ndarray, radius_m: float) -> np.ndarray:
    n = dist_mat.shape[0]
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            if ra < rb:
                parent[rb] = ra
            else:
                parent[ra] = rb

    ii, jj = np.where((dist_mat <= radius_m) & (np.triu(np.ones((n, n), dtype=bool), k=1)))
    for a, b in zip(ii.tolist(), jj.tolist()):
        union(a, b)

    roots = [find(i) for i in range(n)]
    unique_roots = sorted(set(roots))
    root_to_cid = {r: idx for idx, r in enumerate(unique_roots)}
    return np.array([root_to_cid[r] for r in roots], dtype=int)


def load_frame_class_counts(lbl_dir: Path, image_ids) -> pd.DataFrame:
    rows = []
    for img_id in image_ids:
        lp = lbl_dir / f"{img_id}.txt"
        counts = [0, 0, 0, 0]
        if lp.exists():
            for line in lp.read_text(encoding="utf-8").splitlines():
                parts = line.strip().split()
                if len(parts) == 5:
                    counts[int(float(parts[0]))] += 1
        rows.append(counts)
    return pd.DataFrame(rows, columns=CLASSES)


def leakage_report(dist_mat: np.ndarray, splits: np.ndarray, src_name: str, dst_name: str, radius_m: float):
    src_idx = np.where(splits == src_name)[0]
    dst_idx = np.where(splits == dst_name)[0]
    if len(src_idx) == 0 or len(dst_idx) == 0:
        return None
    min_dists = dist_mat[np.ix_(src_idx, dst_idx)].min(axis=1)
    under = int((min_dists < radius_m).sum())
    return {
        "pair": f"{src_name} -> {dst_name}",
        "n_src": len(src_idx),
        "min_dist_m": float(min_dists.min()),
        "median_dist_m": float(np.median(min_dists)),
        "under_radius_count": under,
        "under_radius_pct": 100.0 * under / len(src_idx),
    }


def main():
    ap = argparse.ArgumentParser(description="Location-clustered split for Bengaluru YOLO dataset.")
    ap.add_argument("--src", default="data/bengaluru/yolo_all")
    ap.add_argument("--out", default="data/bengaluru/yolo_split")
    ap.add_argument("--manifest", default="docs/split_manifest.csv")
    ap.add_argument("--radius-m", type=float, default=30.0)
    ap.add_argument("--test-sessions", nargs="+", default=[])
    ap.add_argument("--val-sessions", nargs="+", default=[])
    ap.add_argument(
        "--test-clusters",
        type=int,
        nargs="+",
        default=[32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 49, 50, 51, 52, 53, 54],
    )
    ap.add_argument(
        "--val-clusters",
        type=int,
        nargs="+",
        default=[14, 43, 44, 45, 46, 47, 48, 55, 56, 57, 58, 59],
    )
    ap.add_argument("--build", action="store_true", help="Write yolo_split and split_manifest.csv.")
    ap.add_argument("--force", action="store_true", help="Overwrite --out if it exists.")
    args = ap.parse_args()

    src = Path(args.src)
    meta = pd.read_csv(src / "frames_meta.csv")
    cls_df = load_frame_class_counts(src / "labels" / "all", meta["image_id"])
    df = pd.concat([meta, cls_df], axis=1)

    dist_mat = haversine_matrix(df["latitude"].to_numpy(float), df["longitude"].to_numpy(float))
    df["cluster_id"] = cluster_frames(dist_mat, args.radius_m)

    # Show cluster summary
    print(f"Total frames: {len(df)} | Spatial clusters (radius={args.radius_m} m): {df['cluster_id'].nunique()}")
    print("\n=== Spatial Clusters (sessions in each cluster) ===")
    cl_summary = []
    for cid, grp in df.groupby("cluster_id"):
        sessions = sorted(grp["session"].unique())
        cl_summary.append({
            "cluster_id": cid,
            "sessions": ",".join(sessions),
            "frames": len(grp),
            "clean": int(grp["is_clean"].sum()),
            "D00": int(grp["longitudinal_crack"].sum()),
            "D10": int(grp["transverse_crack"].sum()),
            "D20": int(grp["alligator_crack"].sum()),
            "D40": int(grp["pothole"].sum()),
            "total_boxes": int(grp["n_boxes"].sum()),
        })
    print(pd.DataFrame(cl_summary).to_string(index=False))

    # Assign whole clusters to test / val / train
    test_clusters = set(args.test_clusters)
    val_clusters = set(args.val_clusters)
    if args.test_sessions:
        test_clusters = set(df.loc[df["session"].isin(args.test_sessions), "cluster_id"])
    if args.val_sessions:
        val_clusters = set(df.loc[df["session"].isin(args.val_sessions), "cluster_id"])
    overlap = test_clusters & val_clusters
    if overlap:
        raise SystemExit(
            f"Test and val share cluster(s) {sorted(overlap)} within {args.radius_m} m!"
        )

    def assign_split(cid):
        if cid in test_clusters:
            return "test"
        if cid in val_clusters:
            return "val"
        return "train"

    df["split"] = df["cluster_id"].map(assign_split)

    # Check if any session got pulled into test/val via cluster overlap
    for sp in ("test", "val"):
        sp_sessions = sorted(df.loc[df["split"] == sp, "session"].unique())
        print(f"\n{sp.upper()} clusters {sorted(df.loc[df['split'] == sp, 'cluster_id'].unique())} -> sessions: {sp_sessions}")

    # Per-split class counts
    split_rows = []
    for sp in ("train", "val", "test"):
        sub = df[df["split"] == sp]
        split_rows.append({
            "split": sp,
            "frames": len(sub),
            "clean_frames": int(sub["is_clean"].sum()),
            "longitudinal_crack": int(sub["longitudinal_crack"].sum()),
            "transverse_crack": int(sub["transverse_crack"].sum()),
            "alligator_crack": int(sub["alligator_crack"].sum()),
            "pothole": int(sub["pothole"].sum()),
            "total_boxes": int(sub["n_boxes"].sum()),
        })
    split_rows.append({
        "split": "ALL",
        "frames": len(df),
        "clean_frames": int(df["is_clean"].sum()),
        "longitudinal_crack": int(df["longitudinal_crack"].sum()),
        "transverse_crack": int(df["transverse_crack"].sum()),
        "alligator_crack": int(df["alligator_crack"].sum()),
        "pothole": int(df["pothole"].sum()),
        "total_boxes": int(df["n_boxes"].sum()),
    })
    print("\n=== Proposed Split Class & Frame Counts ===")
    print(pd.DataFrame(split_rows).to_string(index=False))

    # Leakage checks
    sp_arr = df["split"].to_numpy()
    print("\n=== Spatial Leakage Check ===")
    for s_a, s_b in [("test", "train"), ("val", "train"), ("test", "val")]:
        rep = leakage_report(dist_mat, sp_arr, s_a, s_b, args.radius_m)
        if rep:
            print(
                f"  {rep['pair']:14s}: n={rep['n_src']:4d}, "
                f"min_dist={rep['min_dist_m']:7.2f} m, "
                f"median_dist={rep['median_dist_m']:8.2f} m, "
                f"under_{args.radius_m:.0f}m={rep['under_radius_count']} ({rep['under_radius_pct']:.2f}%)"
            )

    if not args.build:
        print("\nDry-run only. Pass --build (after approval) to write yolo_split and split_manifest.csv.")
        return

    out = Path(args.out)
    if out.exists():
        if not args.force:
            raise SystemExit(f"{out} already exists. Re-run with --force to rebuild.")
        shutil.rmtree(out)

    for sp in ("train", "val", "test"):
        (out / "images" / sp).mkdir(parents=True, exist_ok=True)
        (out / "labels" / sp).mkdir(parents=True, exist_ok=True)

    for _, row in df.iterrows():
        sp = row["split"]
        fname = row["filename"]
        stem = row["image_id"]
        shutil.copy2(src / "images" / "all" / fname, out / "images" / sp / fname)
        shutil.copy2(src / "labels" / "all" / f"{stem}.txt", out / "labels" / sp / f"{stem}.txt")

    names = yaml.safe_load((src / "dataset.yaml").read_text(encoding="utf-8"))["names"]
    ds = {
        "path": str(out.resolve()).replace("\\", "/"),
        "train": "images/train",
        "val": "images/val",
        "test": "images/test",
        "names": names,
    }
    with open(out / "dataset.yaml", "w", encoding="utf-8") as f:
        yaml.safe_dump(ds, f, sort_keys=False)

    manifest_cols = [
        "image_id", "session", "cluster_id", "split", "timestamp_ist",
        "latitude", "longitude", "n_boxes", "is_clean",
        "longitudinal_crack", "transverse_crack", "alligator_crack", "pothole",
    ]
    manifest_df = df[manifest_cols]
    manifest_df.to_csv(out / "split_manifest.csv", index=False)
    manifest_path = Path(args.manifest)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_df.to_csv(manifest_path, index=False)
    print(f"\nBuilt {out} and saved manifest to {manifest_path}")


if __name__ == "__main__":
    main()
