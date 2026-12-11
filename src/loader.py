"""SportsDataverse-native DuckDB/Polars data loaders and box-score estimators."""

from __future__ import annotations

import json
from pathlib import Path

import duckdb
import polars as pl

from src.config import DEFAULT_CONFIG, LeagueConfig, resolve_data_dir

SUPPLEMENTAL_SEEDS_SCHEMA: dict[str, pl.DataType] = {
    "season": pl.Int64,
    "team_id": pl.Int64,
    "seed": pl.Int64,
    "region": pl.Utf8,
    "team_name": pl.Utf8,
}


def _parquet_path(data_dir: Path, filename: str) -> Path:
    path = data_dir / filename
    if not path.exists():
        raise FileNotFoundError(f"Required parquet file not found: {path}")
    return path


def _parquet_columns(path: Path) -> set[str]:
    """Return column names present in a Parquet file via DuckDB."""
    con = duckdb.connect(database=":memory:")
    try:
        escaped = str(path).replace("'", "''")
        rows = con.sql(f"DESCRIBE SELECT * FROM read_parquet('{escaped}')").fetchall()
        return {str(r[0]) for r in rows}
    finally:
        con.close()


def _read_parquet_duckdb(
    path: Path,
    columns: list[str] | None = None,
    where_clause: str | None = None,
) -> pl.DataFrame:
    """Read a Parquet file with DuckDB column projection and optional filter into Polars."""
    con = duckdb.connect(database=":memory:")
    try:
        col_sql = ", ".join(f'"{c}"' for c in columns) if columns else "*"
        escaped = str(path).replace("'", "''")
        sql = f"SELECT {col_sql} FROM read_parquet('{escaped}')"
        if where_clause:
            sql += f" WHERE {where_clause}"
        return pl.from_arrow(con.sql(sql).to_arrow_table())
    finally:
        con.close()


def _parse_game_date(df: pl.DataFrame, col: str = "game_date") -> pl.DataFrame:
    """Ensure `game_date` is a Polars `Date` column."""
    if col not in df.columns:
        raise ValueError(f"Missing required date column: {col}")
    dtype = df.schema[col]
    if dtype == pl.Date:
        return df
    if isinstance(dtype, pl.Datetime):
        return df.with_columns(pl.col(col).dt.date().alias(col))
    return df.with_columns(pl.col(col).cast(pl.Utf8).str.slice(0, 10).str.to_date("%Y-%m-%d"))


def load_teams(data_dir: str | Path | None = None) -> pl.DataFrame:
    """Load `teams.parquet` with clean team and conference metadata."""
    root = resolve_data_dir(data_dir)
    path = _parquet_path(root, "teams.parquet")
    cols = [
        "team_id",
        "abbreviation",
        "display_name",
        "short_name",
        "team",
        "mascot",
        "nickname",
        "conference_id",
        "conference_name",
        "conference_short_name",
        "logo",
    ]
    df = _read_parquet_duckdb(path, columns=cols)
    return df.unique(subset=["team_id"], keep="first").sort("team_id")


def load_rankings(data_dir: str | Path | None = None) -> pl.DataFrame:
    """Load `rankings.parquet`."""
    root = resolve_data_dir(data_dir)
    path = _parquet_path(root, "rankings.parquet")
    return _read_parquet_duckdb(path)


def load_games(
    data_dir: str | Path | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
    min_season: int | None = None,
    completed_only: bool = True,
) -> pl.DataFrame:
    """Load `games.parquet` sorted chronologically with clean `game_date`."""
    root = resolve_data_dir(data_dir)
    path = _parquet_path(root, "games.parquet")
    season_floor = config.min_box_season if min_season is None else min_season
    cols = [
        "game_id",
        "season",
        "season_type",
        "game_date",
        "neutral_site",
        "conference_competition",
        "tournament_id",
        "notes_headline",
        "status_type_completed",
        "home_id",
        "home_location",
        "home_display_name",
        "home_abbreviation",
        "home_conference_id",
        "home_score",
        "home_winner",
        "home_current_rank",
        "away_id",
        "away_location",
        "away_display_name",
        "away_abbreviation",
        "away_conference_id",
        "away_score",
        "away_winner",
        "away_current_rank",
    ]
    available = _parquet_columns(path)
    select_cols = [c for c in cols if c in available]
    where_parts = [f"season >= {int(season_floor)}"]
    if completed_only:
        where_parts.append("status_type_completed = TRUE")
    df = _read_parquet_duckdb(path, columns=select_cols, where_clause=" AND ".join(where_parts))
    if "notes_headline" not in df.columns:
        df = df.with_columns(pl.lit(None, dtype=pl.Utf8).alias("notes_headline"))
    df = _parse_game_date(df, "game_date")
    return (
        df.with_columns(
            pl.col("neutral_site").fill_null(False),
            pl.col("home_current_rank").fill_null(config.unranked_sentinel),
            pl.col("away_current_rank").fill_null(config.unranked_sentinel),
        )
        .unique(subset=["game_id"], keep="first")
        .sort(["season", "game_date", "game_id"])
    )


def load_supplemental_seeds(data_dir: str | Path | None = None) -> pl.DataFrame:
    """Load `data/raw/external/ncaaw_seeds_2017_2023.json` if present, else empty DataFrame."""
    try:
        root = resolve_data_dir(data_dir)
    except FileNotFoundError:
        return pl.DataFrame(schema=SUPPLEMENTAL_SEEDS_SCHEMA)

    seed_path = root / "external" / "ncaaw_seeds_2017_2023.json"
    if not seed_path.exists():
        return pl.DataFrame(schema=SUPPLEMENTAL_SEEDS_SCHEMA)

    raw = json.loads(seed_path.read_text(encoding="utf-8"))
    if not raw:
        return pl.DataFrame(schema=SUPPLEMENTAL_SEEDS_SCHEMA)
    return pl.DataFrame(raw, schema=SUPPLEMENTAL_SEEDS_SCHEMA)


def apply_supplemental_seeds(
    games_df: pl.DataFrame,
    seeds_df: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Populate `home_current_rank` / `away_current_rank` on 2017-2023 NCAA Tournament games."""
    if games_df.is_empty() or seeds_df.is_empty():
        return games_df

    seed_lookup = seeds_df.select(
        pl.col("season").cast(pl.Int64),
        pl.col("team_id").cast(pl.Int64),
        pl.col("seed").cast(pl.Float64),
    ).unique(subset=["season", "team_id"], keep="first")

    is_ncaa_tourney_2017_2023 = (
        pl.col("season").is_between(2017, 2023)
        & (pl.col("season_type") == config.postseason_type)
        & (pl.col("tournament_id") == config.ncaa_tournament_id)
    )

    home_seeds = seed_lookup.rename({"team_id": "home_id", "seed": "_home_seed"})
    away_seeds = seed_lookup.rename({"team_id": "away_id", "seed": "_away_seed"})

    return (
        games_df.join(home_seeds, on=["season", "home_id"], how="left")
        .join(away_seeds, on=["season", "away_id"], how="left")
        .with_columns(
            pl.when(is_ncaa_tourney_2017_2023 & pl.col("_home_seed").is_not_null())
            .then(pl.col("_home_seed"))
            .otherwise(pl.col("home_current_rank"))
            .alias("home_current_rank"),
            pl.when(is_ncaa_tourney_2017_2023 & pl.col("_away_seed").is_not_null())
            .then(pl.col("_away_seed"))
            .otherwise(pl.col("away_current_rank"))
            .alias("away_current_rank"),
        )
        .drop(["_home_seed", "_away_seed"])
    )


def compute_box_metrics(
    team_box: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Compute possessions and Four Factors from team-game box scores.

    Standard possession estimate:
        poss_raw = FGA - OREB + TOV + ft_weight * FTA
    When both teams in a `game_id` have valid `poss_raw`, `possessions` is
    averaged across both teams; otherwise it falls back to the team's own
    estimate (or opponent's if own is null).
    """
    ft_w = config.possession_ft_weight
    tov_col = (
        pl.coalesce([pl.col("total_turnovers"), pl.col("turnovers")])
        if "total_turnovers" in team_box.columns
        else pl.col("turnovers")
    )

    with_raw = team_box.with_columns(
        tov_col.cast(pl.Float64).alias("_tov"),
        pl.col("field_goals_attempted").cast(pl.Float64).alias("_fga"),
        pl.col("field_goals_made").cast(pl.Float64).alias("_fgm"),
        pl.col("three_point_field_goals_made").cast(pl.Float64).alias("_fg3m"),
        pl.col("offensive_rebounds").cast(pl.Float64).alias("_oreb"),
        pl.col("defensive_rebounds").cast(pl.Float64).alias("_dreb"),
        pl.col("free_throws_attempted").cast(pl.Float64).alias("_fta"),
        pl.col("team_score").cast(pl.Float64).alias("_pts"),
        pl.col("opponent_team_score").cast(pl.Float64).alias("_opp_pts"),
    ).with_columns(
        (pl.col("_fga") - pl.col("_oreb") + pl.col("_tov") + ft_w * pl.col("_fta")).alias(
            "possessions_raw"
        )
    )

    # Average possessions across both teams in the same game when available.
    game_poss = with_raw.group_by("game_id").agg(
        pl.col("possessions_raw")
        .filter(pl.col("possessions_raw").is_not_null() & (pl.col("possessions_raw") > 0))
        .mean()
        .alias("_game_poss_mean")
    )

    opp_stats = with_raw.select(
        pl.col("game_id"),
        pl.col("team_id").alias("opponent_team_id"),
        pl.col("_fga").alias("_opp_fga"),
        pl.col("_fgm").alias("_opp_fgm"),
        pl.col("_fg3m").alias("_opp_fg3m"),
        pl.col("_oreb").alias("_opp_oreb"),
        pl.col("_dreb").alias("_opp_dreb"),
        pl.col("_fta").alias("_opp_fta"),
        pl.col("_tov").alias("_opp_tov"),
    )

    joined = (
        with_raw.join(game_poss, on="game_id", how="left")
        .join(opp_stats, on=["game_id", "opponent_team_id"], how="left")
        .with_columns(
            pl.coalesce([pl.col("_game_poss_mean"), pl.col("possessions_raw")]).alias("possessions")
        )
        .with_columns(
            pl.when(pl.col("possessions") > 0)
            .then(100.0 * pl.col("_pts") / pl.col("possessions"))
            .otherwise(None)
            .alias("off_eff"),
            pl.when(pl.col("possessions") > 0)
            .then(100.0 * pl.col("_opp_pts") / pl.col("possessions"))
            .otherwise(None)
            .alias("def_eff"),
            pl.when(pl.col("_fga") > 0)
            .then((pl.col("_fgm") + 0.5 * pl.col("_fg3m")) / pl.col("_fga"))
            .otherwise(None)
            .alias("efg_off"),
            pl.when((pl.col("_fga") + ft_w * pl.col("_fta") + pl.col("_tov")) > 0)
            .then(pl.col("_tov") / (pl.col("_fga") + ft_w * pl.col("_fta") + pl.col("_tov")))
            .otherwise(None)
            .alias("tov_off"),
            pl.when((pl.col("_oreb") + pl.col("_opp_dreb")) > 0)
            .then(pl.col("_oreb") / (pl.col("_oreb") + pl.col("_opp_dreb")))
            .otherwise(None)
            .alias("orb_off"),
            pl.when(pl.col("_fga") > 0)
            .then(pl.col("_fta") / pl.col("_fga"))
            .otherwise(None)
            .alias("ftr_off"),
            pl.when(pl.col("_opp_fga") > 0)
            .then((pl.col("_opp_fgm") + 0.5 * pl.col("_opp_fg3m")) / pl.col("_opp_fga"))
            .otherwise(None)
            .alias("efg_def"),
            pl.when((pl.col("_opp_fga") + ft_w * pl.col("_opp_fta") + pl.col("_opp_tov")) > 0)
            .then(
                pl.col("_opp_tov")
                / (pl.col("_opp_fga") + ft_w * pl.col("_opp_fta") + pl.col("_opp_tov"))
            )
            .otherwise(None)
            .alias("tov_def"),
        )
        .drop(
            [
                "_tov",
                "_fga",
                "_fgm",
                "_fg3m",
                "_oreb",
                "_dreb",
                "_fta",
                "_pts",
                "_opp_pts",
                "_game_poss_mean",
                "_opp_fga",
                "_opp_fgm",
                "_opp_fg3m",
                "_opp_oreb",
                "_opp_dreb",
                "_opp_fta",
                "_opp_tov",
            ]
        )
    )
    return joined


def load_team_box(
    data_dir: str | Path | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
    min_season: int | None = None,
    games_df: pl.DataFrame | None = None,
) -> pl.DataFrame:
    """Load `team_box.parquet`, join `neutral_site`, and compute possessions + Four Factors."""
    root = resolve_data_dir(data_dir)
    path = _parquet_path(root, "team_box.parquet")
    season_floor = config.min_box_season if min_season is None else min_season
    cols = [
        "game_id",
        "season",
        "season_type",
        "game_date",
        "team_id",
        "team_display_name",
        "team_home_away",
        "team_score",
        "team_winner",
        "field_goals_made",
        "field_goals_attempted",
        "three_point_field_goals_made",
        "three_point_field_goals_attempted",
        "free_throws_made",
        "free_throws_attempted",
        "offensive_rebounds",
        "defensive_rebounds",
        "total_rebounds",
        "turnovers",
        "total_turnovers",
        "assists",
        "steals",
        "blocks",
        "fouls",
        "opponent_team_id",
        "opponent_team_score",
    ]
    df = _read_parquet_duckdb(
        path,
        columns=cols,
        where_clause=f"season >= {int(season_floor)}",
    )
    df = _parse_game_date(df, "game_date")

    if games_df is None:
        games_df = load_games(root, config=config, min_season=season_floor, completed_only=False)
    neutral_lookup = games_df.select(["game_id", "neutral_site"]).unique(subset=["game_id"])
    df = df.join(neutral_lookup, on="game_id", how="left").with_columns(
        pl.col("neutral_site").fill_null(False)
    )

    df = compute_box_metrics(df, config=config)
    return df.sort(["season", "game_date", "game_id", "team_id"])


def load_game_box(
    data_dir: str | Path | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
    min_season: int | None = None,
) -> pl.DataFrame:
    """Load `game_box.parquet` strictly filtering `did_not_play == False`."""
    root = resolve_data_dir(data_dir)
    path = _parquet_path(root, "game_box.parquet")
    season_floor = config.min_box_season if min_season is None else min_season
    cols = [
        "game_id",
        "season",
        "season_type",
        "game_date",
        "athlete_id",
        "athlete_display_name",
        "team_id",
        "minutes",
        "points",
        "field_goals_made",
        "field_goals_attempted",
        "three_point_field_goals_made",
        "three_point_field_goals_attempted",
        "free_throws_made",
        "free_throws_attempted",
        "offensive_rebounds",
        "defensive_rebounds",
        "rebounds",
        "assists",
        "steals",
        "blocks",
        "turnovers",
        "fouls",
        "starter",
        "did_not_play",
        "home_away",
        "team_score",
        "opponent_team_id",
        "opponent_team_score",
    ]
    df = _read_parquet_duckdb(
        path,
        columns=cols,
        where_clause=f"season >= {int(season_floor)} AND did_not_play = FALSE",
    )
    df = _parse_game_date(df, "game_date")
    return df.sort(["season", "game_date", "game_id", "team_id", "athlete_id"])
