"""Strictly pre-game (game_date < t) Group B & Group C signal builders."""

from __future__ import annotations

from collections import deque

import polars as pl

from src.config import DEFAULT_CONFIG, LeagueConfig

GROUP_B_SIGNAL_KEYS: tuple[str, ...] = (
    "win_pct",
    "off_eff",
    "def_eff",
    "efg_margin",
    "turnover_margin",
    "reb_ftr_edge",
)

GROUP_C_SIGNAL_KEYS: tuple[str, ...] = (
    "sos",
    "road_neutral_win_pct",
    "clutch_win_pct",
    "march_pedigree",
    "momentum_last10",
    "consistency",
    "bench_depth",
    "star_reliance",
    "homegrown_returning",
    "transfer_experience",
)

ALL_SIGNAL_KEYS: tuple[str, ...] = GROUP_B_SIGNAL_KEYS + GROUP_C_SIGNAL_KEYS

SIGNAL_FALLBACKS: dict[str, float] = {
    "win_pct": 0.5,
    "off_eff": 95.0,
    "def_eff": -95.0,
    "efg_margin": 0.0,
    "turnover_margin": 0.0,
    "reb_ftr_edge": (0.30 + 0.70 + 0.30) / 3.0,
    "sos": 0.0,
    "road_neutral_win_pct": 0.5,
    "clutch_win_pct": 0.5,
    "march_pedigree": 0.0,
    "momentum_last10": 0.0,
    "consistency": -15.0,
    "bench_depth": 0.25,
    "star_reliance": 0.25,
    "homegrown_returning": 0.5,
    "transfer_experience": 0.0,
}

SIGNAL_SPECS: tuple[dict[str, str], ...] = (
    {
        "key": "win_pct",
        "label": "Win Percentage",
        "group": "B",
        "description": "Strictly pre-game season win percentage.",
    },
    {
        "key": "off_eff",
        "label": "Offensive Efficiency",
        "group": "B",
        "description": "Walk-forward Ridge SOS-adjusted offensive efficiency (AdjO).",
    },
    {
        "key": "def_eff",
        "label": "Defensive Efficiency",
        "group": "B",
        "description": "Inverted walk-forward Ridge SOS-adjusted defensive efficiency (-AdjD).",
    },
    {
        "key": "efg_margin",
        "label": "eFG% Margin",
        "group": "B",
        "description": "Pre-game offensive eFG% minus defensive eFG% allowed.",
    },
    {
        "key": "turnover_margin",
        "label": "Turnover Margin",
        "group": "B",
        "description": "Pre-game opponent turnover rate forced minus own turnover rate.",
    },
    {
        "key": "reb_ftr_edge",
        "label": "Rebound & FTR Edge",
        "group": "B",
        "description": (
            "Composite of pre-game offensive rebound rate, defensive rebound rate, and FTR."
        ),
    },
    {
        "key": "sos",
        "label": "Strength of Schedule",
        "group": "C",
        "description": "Walk-forward opponent-adjusted schedule strength.",
    },
    {
        "key": "road_neutral_win_pct",
        "label": "Road/Neutral Win%",
        "group": "C",
        "description": (
            "Bayesian-shrunk (+2 at 0.50) pre-game road and neutral-site win percentage."
        ),
    },
    {
        "key": "clutch_win_pct",
        "label": "Clutch Win%",
        "group": "C",
        "description": (
            "Bayesian-shrunk (+3 at 0.50) pre-game win% in games decided by <= 6 points."
        ),
    },
    {
        "key": "march_pedigree",
        "label": "March Pedigree",
        "group": "C",
        "description": "Prior 3 seasons [S-3, S-1] NCAA Tournament wins (strictly < S).",
    },
    {
        "key": "momentum_last10",
        "label": "Last-10 Momentum",
        "group": "C",
        "description": "Rolling last-10 net efficiency minus season-to-date baseline (< t).",
    },
    {
        "key": "consistency",
        "label": "Game-to-Game Consistency",
        "group": "C",
        "description": (
            "Inverted pre-game rolling net efficiency standard deviation (-net_eff_std)."
        ),
    },
    {
        "key": "bench_depth",
        "label": "Bench Scoring Depth",
        "group": "C",
        "description": "Pre-game share of team points scored by non-starters.",
    },
    {
        "key": "star_reliance",
        "label": "Star Reliance",
        "group": "C",
        "description": "Pre-game share of team points scored by the top scorer.",
    },
    {
        "key": "homegrown_returning",
        "label": "Homegrown Returning Core",
        "group": "C",
        "description": "Pre-game share of team points from returning players.",
    },
    {
        "key": "transfer_experience",
        "label": "Transfer Experience",
        "group": "C",
        "description": "Pre-game share of team points from D1 transfers.",
    },
)


def _empty_signals_df() -> pl.DataFrame:
    schema: dict[str, pl.DataType] = {
        "season": pl.Int64,
        "team_id": pl.Int64,
        "game_date": pl.Date,
    }
    for key in ALL_SIGNAL_KEYS:
        schema[key] = pl.Float64
    return pl.DataFrame(schema=schema)


def _finite_expr(col_name: str, fallback: float) -> pl.Expr:
    col = pl.col(col_name).cast(pl.Float64)
    return (
        pl.when(col.is_not_null() & col.is_finite())
        .then(col)
        .otherwise(pl.lit(float(fallback)))
        .alias(col_name)
    )


def compute_march_pedigree(
    games: pl.DataFrame,
    team_seasons: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Compute prior 3 seasons [S-3, S-1] NCAA Tournament wins per `(season, team_id)`."""
    if team_seasons.is_empty():
        return pl.DataFrame(
            schema={"season": pl.Int64, "team_id": pl.Int64, "march_pedigree": pl.Float64}
        )

    pairs = team_seasons.select(
        pl.col("season").cast(pl.Int64),
        pl.col("team_id").cast(pl.Int64),
    ).unique()

    if games.is_empty():
        return pairs.with_columns(pl.lit(0.0).alias("march_pedigree"))

    ncaa_wins = games.filter(
        (pl.col("season_type") == config.postseason_type)
        & (pl.col("tournament_id") == config.ncaa_tournament_id)
        & pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    )
    if ncaa_wins.is_empty():
        return pairs.with_columns(pl.lit(0.0).alias("march_pedigree"))

    winners = (
        ncaa_wins.with_columns(
            pl.when(pl.col("home_score") > pl.col("away_score"))
            .then(pl.col("home_id"))
            .otherwise(pl.col("away_id"))
            .cast(pl.Int64)
            .alias("team_id")
        )
        .group_by([pl.col("season").cast(pl.Int64).alias("win_season"), "team_id"])
        .agg(pl.len().cast(pl.Float64).alias("_twins"))
    )

    pedigree = (
        pairs.join(winners, on="team_id", how="left")
        .with_columns(
            pl.when(
                pl.col("win_season").is_not_null()
                & (pl.col("win_season") >= (pl.col("season") - 3))
                & (pl.col("win_season") <= (pl.col("season") - 1))
            )
            .then(pl.col("_twins"))
            .otherwise(0.0)
            .alias("_elig_wins")
        )
        .group_by(["season", "team_id"])
        .agg(pl.col("_elig_wins").sum().cast(pl.Float64).alias("march_pedigree"))
    )
    return pedigree


def compute_walkforward_game_context_signals(
    games: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) win_pct, road/neutral, clutch, and pedigree."""
    schema: dict[str, pl.DataType] = {
        "season": pl.Int64,
        "team_id": pl.Int64,
        "game_date": pl.Date,
        "win_pct": pl.Float64,
        "road_neutral_win_pct": pl.Float64,
        "clutch_win_pct": pl.Float64,
        "march_pedigree": pl.Float64,
    }
    if games.is_empty():
        return pl.DataFrame(schema=schema)

    neutral_col = (
        pl.col("neutral_site").fill_null(False).cast(pl.Boolean)
        if "neutral_site" in games.columns
        else pl.lit(False)
    )
    g = games.with_columns(neutral_col.alias("_neutral"))

    decided = (
        pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    )
    margin = (pl.col("home_score") - pl.col("away_score")).abs()
    is_clutch = decided & (margin <= 6)

    home_rows = g.select(
        pl.col("season").cast(pl.Int64),
        pl.col("home_id").cast(pl.Int64).alias("team_id"),
        pl.col("game_date"),
        decided.cast(pl.Int64).alias("_decided"),
        (decided & (pl.col("home_score") > pl.col("away_score"))).cast(pl.Int64).alias("_win"),
        (decided & pl.col("_neutral")).cast(pl.Int64).alias("_rn_g"),
        (decided & pl.col("_neutral") & (pl.col("home_score") > pl.col("away_score")))
        .cast(pl.Int64)
        .alias("_rn_w"),
        is_clutch.cast(pl.Int64).alias("_cl_g"),
        (is_clutch & (pl.col("home_score") > pl.col("away_score"))).cast(pl.Int64).alias("_cl_w"),
    )
    away_rows = g.select(
        pl.col("season").cast(pl.Int64),
        pl.col("away_id").cast(pl.Int64).alias("team_id"),
        pl.col("game_date"),
        decided.cast(pl.Int64).alias("_decided"),
        (decided & (pl.col("away_score") > pl.col("home_score"))).cast(pl.Int64).alias("_win"),
        decided.cast(pl.Int64).alias("_rn_g"),
        (decided & (pl.col("away_score") > pl.col("home_score"))).cast(pl.Int64).alias("_rn_w"),
        is_clutch.cast(pl.Int64).alias("_cl_g"),
        (is_clutch & (pl.col("away_score") > pl.col("home_score"))).cast(pl.Int64).alias("_cl_w"),
    )

    daily = (
        pl.concat([home_rows, away_rows])
        .group_by(["season", "team_id", "game_date"])
        .agg(
            pl.col("_decided").sum().alias("_g"),
            pl.col("_win").sum().alias("_w"),
            pl.col("_rn_g").sum().alias("_rn_g"),
            pl.col("_rn_w").sum().alias("_rn_w"),
            pl.col("_cl_g").sum().alias("_cl_g"),
            pl.col("_cl_w").sum().alias("_cl_w"),
        )
        .sort(["season", "team_id", "game_date"])
    )

    prior = daily.with_columns(
        (pl.col("_g").cum_sum().over(["season", "team_id"]) - pl.col("_g")).alias("_g_p"),
        (pl.col("_w").cum_sum().over(["season", "team_id"]) - pl.col("_w")).alias("_w_p"),
        (pl.col("_rn_g").cum_sum().over(["season", "team_id"]) - pl.col("_rn_g")).alias("_rn_g_p"),
        (pl.col("_rn_w").cum_sum().over(["season", "team_id"]) - pl.col("_rn_w")).alias("_rn_w_p"),
        (pl.col("_cl_g").cum_sum().over(["season", "team_id"]) - pl.col("_cl_g")).alias("_cl_g_p"),
        (pl.col("_cl_w").cum_sum().over(["season", "team_id"]) - pl.col("_cl_w")).alias("_cl_w_p"),
    ).with_columns(
        pl.when(pl.col("_g_p") > 0)
        .then(pl.col("_w_p").cast(pl.Float64) / pl.col("_g_p").cast(pl.Float64))
        .otherwise(SIGNAL_FALLBACKS["win_pct"])
        .alias("win_pct"),
        ((pl.col("_rn_w_p").cast(pl.Float64) + 1.0) / (pl.col("_rn_g_p").cast(pl.Float64) + 2.0))
        .cast(pl.Float64)
        .alias("road_neutral_win_pct"),
        ((pl.col("_cl_w_p").cast(pl.Float64) + 1.5) / (pl.col("_cl_g_p").cast(pl.Float64) + 3.0))
        .cast(pl.Float64)
        .alias("clutch_win_pct"),
    )

    pedigree = compute_march_pedigree(
        games,
        prior.select(["season", "team_id"]).unique(),
        config=config,
    )

    return prior.join(pedigree, on=["season", "team_id"], how="left").select(list(schema.keys()))


def compute_walkforward_box_signals(team_box: pl.DataFrame) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) `drb_pct` and `momentum_last10`."""
    schema: dict[str, pl.DataType] = {
        "season": pl.Int64,
        "team_id": pl.Int64,
        "game_date": pl.Date,
        "drb_pct": pl.Float64,
        "momentum_last10": pl.Float64,
    }
    if team_box.is_empty():
        return pl.DataFrame(schema=schema)

    opp_oreb = team_box.select(
        pl.col("game_id"),
        pl.col("team_id").alias("opponent_team_id"),
        pl.col("offensive_rebounds").cast(pl.Float64).alias("_opp_oreb"),
    )

    enriched = team_box.join(opp_oreb, on=["game_id", "opponent_team_id"], how="left").with_columns(
        pl.col("defensive_rebounds").cast(pl.Float64).alias("_dreb"),
        pl.col("off_eff").cast(pl.Float64).alias("_off_eff"),
        pl.col("def_eff").cast(pl.Float64).alias("_def_eff"),
    )

    enriched = enriched.with_columns(
        pl.when((pl.col("_dreb") + pl.col("_opp_oreb")) > 0)
        .then(pl.col("_dreb") / (pl.col("_dreb") + pl.col("_opp_oreb")))
        .otherwise(None)
        .alias("_drb_game"),
        pl.when(
            pl.col("_off_eff").is_not_null()
            & pl.col("_def_eff").is_not_null()
            & pl.col("_off_eff").is_finite()
            & pl.col("_def_eff").is_finite()
        )
        .then(pl.col("_off_eff") - pl.col("_def_eff"))
        .otherwise(None)
        .alias("_net_eff"),
    )

    # Strictly pre-game DRB%
    daily_drb = (
        enriched.group_by(["season", "team_id", "game_date"])
        .agg(
            pl.col("_drb_game").sum().alias("_sum_drb"),
            pl.col("_drb_game").is_not_null().sum().alias("_cnt_drb"),
        )
        .sort(["season", "team_id", "game_date"])
        .with_columns(
            (pl.col("_sum_drb").cum_sum().over(["season", "team_id"]) - pl.col("_sum_drb")).alias(
                "_p_sum"
            ),
            (pl.col("_cnt_drb").cum_sum().over(["season", "team_id"]) - pl.col("_cnt_drb")).alias(
                "_p_cnt"
            ),
        )
        .with_columns(
            pl.when(pl.col("_p_cnt") > 0)
            .then(pl.col("_p_sum") / pl.col("_p_cnt"))
            .otherwise(0.70)
            .alias("drb_pct")
        )
        .select(["season", "team_id", "game_date", "drb_pct"])
    )

    # Strictly pre-game momentum_last10 (last 10 prior games minus season-to-date prior baseline)
    daily_net = (
        enriched.group_by(["season", "team_id", "game_date"])
        .agg(pl.col("_net_eff").drop_nulls().alias("_net_list"))
        .sort(["season", "team_id", "game_date"])
    )

    mom_records: list[dict[str, object]] = []
    seasons = daily_net["season"].to_list()
    teams = daily_net["team_id"].to_list()
    dates = daily_net["game_date"].to_list()
    net_lists = daily_net["_net_list"].to_list()

    cur_key: tuple[int, int] | None = None
    season_sum = 0.0
    season_cnt = 0
    last10: deque[float] = deque(maxlen=10)

    for s, tid, gd, vals in zip(seasons, teams, dates, net_lists, strict=True):
        key = (int(s), int(tid))
        if key != cur_key:
            cur_key = key
            season_sum = 0.0
            season_cnt = 0
            last10.clear()

        if season_cnt > 0 and len(last10) > 0:
            baseline = season_sum / season_cnt
            recent = sum(last10) / len(last10)
            mom = float(recent - baseline)
        else:
            mom = 0.0

        mom_records.append(
            {
                "season": int(s),
                "team_id": int(tid),
                "game_date": gd,
                "momentum_last10": mom,
            }
        )

        for v in vals:
            fv = float(v)
            season_sum += fv
            season_cnt += 1
            last10.append(fv)

    mom_df = pl.DataFrame(
        mom_records,
        schema={
            "season": pl.Int64,
            "team_id": pl.Int64,
            "game_date": pl.Date,
            "momentum_last10": pl.Float64,
        },
    )
    return daily_drb.join(mom_df, on=["season", "team_id", "game_date"], how="left").select(
        list(schema.keys())
    )


def compute_walkforward_signals(
    games: pl.DataFrame,
    team_box: pl.DataFrame,
    efficiency: pl.DataFrame,
    roster: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Build all 16 strictly pre-game Group B & C signals per `(season, team_id, game_date)`."""
    if games.is_empty():
        return _empty_signals_df()

    ctx = compute_walkforward_game_context_signals(games, config=config)
    box_sig = compute_walkforward_box_signals(team_box)

    eff_cols = [
        "season",
        "team_id",
        "game_date",
        "adj_o",
        "adj_d",
        "sos",
        "efg_off",
        "efg_def",
        "tov_off",
        "tov_def",
        "orb_off",
        "ftr_off",
    ]
    eff_sub = (
        efficiency.select([c for c in eff_cols if c in efficiency.columns])
        if not efficiency.is_empty()
        else pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
            }
        )
    )

    ros_cols = [
        "season",
        "team_id",
        "game_date",
        "net_eff_std",
        "bench_points_share",
        "top1_scoring_share",
        "returning_pts_share",
        "transfer_pts_share",
    ]
    ros_sub = (
        roster.select([c for c in ros_cols if c in roster.columns])
        if not roster.is_empty()
        else pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
            }
        )
    )

    joined = (
        ctx.join(box_sig, on=["season", "team_id", "game_date"], how="left")
        .join(eff_sub, on=["season", "team_id", "game_date"], how="left")
        .join(ros_sub, on=["season", "team_id", "game_date"], how="left")
    )

    def _opt(name: str, fallback: float) -> pl.Expr:
        if name not in joined.columns:
            return pl.lit(float(fallback))
        c = pl.col(name).cast(pl.Float64)
        return pl.when(c.is_not_null() & c.is_finite()).then(c).otherwise(pl.lit(float(fallback)))

    derived = joined.with_columns(
        _opt("adj_o", SIGNAL_FALLBACKS["off_eff"]).alias("off_eff"),
        (-_opt("adj_d", -SIGNAL_FALLBACKS["def_eff"])).alias("def_eff"),
        (_opt("efg_off", 0.45) - _opt("efg_def", 0.45)).alias("efg_margin"),
        (_opt("tov_def", 0.20) - _opt("tov_off", 0.20)).alias("turnover_margin"),
        ((_opt("orb_off", 0.30) + _opt("drb_pct", 0.70) + _opt("ftr_off", 0.30)) / 3.0).alias(
            "reb_ftr_edge"
        ),
        _opt("sos", SIGNAL_FALLBACKS["sos"]).alias("sos"),
        (-_opt("net_eff_std", -SIGNAL_FALLBACKS["consistency"])).alias("consistency"),
        _opt("bench_points_share", SIGNAL_FALLBACKS["bench_depth"]).alias("bench_depth"),
        _opt("top1_scoring_share", SIGNAL_FALLBACKS["star_reliance"]).alias("star_reliance"),
        _opt("returning_pts_share", SIGNAL_FALLBACKS["homegrown_returning"]).alias(
            "homegrown_returning"
        ),
        _opt("transfer_pts_share", SIGNAL_FALLBACKS["transfer_experience"]).alias(
            "transfer_experience"
        ),
    )

    final_exprs = [_finite_expr(k, SIGNAL_FALLBACKS[k]) for k in ALL_SIGNAL_KEYS]
    return (
        derived.with_columns(final_exprs)
        .select(["season", "team_id", "game_date", *ALL_SIGNAL_KEYS])
        .sort(["season", "team_id", "game_date"])
    )


def attach_matchup_signal_diffs(
    matchups: pl.DataFrame,
    signals_df: pl.DataFrame,
) -> pl.DataFrame:
    """Join pre-game Group B & C signals onto matchups and compute `diff_<signal>`."""
    if matchups.is_empty():
        return matchups.with_columns(
            [pl.lit(0.0, dtype=pl.Float64).alias(f"diff_{k}") for k in ALL_SIGNAL_KEYS]
        )

    home_sig = signals_df.select(
        [
            "season",
            pl.col("team_id").alias("home_id"),
            "game_date",
            *[pl.col(k).alias(f"_h_{k}") for k in ALL_SIGNAL_KEYS],
        ]
    )
    away_sig = signals_df.select(
        [
            "season",
            pl.col("team_id").alias("away_id"),
            "game_date",
            *[pl.col(k).alias(f"_a_{k}") for k in ALL_SIGNAL_KEYS],
        ]
    )

    joined = matchups.join(home_sig, on=["season", "home_id", "game_date"], how="left").join(
        away_sig, on=["season", "away_id", "game_date"], how="left"
    )

    diff_exprs: list[pl.Expr] = []
    for k in ALL_SIGNAL_KEYS:
        fb = SIGNAL_FALLBACKS[k]
        h_expr = pl.col(f"_h_{k}").fill_null(fb).cast(pl.Float64)
        a_expr = pl.col(f"_a_{k}").fill_null(fb).cast(pl.Float64)
        diff = h_expr - a_expr
        diff_exprs.append(
            pl.when(diff.is_finite()).then(diff).otherwise(0.0).cast(pl.Float64).alias(f"diff_{k}")
        )

    drop_cols = [f"_h_{k}" for k in ALL_SIGNAL_KEYS] + [f"_a_{k}" for k in ALL_SIGNAL_KEYS]
    return joined.with_columns(diff_exprs).drop(drop_cols)
