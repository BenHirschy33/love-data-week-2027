"""BartTorvik NCAAW season-end reference fetcher, parser, and ESPN crosswalk."""

from __future__ import annotations

import csv
import io
import re
import urllib.error
import urllib.request
from pathlib import Path

import polars as pl

BARTTORVIK_URL_TEMPLATE = "https://barttorvik.com/{league}/{year}_team_results.csv"
SNAPSHOT_TYPE = "season_end_reference"

# Common BartTorvik -> ESPN normalized name aliases.
TEAM_NAME_ALIASES: dict[str, str] = {
    "uconn": "connecticut",
    "ole miss": "mississippi",
    "nc state": "north carolina state",
    "usc": "southern california",
    "miami fl": "miami",
    "saint marys": "saint marys ca",
    "st johns": "saint johns",
    "st bonaventure": "saint bonaventure",
    "st josephs": "saint josephs",
    "st thomas": "saint thomas",
    "loyola chicago": "loyola chicago",
    "loyola md": "loyola maryland",
    "umass": "massachusetts",
    "unlv": "unlv",
    "utep": "utep",
    "utsa": "utsa",
    "vcu": "vcu",
    "smu": "smu",
    "tcu": "tcu",
    "lsu": "lsu",
    "byu": "byu",
    "ucf": "ucf",
    "uab": "uab",
    "utah st": "utah state",
    "michigan st": "michigan state",
    "ohio st": "ohio state",
    "penn st": "penn state",
    "iowa st": "iowa state",
    "kansas st": "kansas state",
    "oklahoma st": "oklahoma state",
    "florida st": "florida state",
    "arizona st": "arizona state",
    "oregon st": "oregon state",
    "washington st": "washington state",
    "colorado st": "colorado state",
    "boise st": "boise state",
    "fresno st": "fresno state",
    "san diego st": "san diego state",
    "mississippi st": "mississippi state",
}


def normalize_team_name(name: str) -> str:
    """Normalize a team name for deterministic BartTorvik <-> ESPN matching."""
    cleaned = name.lower().strip()
    cleaned = cleaned.replace("&", " and ")
    cleaned = re.sub(r"['’.]", "", cleaned)
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned).strip()
    # Expand trailing "st" to "state" when not preceded by "saint"
    cleaned = re.sub(r"\bst$", "state", cleaned)
    cleaned = re.sub(r"^st\s+", "saint ", cleaned)
    return TEAM_NAME_ALIASES.get(cleaned, cleaned)


def _to_float(val: str | None) -> float | None:
    if val is None or val.strip() == "":
        return None
    try:
        return float(val)
    except ValueError:
        return None


def _to_int(val: str | None) -> int | None:
    if val is None or val.strip() == "":
        return None
    try:
        return int(float(val))
    except ValueError:
        return None


def parse_barttorvik_csv(csv_text: str, season: int) -> pl.DataFrame:
    """Parse raw BartTorvik `team_results.csv` text into a typed Polars DataFrame.

    Always attaches `snapshot_type = "season_end_reference"` so downstream
    walk-forward benchmarks never confuse season-end snapshots with pre-game data.
    """
    reader = csv.reader(io.StringIO(csv_text.strip()))
    rows = list(reader)
    if not rows:
        raise ValueError(f"Empty BartTorvik CSV for season {season}")

    raw_headers = rows[0]
    # BartTorvik CSVs contain duplicate `rank` columns; keep first occurrence index.
    col_idx: dict[str, int] = {}
    for i, h in enumerate(raw_headers):
        key = h.strip()
        if key not in col_idx:
            col_idx[key] = i

    required = ("team", "adjoe", "adjde", "barthag")
    missing = [c for c in required if c not in col_idx]
    if missing:
        raise ValueError(f"BartTorvik CSV missing required columns: {missing}")

    def _get(row: list[str], name: str) -> str | None:
        i = col_idx.get(name)
        if i is None or i >= len(row):
            return None
        return row[i]

    records: list[dict[str, object]] = []
    for row in rows[1:]:
        if not row or len(row) < 4:
            continue
        team_name = _get(row, "team")
        if not team_name:
            continue
        adj_o = _to_float(_get(row, "adjoe"))
        adj_d = _to_float(_get(row, "adjde"))
        records.append(
            {
                "season": int(season),
                "bt_rank": _to_int(_get(row, "rank")),
                "bt_team": team_name.strip(),
                "bt_team_norm": normalize_team_name(team_name),
                "bt_conf": (_get(row, "conf") or "").strip(),
                "bt_record": (_get(row, "record") or "").strip(),
                "bt_adj_o": adj_o,
                "bt_adj_d": adj_d,
                "bt_adj_em": (adj_o - adj_d) if (adj_o is not None and adj_d is not None) else None,
                "bt_barthag": _to_float(_get(row, "barthag")),
                "bt_sos": _to_float(_get(row, "sos")),
                "bt_wab": _to_float(_get(row, "WAB")),
                "bt_adj_t": _to_float(_get(row, "adjt")),
                "snapshot_type": SNAPSHOT_TYPE,
            }
        )

    return pl.DataFrame(records)


def fetch_barttorvik_season(
    season: int,
    cache_dir: str | Path | None = None,
    league: str = "ncaaw",
    force_refresh: bool = False,
    timeout: float = 15.0,
) -> pl.DataFrame:
    """Fetch or load cached BartTorvik season-end CSV for `season`."""
    cache_path: Path | None = None
    if cache_dir is not None:
        cache_root = Path(cache_dir)
        cache_root.mkdir(parents=True, exist_ok=True)
        cache_path = cache_root / f"barttorvik_{league}_{season}.csv"
        if cache_path.exists() and not force_refresh:
            return parse_barttorvik_csv(cache_path.read_text(encoding="utf-8"), season=season)

    url = BARTTORVIK_URL_TEMPLATE.format(league=league, year=season)
    req = urllib.request.Request(url, headers={"User-Agent": "love-data-week-2027/0.1"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            csv_text = resp.read().decode("utf-8")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise RuntimeError(
            f"Failed to fetch BartTorvik CSV from {url} and no local cache was found: {exc}"
        ) from exc

    if cache_path is not None:
        cache_path.write_text(csv_text, encoding="utf-8")

    return parse_barttorvik_csv(csv_text, season=season)


def build_barttorvik_crosswalk(
    bt_df: pl.DataFrame,
    teams_df: pl.DataFrame,
) -> pl.DataFrame:
    """Join BartTorvik season-end reference rows to ESPN `team_id`."""
    if bt_df.is_empty():
        return bt_df.with_columns(pl.lit(None, dtype=pl.Int64).alias("team_id"))

    # Build lookup from normalized ESPN team names to team_id.
    lookup_map: dict[str, int] = {}
    name_cols = [
        c for c in ("team", "short_name", "display_name", "nickname") if c in teams_df.columns
    ]
    for row in teams_df.select(["team_id", *name_cols]).iter_rows(named=True):
        tid = int(row["team_id"])
        for col in name_cols:
            val = row.get(col)
            if val:
                norm = normalize_team_name(str(val))
                lookup_map.setdefault(norm, tid)

    matched_ids = [lookup_map.get(norm) for norm in bt_df["bt_team_norm"].to_list()]
    return bt_df.with_columns(
        pl.Series("team_id", matched_ids, dtype=pl.Int64),
        pl.lit(SNAPSHOT_TYPE).alias("snapshot_type"),
    )
