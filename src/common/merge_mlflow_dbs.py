"""Merge multiple MLflow SQLite databases into a single SQLite database.

Keeps all original .db files untouched. Copies experiments, runs, params,
metrics (including step histories), and tags via MLflowClient.

Run from repo root:
    python src/common/merge_mlflow_dbs.py --out mlflow_merged.db ^
        --inputs mlflow.db mlflow_yolo11s.db mlflow_domain_shift.db mlflow_finetune.db
"""
import argparse
from pathlib import Path

from mlflow.entities import Metric, Param, RunTag
from mlflow.tracking import MlflowClient


def merge_dbs(inputs: list[str], out_db: str, overwrite: bool = False):
    out_path = Path(out_db)
    if out_path.exists():
        if not overwrite:
            raise SystemExit(f"{out_db} already exists. Pass --overwrite to rebuild it.")
        out_path.unlink()

    dst = MlflowClient(tracking_uri=f"sqlite:///{out_db}")
    exp_cache = {}
    total_copied = 0

    for src_db in inputs:
        src_path = Path(src_db)
        if not src_path.exists():
            print(f"Skipping missing DB: {src_db}")
            continue
        src = MlflowClient(tracking_uri=f"sqlite:///{src_db}")
        exps = src.search_experiments()
        copied_here = 0

        for exp in exps:
            if exp.name not in exp_cache:
                existing = dst.get_experiment_by_name(exp.name)
                if existing is not None:
                    exp_cache[exp.name] = existing.experiment_id
                else:
                    exp_cache[exp.name] = dst.create_experiment(exp.name)
            dst_exp_id = exp_cache[exp.name]

            runs = src.search_runs(experiment_ids=[exp.experiment_id], max_results=5000)
            for run in runs:
                rname = run.data.tags.get("mlflow.runName", run.info.run_name or run.info.run_id)
                new_run = dst.create_run(
                    experiment_id=dst_exp_id,
                    start_time=run.info.start_time,
                    run_name=rname,
                )
                dst_rid = new_run.info.run_id

                params = [Param(k, v) for k, v in run.data.params.items()]
                tags = [
                    RunTag(k, v)
                    for k, v in run.data.tags.items()
                    if not k.startswith("mlflow.log-model")
                ]
                tags.append(RunTag("merged_from_db", src_path.name))
                tags.append(RunTag("original_run_id", run.info.run_id))

                metrics = []
                for mkey in run.data.metrics:
                    hist = src.get_metric_history(run.info.run_id, mkey)
                    if hist:
                        for m in hist:
                            metrics.append(Metric(m.key, m.value, m.timestamp, m.step))
                    else:
                        metrics.append(Metric(mkey, run.data.metrics[mkey], run.info.end_time or 0, 0))

                # log_batch limits: 1000 metrics, 100 params, 100 tags per call
                for i in range(0, max(1, len(params)), 100):
                    p_chunk = params[i : i + 100]
                    if p_chunk:
                        dst.log_batch(dst_rid, params=p_chunk)
                for i in range(0, max(1, len(tags)), 100):
                    t_chunk = tags[i : i + 100]
                    if t_chunk:
                        dst.log_batch(dst_rid, tags=t_chunk)
                for i in range(0, max(1, len(metrics)), 1000):
                    m_chunk = metrics[i : i + 1000]
                    if m_chunk:
                        dst.log_batch(dst_rid, metrics=m_chunk)

                dst.set_terminated(dst_rid, status=run.info.status, end_time=run.info.end_time)
                copied_here += 1
                total_copied += 1

        print(f"  {src_db:28s}: copied {copied_here} runs")

    print(f"\nMerged {total_copied} total runs into {out_db}")


def main():
    ap = argparse.ArgumentParser(description="Merge MLflow SQLite databases without modifying originals.")
    ap.add_argument(
        "--inputs",
        nargs="+",
        default=["mlflow.db", "mlflow_yolo11s.db", "mlflow_domain_shift.db", "mlflow_finetune.db"],
    )
    ap.add_argument("--out", default="mlflow_merged.db")
    ap.add_argument("--overwrite", action="store_true")
    args = ap.parse_args()
    merge_dbs(args.inputs, args.out, overwrite=args.overwrite)


if __name__ == "__main__":
    main()
