"""Strictly walk-forward (pre-game only) player roster concentration & net eff volatility."""

from __future__ import annotations

import math

import numpy as np
import polars as pl


def compute_rolling_net_eff_std(team_box: pl.DataFrame) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) rolling std of net efficiency.

    Returns one row per `(season, team_id, game_date)` with `net_eff_std`
    (null when fewer than 2 prior games exist in that season).
    """
    if team_box.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "net_eff_std": pl.Float64,
            }
        )

    valid = (
        team_box.filter(
            pl.col("off_eff").is_not_null()
            & pl.col("def_eff").is_not_null()
            & pl.col("off_eff").is_finite()
            & pl.col("def_eff").is_finite()
        )
        .with_columns((pl.col("off_eff") - pl.col("def_eff")).alias("_net_eff"))
        .group_by(["season", "team_id", "game_date"])
        .agg(
            pl.len().cast(pl.Int64).alias("_n"),
            pl.col("_net_eff").sum().alias("_sum_x"),
            (pl.col("_net_eff") ** 2).sum().alias("_sum_x2"),
        )
        .sort(["season", "team_id", "game_date"])
    )

    with_prior = valid.with_columns(
        (pl.col("_n").cum_sum().over(["season", "team_id"]) - pl.col("_n")).alias("_n_prior"),
        (pl.col("_sum_x").cum_sum().over(["season", "team_id"]) - pl.col("_sum_x")).alias(
            "_sx_prior"
        ),
        (pl.col("_sum_x2").cum_sum().over(["season", "team_id"]) - pl.col("_sum_x2")).alias(
            "_sx2_prior"
        ),
    )

    return with_prior.with_columns(
        pl.when(pl.col("_n_prior") >= 2)
        .then(
            (
                (pl.col("_sx2_prior") - (pl.col("_sx_prior") ** 2) / pl.col("_n_prior"))
                / (pl.col("_n_prior") - 1)
            )
            .clip(lower_bound=0.0)
            .sqrt()
        )
        .otherwise(None)
        .alias("net_eff_std")
    ).select(["season", "team_id", "game_date", "net_eff_std"])


def compute_walkforward_roster_features(
    game_box: pl.DataFrame,
    team_box: pl.DataFrame | None = None,
) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) roster concentration features.

    Filters `did_not_play == False` defensively and aggregates player points
    strictly prior to `game_date` within each `(season, team_id)`.

    Columns returned:
        `season`, `team_id`, `game_date`, `top1_scoring_share`,
        `top2_scoring_share`, `scoring_hhi`, `bench_points_share`,
        and (if `team_box` is provided) `net_eff_std`.
    """
    empty_schema: dict[str, pl.DataType] = {
        "season": pl.Int64,
        "team_id": pl.Int64,
        "game_date": pl.Date,
        "top1_scoring_share": pl.Float64,
        "top2_scoring_share": pl.Float64,
        "scoring_hhi": pl.Float64,
        "bench_points_share": pl.Float64,
    }
    if team_box is not None:
        empty_schema["net_eff_std"] = pl.Float64

    if game_box.is_empty():
        return pl.DataFrame(schema=empty_schema)

    active = game_box.filter(pl.col("did_not_play") == False)  # noqa: E712
    if active.is_empty():
        return pl.DataFrame(schema=empty_schema)

    # Aggregate to unique (season, team_id, game_date, athlete_id) so same-day
    # entries are combined and cannot leak across players on the same date.
    starter_expr = (
        pl.col("starter").fill_null(False).any() if "starter" in active.columns else pl.lit(False)
    )
    daily_player = (
        active.with_columns(pl.col("points").fill_null(0).cast(pl.Float64).alias("_pts"))
        .group_by(["season", "team_id", "game_date", "athlete_id"])
        .agg(
            pl.col("_pts").sum().alias("pts"),
            starter_expr.alias("is_starter"),
        )
        .sort(["season", "team_id", "game_date", "athlete_id"])
    )

    seasons = daily_player["season"].to_list()
    teams = daily_player["team_id"].to_list()
    dates = daily_player["game_date"].to_list()
    athletes = daily_player["athlete_id"].to_list()
    pts_arr = daily_player["pts"].to_numpy()
    starter_arr = daily_player["is_starter"].to_numpy()

    n_rows = len(seasons)
    out_records: list[dict[str, object]] = []

    idx = 0
    while idx < n_rows:
        cur_season = seasons[idx]
        cur_team = teams[idx]
        athlete_cum: dict[int, float] = {}
        total_cum = 0.0
        bench_cum = 0.0
        any_starter = False

        while idx < n_rows and seasons[idx] == cur_season and teams[idx] == cur_team:
            cur_date = dates[idx]

            # 1. Record strictly pre-game features BEFORE adding cur_date's points.
            if total_cum > 0.0:
                vals = np.fromiter(athlete_cum.values(), dtype=np.float64)
                vals.sort()
                vals = vals[::-1]
                shares = vals / total_cum
                top1 = float(shares[0])
                top2 = float(shares[:2].sum())
                hhi = float(np.sum(shares**2))
                if any_starter:
                    bench_share = float(bench_cum / total_cum)
                else:
                    bench_share = float(shares[5:].sum()) if len(shares) > 5 else 0.0
            else:
                top1 = math.nan
                top2 = math.nan
                hhi = math.nan
                bench_share = math.nan

            out_records.append(
                {
                    "season": int(cur_season),
                    "team_id": int(cur_team),
                    "game_date": cur_date,
                    "top1_scoring_share": None if math.isnan(top1) else top1,
                    "top2_scoring_share": None if math.isnan(top2) else top2,
                    "scoring_hhi": None if math.isnan(hhi) else hhi,
                    "bench_points_share": None if math.isnan(bench_share) else bench_share,
                }
            )

            # 2. Accumulate cur_date's points AFTER recording.
            while (
                idx < n_rows
                and seasons[idx] == cur_season
                and teams[idx] == cur_team
                and dates[idx] == cur_date
            ):
                aid = int(athletes[idx])
                p = float(pts_arr[idx])
                is_st = bool(starter_arr[idx])
                athlete_cum[aid] = athlete_cum.get(aid, 0.0) + p
                total_cum += p
                if is_st:
                    any_starter = True
                else:
                    bench_cum += p
                idx += 1

    roster_df = pl.DataFrame(
        out_records, schema={k: v for k, v in empty_schema.items() if k != "net_eff_std"}
    )
    if team_box is not None:
        net_std_df = compute_rolling_net_eff_std(team_box)
        roster_df = roster_df.join(net_std_df, on=["season", "team_id", "game_date"], how="left")

    return roster_df.sort(["season", "team_id", "game_date"])
