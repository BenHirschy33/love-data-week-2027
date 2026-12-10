"""10-ingredient simplex-constrained Ranking Lab & interactive evaluation contract."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import polars as pl
from scipy.optimize import minimize
from scipy.special import logit as scipy_logit

from src.config import DEFAULT_CONFIG, LeagueConfig

# Power 4 conference IDs in SportsDataverse NCAAW (ACC=2, Big Ten=7, Big 12=8, SEC=23)
POWER_CONFERENCE_IDS: frozenset[int] = frozenset({2, 7, 8, 23})

INGREDIENTS: tuple[dict[str, str], ...] = (
    {
        "key": "ap_seed_prior",
        "label": "AP Rank / Seed Prior",
        "category": "Official / Baseline",
        "description": "Inverted pre-game AP rank or NCAA seed (26 - rank, 0 if unranked).",
        "raw_col": "ap_seed_strength",
        "direction": "higher_better",
    },
    {
        "key": "win_pct",
        "label": "Win Percentage",
        "category": "Official / Baseline",
        "description": "Strictly pre-game season win percentage.",
        "raw_col": "win_pct_prior",
        "direction": "higher_better",
    },
    {
        "key": "off_eff",
        "label": "Offensive Efficiency",
        "category": "Team Stats",
        "description": "Walk-forward Ridge SOS-adjusted points per 100 possessions (AdjO).",
        "raw_col": "adj_o",
        "direction": "higher_better",
    },
    {
        "key": "def_eff",
        "label": "Defensive Efficiency",
        "category": "Team Stats",
        "description": "Inverted Ridge SOS-adjusted points allowed per 100 possessions (-AdjD).",
        "raw_col": "neg_adj_d",
        "direction": "higher_better",
    },
    {
        "key": "sos",
        "label": "Strength of Schedule",
        "category": "Team Stats",
        "description": "Walk-forward opponent-adjusted schedule strength (SOS).",
        "raw_col": "sos",
        "direction": "higher_better",
    },
    {
        "key": "consistency",
        "label": "Game-to-Game Consistency",
        "category": "Team Stats",
        "description": "Inverted rolling pre-game net efficiency std (-net_eff_std).",
        "raw_col": "neg_net_eff_std",
        "direction": "higher_better",
    },
    {
        "key": "bench_depth",
        "label": "Bench Scoring Depth",
        "category": "Roster Structure",
        "description": "Pre-game share of team points scored by non-starters.",
        "raw_col": "bench_points_share",
        "direction": "higher_better",
    },
    {
        "key": "star_power",
        "label": "Star Scoring Concentration",
        "category": "Roster Structure",
        "description": "Pre-game share of team points scored by the top scorer.",
        "raw_col": "top1_scoring_share",
        "direction": "higher_better",
    },
    {
        "key": "homegrown_returning",
        "label": "Homegrown Returning Core",
        "category": "Roster Structure",
        "description": "Pre-game share of team points from returning players on the same team.",
        "raw_col": "returning_pts_share",
        "direction": "higher_better",
    },
    {
        "key": "transfer_experience",
        "label": "Transfer Portal Experience",
        "category": "Roster Structure",
        "description": "Pre-game share of team points from D1 transfers.",
        "raw_col": "transfer_pts_share",
        "direction": "higher_better",
    },
)

INGREDIENT_KEYS: tuple[str, ...] = tuple(item["key"] for item in INGREDIENTS)
N_INGREDIENTS = len(INGREDIENTS)


def compute_walkforward_win_pct(games: pl.DataFrame) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) season win percentage per team."""
    if games.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "win_pct_prior": pl.Float64,
            }
        )

    valid = games.filter(
        pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    )
    if valid.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "win_pct_prior": pl.Float64,
            }
        )

    stacked = pl.concat(
        [
            valid.select(
                pl.col("season").cast(pl.Int64),
                pl.col("home_id").cast(pl.Int64).alias("team_id"),
                pl.col("game_date"),
                (pl.col("home_score") > pl.col("away_score")).cast(pl.Int64).alias("_win"),
            ),
            valid.select(
                pl.col("season").cast(pl.Int64),
                pl.col("away_id").cast(pl.Int64).alias("team_id"),
                pl.col("game_date"),
                (pl.col("away_score") > pl.col("home_score")).cast(pl.Int64).alias("_win"),
            ),
        ]
    )

    daily = (
        stacked.group_by(["season", "team_id", "game_date"])
        .agg(
            pl.col("_win").sum().alias("_w"),
            pl.len().cast(pl.Int64).alias("_g"),
        )
        .sort(["season", "team_id", "game_date"])
        .with_columns(
            (pl.col("_w").cum_sum().over(["season", "team_id"]) - pl.col("_w")).alias("_w_prior"),
            (pl.col("_g").cum_sum().over(["season", "team_id"]) - pl.col("_g")).alias("_g_prior"),
        )
        .with_columns(
            pl.when(pl.col("_g_prior") > 0)
            .then(pl.col("_w_prior").cast(pl.Float64) / pl.col("_g_prior").cast(pl.Float64))
            .otherwise(None)
            .alias("win_pct_prior")
        )
        .select(["season", "team_id", "game_date", "win_pct_prior"])
    )
    return daily


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -20.0, 20.0)))


def _evaluate_weights(
    weights: np.ndarray,
    d_mat: np.ndarray,
    hca: np.ndarray,
    y: np.ndarray,
    logit_scale: float,
    hca_coef: float,
    ap_seed_prob: np.ndarray | None = None,
) -> dict[str, Any]:
    """Evaluate a simplex weight vector on standardized game differentials."""
    n = int(len(y))
    if n == 0:
        return {
            "n_games": 0,
            "accuracy": None,
            "brier_score": None,
            "log_loss": None,
            "disagreement_rate": None,
            "disagreement_win_rate": None,
        }

    logits = logit_scale * (d_mat @ weights) + hca_coef * hca
    probs = np.clip(_sigmoid(logits), 1e-15, 1.0 - 1e-15)
    preds = (probs >= 0.5).astype(np.float64)
    acc = float(np.mean(preds == y))
    brier = float(np.mean((probs - y) ** 2))
    ll = float(-np.mean(y * np.log(probs) + (1.0 - y) * np.log(1.0 - probs)))

    dis_rate: float | None = None
    dis_win: float | None = None
    if ap_seed_prob is not None:
        ap_pick = (ap_seed_prob >= 0.5).astype(np.float64)
        mask = preds != ap_pick
        n_dis = int(np.sum(mask))
        dis_rate = round(n_dis / n, 4)
        if n_dis > 0:
            dis_win = round(float(np.mean(preds[mask] == y[mask])), 4)

    return {
        "n_games": n,
        "accuracy": round(acc, 4),
        "brier_score": round(brier, 4),
        "log_loss": round(ll, 4),
        "disagreement_rate": dis_rate,
        "disagreement_win_rate": dis_win,
    }


def optimize_simplex_weights(
    d_mat: np.ndarray,
    hca: np.ndarray,
    y: np.ndarray,
    logit_scale: float,
    hca_coef: float,
    zero_indices: tuple[int, ...] = (),
    l2_reg: float = 1e-3,
) -> np.ndarray:
    """Fit non-negative weights summing to 1.0 via SLSQP minimizing log-loss."""
    n_cols = d_mat.shape[1]
    if len(y) < 10:
        w = np.ones(n_cols, dtype=np.float64)
        for zi in zero_indices:
            w[zi] = 0.0
        s = float(np.sum(w))
        return w / s if s > 0 else np.ones(n_cols, dtype=np.float64) / n_cols

    init = np.ones(n_cols, dtype=np.float64)
    for zi in zero_indices:
        init[zi] = 0.0
    init /= float(np.sum(init))

    bounds = [(0.0, 0.0) if i in zero_indices else (0.0, 1.0) for i in range(n_cols)]
    constraints = [{"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}]

    def objective(w: np.ndarray) -> float:
        logits = logit_scale * (d_mat @ w) + hca_coef * hca
        probs = np.clip(_sigmoid(logits), 1e-12, 1.0 - 1e-12)
        ll = -float(np.mean(y * np.log(probs) + (1.0 - y) * np.log(1.0 - probs)))
        return ll + l2_reg * float(np.sum(w**2))

    res = minimize(
        objective,
        init,
        method="SLSQP",
        bounds=bounds,
        constraints=constraints,
        options={"maxiter": 300, "ftol": 1e-9},
    )
    w_opt = np.clip(res.x if res.success else init, 0.0, 1.0)
    for zi in zero_indices:
        w_opt[zi] = 0.0
    total = float(np.sum(w_opt))
    if total <= 0.0 or not math.isfinite(total):
        return init
    return w_opt / total


def _round_simplex_weights(weights: np.ndarray, decimals: int = 4) -> dict[str, float]:
    """Round simplex weights to `decimals` using largest-remainder so sum == 1.0 exactly."""
    scale = 10**decimals
    clipped = np.clip(weights.astype(np.float64), 0.0, 1.0)
    total = float(np.sum(clipped))
    if total <= 0.0 or not math.isfinite(total):
        clipped = np.full(len(weights), 1.0 / len(weights), dtype=np.float64)
    else:
        clipped = clipped / total

    scaled = clipped * scale
    floors = np.floor(scaled).astype(np.int64)
    remainder = int(scale - int(np.sum(floors)))
    if remainder > 0:
        fracs = scaled - floors
        order = np.argsort(-fracs, kind="mergesort")
        for idx in order[:remainder]:
            floors[idx] += 1
    elif remainder < 0:
        fracs = scaled - floors
        order = np.argsort(fracs, kind="mergesort")
        for idx in order[:(-remainder)]:
            if floors[idx] > 0:
                floors[idx] -= 1

    return {
        INGREDIENT_KEYS[i]: round(float(floors[i]) / scale, decimals) for i in range(len(weights))
    }


def _prepare_standardized_games(
    dataset_with_probs: pl.DataFrame,
    win_pct_df: pl.DataFrame,
    reference_dataset: pl.DataFrame | None = None,
    logit_scale: float = 1.35,
    hca_coef: float = 0.55,
) -> pl.DataFrame:
    """Attach 10 raw ingredient differentials and walk-forward standardized `d_0..d_9`."""
    home_wp = win_pct_df.select(
        [
            "season",
            pl.col("team_id").alias("home_id"),
            "game_date",
            pl.col("win_pct_prior").alias("home_win_pct_prior"),
        ]
    )
    away_wp = win_pct_df.select(
        [
            "season",
            pl.col("team_id").alias("away_id"),
            "game_date",
            pl.col("win_pct_prior").alias("away_win_pct_prior"),
        ]
    )

    def _add_raw_cols(frame: pl.DataFrame) -> pl.DataFrame:
        return (
            frame.join(home_wp, on=["season", "home_id", "game_date"], how="left")
            .join(away_wp, on=["season", "away_id", "game_date"], how="left")
            .with_columns(
                (26.0 - pl.col("home_current_rank").clip(upper_bound=26.0)).alias("_h_ap"),
                (26.0 - pl.col("away_current_rank").clip(upper_bound=26.0)).alias("_a_ap"),
                pl.col("home_conference_id")
                .cast(pl.Int64)
                .is_in(list(POWER_CONFERENCE_IDS))
                .alias("_h_pwr"),
                pl.col("away_conference_id")
                .cast(pl.Int64)
                .is_in(list(POWER_CONFERENCE_IDS))
                .alias("_a_pwr"),
            )
            .with_columns(
                (pl.col("_h_ap") - pl.col("_a_ap")).cast(pl.Float64).alias("raw_d_0"),
                (pl.col("home_win_pct_prior") - pl.col("away_win_pct_prior"))
                .cast(pl.Float64)
                .alias("raw_d_1"),
                (pl.col("home_adj_o") - pl.col("away_adj_o")).cast(pl.Float64).alias("raw_d_2"),
                (-(pl.col("home_adj_d") - pl.col("away_adj_d"))).cast(pl.Float64).alias("raw_d_3"),
                (pl.col("home_sos") - pl.col("away_sos")).cast(pl.Float64).alias("raw_d_4"),
                (-(pl.col("home_net_eff_std") - pl.col("away_net_eff_std")))
                .cast(pl.Float64)
                .alias("raw_d_5"),
                (pl.col("home_bench_points_share") - pl.col("away_bench_points_share"))
                .cast(pl.Float64)
                .alias("raw_d_6"),
                (pl.col("home_top1_scoring_share") - pl.col("away_top1_scoring_share"))
                .cast(pl.Float64)
                .alias("raw_d_7"),
                (pl.col("home_returning_pts_share") - pl.col("away_returning_pts_share"))
                .cast(pl.Float64)
                .alias("raw_d_8"),
                (pl.col("home_transfer_pts_share") - pl.col("away_transfer_pts_share"))
                .cast(pl.Float64)
                .alias("raw_d_9"),
                (pl.col("_h_pwr") & pl.col("_a_pwr")).alias("is_power_conf"),
                ((~pl.col("_h_pwr")) & (~pl.col("_a_pwr"))).alias("is_mid_major"),
            )
        )

    df = _add_raw_cols(dataset_with_probs)
    ref_all = _add_raw_cols(reference_dataset) if reference_dataset is not None else df

    raw_cols = [f"raw_d_{i}" for i in range(N_INGREDIENTS)]
    seasons = sorted(df["season"].unique().to_list())
    frames: list[pl.DataFrame] = []

    for season in seasons:
        test_s = df.filter(pl.col("season") == season)
        # Strictly prior seasons (< season) for standardization scales; never use test_s
        train_s = ref_all.filter(pl.col("season") < season)

        raw_test = test_s.select(raw_cols).to_numpy().astype(np.float64)
        scales = np.ones(N_INGREDIENTS, dtype=np.float64)
        if not train_s.is_empty():
            raw_ref = train_s.select(raw_cols).to_numpy().astype(np.float64)
            for j in range(1, N_INGREDIENTS):
                col_vals = raw_ref[:, j]
                finite_vals = col_vals[np.isfinite(col_vals)]
                if len(finite_vals) > 1:
                    sd = float(np.std(finite_vals))
                    if sd > 1e-6:
                        scales[j] = sd

        std_mat = np.nan_to_num(raw_test / scales, nan=0.0, posinf=0.0, neginf=0.0)
        std_mat = np.clip(std_mat, -6.0, 6.0)

        # For d_0 (ap_seed_prior), align directly with pred_ap_seed_prob logit scale
        if "pred_ap_seed_prob" in test_s.columns:
            ap_probs = np.clip(
                test_s["pred_ap_seed_prob"].to_numpy().astype(np.float64), 1e-4, 1.0 - 1e-4
            )
            hca_vals = test_s["hca_sign"].to_numpy().astype(np.float64)
            is_labeled = (
                test_s["is_ap_ranked_game"].to_numpy() | test_s["is_ncaa_seeded_game"].to_numpy()
            )
            d0_logit = (scipy_logit(ap_probs) - hca_coef * hca_vals) / logit_scale
            std_mat[:, 0] = np.where(is_labeled, np.clip(d0_logit, -6.0, 6.0), 0.0)

        frames.append(
            test_s.with_columns([pl.Series(f"d_{j}", std_mat[:, j]) for j in range(N_INGREDIENTS)])
        )

    return pl.concat(frames).sort(["season", "game_date", "game_id"])


def build_ranking_lab_payload(
    pred_18_26: pl.DataFrame,
    games: pl.DataFrame,
    reference_dataset: pl.DataFrame | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
    eval_seasons: tuple[int, ...] = (2024, 2025, 2026),
) -> dict[str, Any]:
    """Build `ranking_lab.json` with 5 simplex presets, solo benchmarks, and eval games."""
    logit_scale = 1.35
    hca_coef = 0.55

    win_pct_df = compute_walkforward_win_pct(games)
    std_df = _prepare_standardized_games(
        pred_18_26,
        win_pct_df,
        reference_dataset=reference_dataset,
        logit_scale=logit_scale,
        hca_coef=hca_coef,
    )

    d_cols = [f"d_{j}" for j in range(N_INGREDIENTS)]

    # Fit optimal simplex weights strictly on prior seasons (< 2024) for 100% OOS evaluation
    train_df = std_df.filter(pl.col("season") < min(eval_seasons))
    if len(train_df) < 20:
        train_df = std_df

    def _extract_arrays(
        sub: pl.DataFrame,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray | None]:
        d_mat = sub.select(d_cols).to_numpy().astype(np.float64)
        hca = sub["hca_sign"].to_numpy().astype(np.float64)
        y = sub["home_win"].to_numpy().astype(np.float64)
        ap = (
            sub["pred_ap_seed_prob"].to_numpy().astype(np.float64)
            if "pred_ap_seed_prob" in sub.columns
            else None
        )
        return d_mat, hca, y, ap

    # Context masks for training (< 2024) and strictly out-of-sample evaluation (2024-2026)
    train_all = train_df
    train_ranked = train_df.filter(pl.col("is_ap_ranked_game") | pl.col("is_ncaa_seeded_game"))
    train_tourney = train_df.filter(pl.col("is_ncaa_tourney"))
    train_power = train_df.filter(pl.col("is_power_conf"))
    train_mid = train_df.filter(pl.col("is_mid_major"))

    eval_24_26 = std_df.filter(pl.col("season").is_in(list(eval_seasons)))
    eval_all = eval_24_26
    eval_ranked = eval_24_26.filter(pl.col("is_ap_ranked_game") | pl.col("is_ncaa_seeded_game"))
    eval_tourney_oos = eval_24_26.filter(pl.col("is_ncaa_tourney"))
    eval_tourney_all = std_df.filter(pl.col("is_ncaa_tourney"))
    eval_power = eval_24_26.filter(pl.col("is_power_conf"))
    eval_mid = eval_24_26.filter(pl.col("is_mid_major"))

    context_specs = [
        (
            "overall_d1",
            "Overall D1 (Stat-Only)",
            "Optimized across all D1 games (2024–2026) with AP/Seed locked to 0%.",
            train_all,
            eval_all,
            (0,),
        ),
        (
            "ranked_and_tourney",
            "Ranked & Tourney Optimal",
            "Optimized for AP Top-25 & NCAA Tournament games (2024–2026).",
            train_ranked if len(train_ranked) >= 20 else train_all,
            eval_ranked if len(eval_ranked) >= 1 else eval_all,
            (),
        ),
        (
            "march_madness",
            "March Madness Optimal",
            "Fit on 2018–2023 NCAA Tournament games; evaluated out-of-sample on 2024–2026.",
            train_tourney
            if len(train_tourney) >= 20
            else (train_ranked if len(train_ranked) >= 20 else train_all),
            eval_tourney_oos if len(eval_tourney_oos) >= 1 else eval_all,
            (),
        ),
        (
            "power_conference",
            "Power 4 Conferences",
            "Optimized for ACC / Big Ten / Big 12 / SEC matchups (2024–2026).",
            train_power if len(train_power) >= 20 else train_all,
            eval_power if len(eval_power) >= 1 else eval_all,
            (),
        ),
        (
            "mid_major",
            "Mid-Major Matchups",
            "Optimized for non-Power 4 conference matchups (2024–2026).",
            train_mid if len(train_mid) >= 20 else train_all,
            eval_mid if len(eval_mid) >= 1 else eval_all,
            (),
        ),
    ]

    presets: dict[str, Any] = {}
    for key, label, desc, tr_sub, ev_sub, zero_idx in context_specs:
        d_tr, h_tr, y_tr, _ = _extract_arrays(tr_sub)
        w = optimize_simplex_weights(d_tr, h_tr, y_tr, logit_scale, hca_coef, zero_indices=zero_idx)
        d_ev, h_ev, y_ev, ap_ev = _extract_arrays(ev_sub)
        metrics = _evaluate_weights(w, d_ev, h_ev, y_ev, logit_scale, hca_coef, ap_seed_prob=ap_ev)
        presets[key] = {
            "label": label,
            "description": desc,
            "weights": _round_simplex_weights(w),
            "metrics": metrics,
        }

    # Add baseline presets: ap_seed_only and equal_weights
    d_rk, h_rk, y_rk, ap_rk = _extract_arrays(eval_ranked if len(eval_ranked) >= 1 else eval_all)
    w_ap = np.zeros(N_INGREDIENTS, dtype=np.float64)
    w_ap[0] = 1.0
    presets["ap_seed_only"] = {
        "label": "100% AP / Seed Only",
        "description": "Pure human poll / tournament seed baseline.",
        "weights": _round_simplex_weights(w_ap),
        "metrics": _evaluate_weights(
            w_ap, d_rk, h_rk, y_rk, logit_scale, hca_coef, ap_seed_prob=ap_rk
        ),
    }

    w_eq = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
    presets["equal_weights"] = {
        "label": "Equal Weights (10% Each)",
        "description": "Uniform 10% weight across all 10 ingredients.",
        "weights": _round_simplex_weights(w_eq),
        "metrics": _evaluate_weights(
            w_eq, d_rk, h_rk, y_rk, logit_scale, hca_coef, ap_seed_prob=ap_rk
        ),
    }

    # Pre-evaluate all 10 Solo 100% ingredient benchmarks on ranked_and_tourney & march_madness
    d_mm, h_mm, y_mm, ap_mm = _extract_arrays(
        eval_tourney_all if len(eval_tourney_all) >= 1 else eval_all
    )
    solo_benchmarks: dict[str, Any] = {}
    for i, ing_key in enumerate(INGREDIENT_KEYS):
        w_solo = np.zeros(N_INGREDIENTS, dtype=np.float64)
        w_solo[i] = 1.0
        solo_benchmarks[ing_key] = {
            "ranked_and_tourney": _evaluate_weights(
                w_solo, d_rk, h_rk, y_rk, logit_scale, hca_coef, ap_seed_prob=ap_rk
            ),
            "march_madness": _evaluate_weights(
                w_solo, d_mm, h_mm, y_mm, logit_scale, hca_coef, ap_seed_prob=ap_mm
            ),
        }

    # Compact eval_games for instant client-side slider evaluation (<2ms)
    eval_games_df = std_df.filter(
        (
            pl.col("season").is_in(list(eval_seasons))
            & (pl.col("is_ap_ranked_game") | pl.col("is_ncaa_seeded_game"))
        )
        | pl.col("is_ncaa_tourney")
    )
    eval_games: list[dict[str, Any]] = []
    for row in eval_games_df.iter_rows(named=True):
        eval_games.append(
            {
                "season": int(row["season"]),
                "d": [round(float(row[f"d_{j}"]), 3) for j in range(N_INGREDIENTS)],
                "hca": int(round(float(row["hca_sign"]))),
                "home_win": int(round(float(row["home_win"]))),
                "ap_seed_home_prob": round(float(row["pred_ap_seed_prob"]), 4),
                "is_tourney": bool(row["is_ncaa_tourney"]),
                "is_power_conf": bool(row["is_power_conf"]),
            }
        )

    return {
        "eval_seasons": list(eval_seasons),
        "calibration": {
            "logit_scale": logit_scale,
            "hca_coef": hca_coef,
        },
        "ingredients": list(INGREDIENTS),
        "presets": presets,
        "solo_benchmarks": solo_benchmarks,
        "eval_games": eval_games,
    }
