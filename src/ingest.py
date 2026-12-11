"""Reproducible data ingestion, supplemental seed fetcher, and dataset verification CLI."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from src.barttorvik import fetch_barttorvik_season
from src.config import DEFAULT_CONFIG, LeagueConfig

REQUIRED_CORE_PARQUETS: tuple[str, ...] = (
    "games.parquet",
    "team_box.parquet",
    "game_box.parquet",
    "teams.parquet",
    "rankings.parquet",
)

UOFI_BOX_URL = "https://uofi.app.box.com/s/vhbl9evt5aoqyiduq4pkgehm5on9cuaq"
SDV_RELEASES_URL = "https://github.com/sportsdataverse/sportsdataverse-data/releases"
SDV_RELEASE_ASSETS: tuple[tuple[str, str], ...] = (
    ("espn_womens_college_basketball_schedules", "games.parquet"),
    ("espn_womens_college_basketball_team_boxscores", "team_box.parquet"),
    ("espn_womens_college_basketball_player_boxscores", "game_box.parquet"),
)

ESPN_SCOREBOARD_URL = (
    "https://site.api.espn.com/apis/site/v2/sports/basketball/"
    "womens-college-basketball/scoreboard?dates={date_str}&groups=100&limit=100"
)

# First Four & First Round dates (YYYYMMDD) for NCAAW Tournaments 2017-2023 (2020 cancelled).
NCAAW_TOURNAMENT_SEED_DATES: dict[int, tuple[str, ...]] = {
    2017: ("20170317", "20170318"),
    2018: ("20180316", "20180317"),
    2019: ("20190322", "20190323"),
    2021: ("20210321", "20210322"),
    2022: ("20220316", "20220317", "20220318", "20220319"),
    2023: ("20230315", "20230316", "20230317", "20230318"),
}

EXPECTED_SEED_COUNTS: dict[int, int] = {
    2017: 64,
    2018: 64,
    2019: 64,
    2021: 64,
    2022: 68,
    2023: 68,
}

SEED_OUTPUT_FILENAME = "ncaaw_seeds_2017_2023.json"


def resolve_ingest_data_dir(data_dir: str | Path | None = None) -> Path:
    """Resolve `data/raw` directory, creating it if needed for ingestion."""
    raw = data_dir if data_dir is not None else os.environ.get("DATA_DIR", "data/raw")
    path = Path(raw).expanduser().resolve()
    path.mkdir(parents=True, exist_ok=True)
    return path


def verify_core_parquets(data_dir: Path) -> list[str]:
    """Return list of missing required core parquet filenames in `data_dir`."""
    return [name for name in REQUIRED_CORE_PARQUETS if not (data_dir / name).exists()]


def print_missing_parquet_instructions(missing: list[str], data_dir: Path) -> None:
    """Print explicit stderr instructions for obtaining missing core parquet files."""
    if not missing:
        return
    print(
        f"Missing required core parquet files in {data_dir}: {', '.join(missing)}\n"
        f"Download the official dataset from UofI Box:\n"
        f"  {UOFI_BOX_URL}\n"
        f"Or use the permanent public SportsDataverse mirror (--fetch-sdv):\n"
        f"  {SDV_RELEASES_URL}\n"
        f"  Releases: espn_womens_college_basketball_schedules, "
        f"espn_womens_college_basketball_team_boxscores, "
        f"espn_womens_college_basketball_player_boxscores",
        file=sys.stderr,
    )


def _http_get_json(url: str, timeout: float = 20.0) -> dict[str, Any]:
    """Fetch JSON payload from a URL with a standard User-Agent."""
    req = urllib.request.Request(url, headers={"User-Agent": "love-data-week-2027/0.2"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (
        urllib.error.URLError,
        TimeoutError,
        OSError,
        json.JSONDecodeError,
        UnicodeDecodeError,
    ) as exc:
        raise RuntimeError(f"Failed to fetch JSON from {url}: {exc}") from exc


def extract_region_from_headline(headline: str | None) -> str:
    """Extract tournament region name from ESPN `notes[0].headline`."""
    if not headline:
        return ""
    parts = [p.strip() for p in headline.split(" - ") if p.strip()]
    for part in parts:
        if re.search(r"\bRegion(?:al)?\b", part, flags=re.IGNORECASE):
            return part
    if len(parts) >= 2:
        return parts[1]
    return headline.strip()


def parse_scoreboard_seeds(payload: dict[str, Any], season: int) -> list[dict[str, Any]]:
    """Extract `(season, team_id, seed, region, team_name)` records from an ESPN scoreboard."""
    records: list[dict[str, Any]] = []
    for event in payload.get("events", []):
        for comp in event.get("competitions", []):
            notes = comp.get("notes") or []
            headline = notes[0].get("headline") if notes and isinstance(notes[0], dict) else None
            region = extract_region_from_headline(headline)
            for competitor in comp.get("competitors", []):
                team = competitor.get("team") or {}
                raw_tid = team.get("id")
                curated = competitor.get("curatedRank") or {}
                raw_seed = curated.get("current")
                if raw_tid is None or raw_seed is None:
                    continue
                try:
                    team_id = int(raw_tid)
                    seed = int(raw_seed)
                except (TypeError, ValueError):
                    continue
                if not (1 <= seed <= 16):
                    continue
                team_name = str(
                    team.get("displayName")
                    or team.get("shortDisplayName")
                    or team.get("location")
                    or ""
                ).strip()
                records.append(
                    {
                        "season": int(season),
                        "team_id": team_id,
                        "seed": seed,
                        "region": region,
                        "team_name": team_name,
                    }
                )
    return records


def verify_seed_counts(records: list[dict[str, Any]]) -> dict[int, int]:
    """Verify exact tournament seed counts per season (64 for 2017-2021, 68 for 2022-2023)."""
    by_season: dict[int, set[int]] = {}
    for row in records:
        s = int(row["season"])
        by_season.setdefault(s, set()).add(int(row["team_id"]))

    counts: dict[int, int] = {}
    errors: list[str] = []
    for season, expected in EXPECTED_SEED_COUNTS.items():
        actual = len(by_season.get(season, set()))
        counts[season] = actual
        if actual != expected:
            errors.append(f"Season {season}: expected {expected} seeded teams, found {actual}")

    if errors:
        raise ValueError("Seed verification failed:\n  " + "\n  ".join(errors))
    return counts


def fetch_ncaaw_seeds(
    data_dir: Path,
    timeout: float = 20.0,
) -> tuple[Path, list[dict[str, Any]]]:
    """Fetch 2017-2023 NCAAW tournament seeds from ESPN scoreboard API and cache as JSON."""
    deduped: dict[tuple[int, int], dict[str, Any]] = {}
    for season, dates in NCAAW_TOURNAMENT_SEED_DATES.items():
        for date_str in dates:
            url = ESPN_SCOREBOARD_URL.format(date_str=date_str)
            payload = _http_get_json(url, timeout=timeout)
            for rec in parse_scoreboard_seeds(payload, season=season):
                key = (rec["season"], rec["team_id"])
                existing = deduped.get(key)
                if existing is None:
                    deduped[key] = rec
                elif not existing["region"] and rec["region"]:
                    deduped[key] = rec

    records = sorted(deduped.values(), key=lambda r: (r["season"], r["seed"], r["team_id"]))
    external_dir = data_dir / "external"
    external_dir.mkdir(parents=True, exist_ok=True)
    out_path = external_dir / SEED_OUTPUT_FILENAME
    out_path.write_text(json.dumps(records, indent=2) + "\n", encoding="utf-8")
    return out_path, records


def fetch_barttorvik_eval_seasons(
    data_dir: Path,
    config: LeagueConfig = DEFAULT_CONFIG,
    force_refresh: bool = False,
) -> list[Path]:
    """Cache 2024-2026 BartTorvik CSVs under `data/raw/external/barttorvik/`."""
    cache_dir = data_dir / "external" / "barttorvik"
    cache_dir.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    for season in config.eval_seasons:
        fetch_barttorvik_season(
            season=season,
            cache_dir=cache_dir,
            league=config.league_name,
            force_refresh=force_refresh,
        )
        written.append(cache_dir / f"barttorvik_{config.league_name}_{season}.csv")
    return written


def fetch_sdv_mirror(data_dir: Path, timeout: float = 60.0) -> list[Path]:
    """Download SportsDataverse NCAAW release parquets from GitHub Releases mirror."""
    downloaded: list[Path] = []
    for tag, target_name in SDV_RELEASE_ASSETS:
        api_url = (
            f"https://api.github.com/repos/sportsdataverse/sportsdataverse-data/releases/tags/{tag}"
        )
        release = _http_get_json(api_url, timeout=timeout)
        assets = release.get("assets") or []
        parquet_assets = [a for a in assets if str(a.get("name", "")).endswith(".parquet")]
        if not parquet_assets:
            raise RuntimeError(
                f"No .parquet assets found in SportsDataverse release '{tag}' at {SDV_RELEASES_URL}"
            )
        # Prefer combined/all-season asset if present, else first matching parquet.
        asset = sorted(parquet_assets, key=lambda a: len(str(a.get("name", ""))))[0]
        dl_url = str(asset["browser_download_url"])
        out_path = data_dir / target_name
        tmp_path = data_dir / f".{target_name}.tmp"
        req = urllib.request.Request(dl_url, headers={"User-Agent": "love-data-week-2027/0.2"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp, tmp_path.open("wb") as fh:
                shutil.copyfileobj(resp, fh)
            tmp_path.replace(out_path)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            tmp_path.unlink(missing_ok=True)
            raise RuntimeError(f"Failed to download {dl_url}: {exc}") from exc
        downloaded.append(out_path)
    return downloaded


def build_arg_parser() -> argparse.ArgumentParser:
    """Create CLI argument parser for `python -m src.ingest`."""
    parser = argparse.ArgumentParser(
        description="Verify core NCAAW parquets and fetch seeds / BartTorvik / SDV data."
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Path to raw data directory (defaults to DATA_DIR or data/raw).",
    )
    parser.add_argument(
        "--fetch-seeds",
        action="store_true",
        help="Fetch 2017-2023 NCAAW tournament seeds from ESPN scoreboard API.",
    )
    parser.add_argument(
        "--fetch-barttorvik",
        action="store_true",
        help="Cache 2024-2026 BartTorvik CSVs under data/raw/external/barttorvik/.",
    )
    parser.add_argument(
        "--fetch-sdv",
        action="store_true",
        help="Download SportsDataverse NCAAW parquet datasets from GitHub releases.",
    )
    parser.add_argument(
        "--verify",
        action="store_true",
        help="Verify core parquet presence and/or supplemental seed coverage.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for `src.ingest`."""
    args = build_arg_parser().parse_args(argv)
    data_dir = resolve_ingest_data_dir(args.data_dir)

    if args.fetch_sdv:
        downloaded = fetch_sdv_mirror(data_dir)
        print(f"Downloaded {len(downloaded)} SportsDataverse dataset(s) into {data_dir}")

    missing = verify_core_parquets(data_dir)
    if missing:
        print_missing_parquet_instructions(missing, data_dir)

    if args.fetch_seeds:
        out_path, records = fetch_ncaaw_seeds(data_dir)
        counts = verify_seed_counts(records)
        summary = ", ".join(f"{s}: {c}" for s, c in sorted(counts.items()))
        print(f"Wrote {len(records)} seed records to {out_path} ({summary})")
    elif args.verify:
        seed_path = data_dir / "external" / SEED_OUTPUT_FILENAME
        if seed_path.exists():
            records = json.loads(seed_path.read_text(encoding="utf-8"))
            counts = verify_seed_counts(records)
            summary = ", ".join(f"{s}: {c}" for s, c in sorted(counts.items()))
            print(f"Verified supplemental seeds in {seed_path} ({summary})")

    if args.fetch_barttorvik:
        paths = fetch_barttorvik_eval_seasons(data_dir)
        print(f"Cached {len(paths)} BartTorvik CSV(s) under {data_dir / 'external' / 'barttorvik'}")

    if args.verify and not args.fetch_seeds and not args.fetch_barttorvik and missing:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
