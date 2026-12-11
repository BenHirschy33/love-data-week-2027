"""Deterministic, strict JSON exporter and schema verifier for processed contracts."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from src.benchmark import run_benchmark_pipeline

MAX_TOTAL_BYTES = 3_500_000  # 3.5 MB budget

LEGACY_CONTRACTS: tuple[str, ...] = (
    "benchmark_summary.json",
    "mispricing_matchups.json",
)

EXPECTED_CONTRACTS: dict[str, tuple[str, ...]] = {
    "summary_and_diagnostics.json": (
        "eval_seasons",
        "tourney_eval_seasons",
        "cohorts",
        "hypothesis_tests",
        "barttorvik_reference",
        "blind_spot_diagnostics",
    ),
    "team_seasons.json": ("eval_seasons", "all_seasons", "ingredient_order", "teams"),
    "notable_games.json": ("eval_seasons", "tourney_eval_seasons", "n_games", "games"),
    "purdue_spotlight.json": (
        "team_id",
        "team_name",
        "conference_id",
        "conference_name",
        "seasons",
    ),
    "ranking_lab.json": (
        "eval_seasons",
        "calibration",
        "ingredients",
        "presets",
        "solo_benchmarks",
        "conf_tourney_breakdown",
        "eval_games",
        "bracket_trees",
    ),
}


def _reject_nonfinite(constant: str) -> Any:
    raise ValueError(f"Non-finite JSON constant encountered: {constant}")


def write_strict_json(payload: dict[str, Any], path: Path) -> int:
    """Serialize `payload` deterministically with `allow_nan=False` and return byte count."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, allow_nan=False, separators=(",", ":"), sort_keys=True) + "\n"
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size


def verify_exports(output_dir: str | Path = "data/processed") -> dict[str, int]:
    """Validate exported JSON contracts: existence, strict finite values, schema, and size."""
    out_root = Path(output_dir)
    if not out_root.exists():
        raise FileNotFoundError(f"Output directory does not exist: {out_root}")

    sizes: dict[str, int] = {}
    total_bytes = 0

    for filename, required_keys in EXPECTED_CONTRACTS.items():
        fpath = out_root / filename
        if not fpath.exists():
            raise FileNotFoundError(f"Missing expected JSON contract: {fpath}")
        size = fpath.stat().st_size
        if size == 0:
            raise ValueError(f"Empty JSON contract: {fpath}")
        sizes[filename] = size
        total_bytes += size

        raw = fpath.read_text(encoding="utf-8")
        data = json.loads(raw, parse_constant=_reject_nonfinite)
        if not isinstance(data, dict):
            raise ValueError(f"Expected top-level JSON object in {filename}")
        missing = [k for k in required_keys if k not in data]
        if missing:
            raise ValueError(f"{filename} missing required keys: {missing}")

        if filename == "summary_and_diagnostics.json":
            cohorts = data.get("cohorts", {})
            if (
                not cohorts
                or cohorts.get("combined_ranked_and_tourney_24_26", {}).get("n_games", 0) <= 0
            ):
                raise ValueError("summary_and_diagnostics.json has empty primary cohort")
        elif filename == "team_seasons.json" and len(data.get("teams", [])) == 0:
            raise ValueError("team_seasons.json has 0 teams")
        elif filename == "notable_games.json" and len(data.get("games", [])) == 0:
            raise ValueError("notable_games.json has 0 games")
        elif filename == "purdue_spotlight.json" and len(data.get("seasons", [])) == 0:
            raise ValueError("purdue_spotlight.json has 0 seasons")
        elif filename == "ranking_lab.json" and len(data.get("eval_games", [])) == 0:
            raise ValueError("ranking_lab.json has 0 eval_games")

    if total_bytes >= MAX_TOTAL_BYTES:
        raise ValueError(
            f"Total JSON size ({total_bytes} bytes) exceeds limit ({MAX_TOTAL_BYTES} bytes)"
        )

    return sizes


def export_all(
    data_dir: str | Path | None = None,
    output_dir: str | Path = "data/processed",
    barttorvik_cache_dir: str | Path | None = "/tmp/barttorvik_cache",
    allow_barttorvik_network: bool = False,
    verify: bool = False,
) -> dict[str, int]:
    """Run the benchmark pipeline, write all 4 JSON contracts, and optionally verify."""
    payloads = run_benchmark_pipeline(
        data_dir=data_dir,
        barttorvik_cache_dir=barttorvik_cache_dir,
        allow_barttorvik_network=allow_barttorvik_network,
    )
    out_root = Path(output_dir)
    for legacy_name in LEGACY_CONTRACTS:
        legacy_path = out_root / legacy_name
        if legacy_path.exists():
            legacy_path.unlink()

    sizes: dict[str, int] = {}
    for key, payload in payloads.items():
        fpath = out_root / f"{key}.json"
        sizes[f"{key}.json"] = write_strict_json(payload, fpath)

    if verify:
        sizes = verify_exports(out_root)

    return sizes


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Export deterministic JSON contracts for the Love Data Week 2027 benchmark."
    )
    parser.add_argument(
        "--data-dir", type=str, default=None, help="Raw parquet directory (or DATA_DIR env)."
    )
    parser.add_argument(
        "--output-dir", type=str, default="data/processed", help="Output JSON directory."
    )
    parser.add_argument(
        "--barttorvik-cache",
        type=str,
        default="/tmp/barttorvik_cache",
        help="Optional local cache directory for BartTorvik CSVs.",
    )
    parser.add_argument(
        "--allow-network",
        action="store_true",
        help="Allow live HTTP fetch of BartTorvik CSVs if not in cache.",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify exported JSON schema, strict finiteness, and size limits.",
    )
    args = parser.parse_args(argv)

    sizes = export_all(
        data_dir=args.data_dir,
        output_dir=args.output_dir,
        barttorvik_cache_dir=args.barttorvik_cache,
        allow_barttorvik_network=args.allow_network,
        verify=args.verify,
    )
    total = sum(sizes.values())
    for name, sz in sorted(sizes.items()):
        print(f"{name}: {sz:,} bytes ({sz / 1024:.1f} KB)")
    print(f"Total: {total:,} bytes ({total / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
