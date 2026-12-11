"""Walk-forward 4-way poll/seed mispricing & roster upset benchmark."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl
from scipy.stats import spearmanr
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from src.barttorvik import (
    SNAPSHOT_TYPE,
    build_barttorvik_crosswalk,
    fetch_barttorvik_season,
)
from src.config import DEFAULT_CONFIG, INGREDIENT_ORDER, LeagueConfig
from src.efficiency import FOUR_FACTOR_COLS, compute_walkforward_efficiency
from src.loader import (
    apply_supplemental_seeds,
    load_game_box,
    load_games,
    load_supplemental_seeds,
    load_team_box,
    load_teams,
)
from src.official_rankings import compute_official_rankings
from src.ranking_lab import (
    build_ranking_lab_payload,
    identify_conference_tournament_expr,
)
from src.roster import compute_athlete_prior_history, compute_walkforward_roster_features
from src.signals import attach_matchup_signal_diffs, compute_walkforward_signals

PURDUE_TEAM_ID = 2509
BIG_TEN_CONFERENCE_ID = 7

HYBRID_FEATURE_COLS: tuple[str, ...] = (
    "adj_em_diff",
    "hca_sign",
    "sos_diff",
    "efg_off_diff",
    "tov_off_diff",
    "orb_off_diff",
    "ftr_off_diff",
    "efg_def_diff",
    "tov_def_diff",
    "top1_share_diff",
    "scoring_hhi_diff",
    "bench_share_diff",
    "net_eff_std_diff",
)


@dataclass(frozen=True)
class BenchmarkConfig:
    """Configuration for the walk-forward benchmark and bootstrap tests."""

    eval_seasons: tuple[int, ...] = (2024, 2025, 2026)
    tourney_eval_seasons: tuple[int, ...] = (2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026)
    n_bootstrap: int = 2000
    bootstrap_seed: int = 42
    max_matchup_rows: int = 150
    prob_eps: float = 1e-15


def _safe_float(val: Any, digits: int = 4) -> float | None:
    """Convert a numeric value to a finite rounded float, or None."""
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return round(f, digits)


def _clip_probs(probs: np.ndarray, eps: float = 1e-15) -> np.ndarray:
    return np.clip(probs.astype(np.float64), eps, 1.0 - eps)


def compute_brier_score(y_true: np.ndarray, y_prob: np.ndarray) -> float:
    """Compute Brier score: mean squared error of predicted probabilities."""
    p = _clip_probs(y_prob)
    y = y_true.astype(np.float64)
    return float(np.mean((p - y) ** 2))


def compute_log_loss(y_true: np.ndarray, y_prob: np.ndarray, eps: float = 1e-15) -> float:
    """Compute binary cross-entropy log-loss with probability clipping."""
    p = _clip_probs(y_prob, eps=eps)
    y = y_true.astype(np.float64)
    return float(-np.mean(y * np.log(p) + (1.0 - y) * np.log(1.0 - p)))


def compute_spread_mae(y_margin: np.ndarray, pred_spread: np.ndarray) -> float:
    """Compute Mean Absolute Error between predicted spread and actual margin."""
    return float(np.mean(np.abs(pred_spread.astype(np.float64) - y_margin.astype(np.float64))))


def compute_calibration_curve(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    n_bins: int = 10,
) -> list[dict[str, Any]]:
    """Compute fixed-width calibration bins on [0.0, 1.0]."""
    y = y_true.astype(np.float64)
    p = _clip_probs(y_prob)
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    bins: list[dict[str, Any]] = []
    for idx in range(n_bins):
        lo = float(edges[idx])
        hi = float(edges[idx + 1])
        if idx == n_bins - 1:
            mask = (p >= lo) & (p <= hi)
        else:
            mask = (p >= lo) & (p < hi)
        count = int(np.sum(mask))
        bins.append(
            {
                "bin_index": idx,
                "bin_lower": round(lo, 2),
                "bin_upper": round(hi, 2),
                "n_games": count,
                "mean_pred_prob": round(float(np.mean(p[mask])), 4) if count > 0 else None,
                "empirical_win_rate": round(float(np.mean(y[mask])), 4) if count > 0 else None,
            }
        )
    return bins


def compute_model_metrics(
    y_true: np.ndarray,
    y_margin: np.ndarray,
    y_prob: np.ndarray,
    pred_spread: np.ndarray,
    ap_seed_prob: np.ndarray | None = None,
) -> dict[str, Any]:
    """Compute accuracy, Brier, log-loss, spread MAE, calibration, and disagreements."""
    n_games = int(len(y_true))
    if n_games == 0:
        return {
            "n_games": 0,
            "accuracy": None,
            "brier_score": None,
            "log_loss": None,
            "spread_mae": None,
            "disagreement_vs_ap_seed": None,
            "calibration_curve": [],
        }

    pred_win = (y_prob >= 0.5).astype(np.float64)
    acc = float(np.mean(pred_win == y_true))
    brier = compute_brier_score(y_true, y_prob)
    ll = compute_log_loss(y_true, y_prob)
    mae = compute_spread_mae(y_margin, pred_spread)
    cal = compute_calibration_curve(y_true, y_prob, n_bins=10)

    disagree_block: dict[str, Any] | None = None
    if ap_seed_prob is not None:
        ap_pick = (ap_seed_prob >= 0.5).astype(np.float64)
        disagree_mask = pred_win != ap_pick
        n_dis = int(np.sum(disagree_mask))
        if n_dis > 0:
            model_wins = float(np.mean(pred_win[disagree_mask] == y_true[disagree_mask]))
            disagree_block = {
                "n_disagreements": n_dis,
                "disagreement_rate": round(n_dis / n_games, 4),
                "model_win_rate": round(model_wins, 4),
                "ap_seed_win_rate": round(1.0 - model_wins, 4),
            }
        else:
            disagree_block = {
                "n_disagreements": 0,
                "disagreement_rate": 0.0,
                "model_win_rate": None,
                "ap_seed_win_rate": None,
            }

    return {
        "n_games": n_games,
        "accuracy": round(acc, 4),
        "brier_score": round(brier, 4),
        "log_loss": round(ll, 4),
        "spread_mae": round(mae, 4),
        "disagreement_vs_ap_seed": disagree_block,
        "calibration_curve": cal,
    }


def paired_bootstrap_delta(
    y_true: np.ndarray,
    prob_a: np.ndarray,
    prob_b: np.ndarray,
    n_bootstrap: int = 2000,
    seed: int = 42,
) -> dict[str, Any]:
    """Paired bootstrap 95% CI for metric(A) - metric(B) (negative = A is better).

    Evaluates both Brier score and log-loss differences on identical resampled games.
    """
    n = len(y_true)
    if n < 2:
        return {
            "n_games": int(n),
            "delta_brier": None,
            "brier_ci_95": [None, None],
            "brier_p_value": None,
            "delta_log_loss": None,
            "log_loss_ci_95": [None, None],
            "log_loss_p_value": None,
        }

    pa = _clip_probs(prob_a)
    pb = _clip_probs(prob_b)
    y = y_true.astype(np.float64)

    brier_i = (pa - y) ** 2 - (pb - y) ** 2
    ll_i = -(y * np.log(pa) + (1.0 - y) * np.log(1.0 - pa)) + (
        y * np.log(pb) + (1.0 - y) * np.log(1.0 - pb)
    )

    obs_brier = float(np.mean(brier_i))
    obs_ll = float(np.mean(ll_i))

    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_bootstrap, n))
    boot_brier = np.mean(brier_i[idx], axis=1)
    boot_ll = np.mean(ll_i[idx], axis=1)

    brier_ci = [
        round(float(np.percentile(boot_brier, 2.5)), 5),
        round(float(np.percentile(boot_brier, 97.5)), 5),
    ]
    ll_ci = [
        round(float(np.percentile(boot_ll, 2.5)), 5),
        round(float(np.percentile(boot_ll, 97.5)), 5),
    ]

    brier_p = float(2.0 * min(np.mean(boot_brier <= 0.0), np.mean(boot_brier >= 0.0)))
    ll_p = float(2.0 * min(np.mean(boot_ll <= 0.0), np.mean(boot_ll >= 0.0)))

    return {
        "n_games": int(n),
        "delta_brier": round(obs_brier, 5),
        "brier_ci_95": brier_ci,
        "brier_p_value": round(min(brier_p, 1.0), 4),
        "delta_log_loss": round(obs_ll, 5),
        "log_loss_ci_95": ll_ci,
        "log_loss_p_value": round(min(ll_p, 1.0), 4),
    }


def build_model_dataset(
    games: pl.DataFrame,
    efficiency: pl.DataFrame,
    roster: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Join completed games with strictly pre-game efficiency and roster features."""
    eff_cols = [
        "adj_o",
        "adj_d",
        "adj_em",
        "sos",
        "hca",
        "games_played_prior",
        *FOUR_FACTOR_COLS,
    ]
    ros_cols = [
        "top1_scoring_share",
        "top2_scoring_share",
        "scoring_hhi",
        "bench_points_share",
        "returning_pts_share",
        "transfer_pts_share",
        "newcomer_pts_share",
        "avg_d1_experience",
        "net_eff_std",
    ]

    home_eff = efficiency.select(
        ["season", pl.col("team_id").alias("home_id"), "game_date"]
        + [pl.col(c).alias(f"home_{c}") for c in eff_cols]
    )
    away_eff = efficiency.select(
        ["season", pl.col("team_id").alias("away_id"), "game_date"]
        + [pl.col(c).alias(f"away_{c}") for c in eff_cols if c != "hca"]
    )
    home_ros = roster.select(
        ["season", pl.col("team_id").alias("home_id"), "game_date"]
        + [pl.col(c).alias(f"home_{c}") for c in ros_cols]
    )
    away_ros = roster.select(
        ["season", pl.col("team_id").alias("away_id"), "game_date"]
        + [pl.col(c).alias(f"away_{c}") for c in ros_cols]
    )

    valid_games = games.filter(
        pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    )

    joined = (
        valid_games.join(home_eff, on=["season", "home_id", "game_date"], how="inner")
        .join(away_eff, on=["season", "away_id", "game_date"], how="inner")
        .join(home_ros, on=["season", "home_id", "game_date"], how="left")
        .join(away_ros, on=["season", "away_id", "game_date"], how="left")
    )

    unranked = config.unranked_sentinel
    reg_type = config.regular_season_type
    post_type = config.postseason_type
    ncaa_id = config.ncaa_tournament_id

    return joined.with_columns(
        (pl.col("home_score") > pl.col("away_score")).cast(pl.Float64).alias("home_win"),
        (pl.col("home_score") - pl.col("away_score")).cast(pl.Float64).alias("actual_margin"),
        pl.when(pl.col("neutral_site").fill_null(False)).then(0.0).otherwise(1.0).alias("hca_sign"),
        (
            (pl.col("season_type") == reg_type)
            & ((pl.col("home_current_rank") <= 25.0) | (pl.col("away_current_rank") <= 25.0))
        ).alias("is_ap_ranked_game"),
        ((pl.col("season_type") == post_type) & (pl.col("tournament_id") == ncaa_id)).alias(
            "is_ncaa_tourney"
        ),
        (
            (pl.col("season_type") == post_type)
            & (pl.col("tournament_id") == ncaa_id)
            & (pl.col("home_current_rank") < unranked)
            & (pl.col("away_current_rank") < unranked)
        ).alias("is_ncaa_seeded_game"),
        # Human rank/seed differential (positive => home is better-ranked / lower rank #)
        pl.when(pl.col("season_type") == post_type)
        .then(pl.col("away_current_rank") - pl.col("home_current_rank"))
        .otherwise(
            pl.col("away_current_rank").clip(upper_bound=26.0)
            - pl.col("home_current_rank").clip(upper_bound=26.0)
        )
        .alias("human_rank_diff"),
        (pl.col("home_adj_em") - pl.col("away_adj_em")).alias("adj_em_diff"),
        (pl.col("home_sos") - pl.col("away_sos")).alias("sos_diff"),
        (pl.col("home_efg_off") - pl.col("away_efg_off")).alias("efg_off_diff"),
        (pl.col("home_tov_off") - pl.col("away_tov_off")).alias("tov_off_diff"),
        (pl.col("home_orb_off") - pl.col("away_orb_off")).alias("orb_off_diff"),
        (pl.col("home_ftr_off") - pl.col("away_ftr_off")).alias("ftr_off_diff"),
        (pl.col("home_efg_def") - pl.col("away_efg_def")).alias("efg_def_diff"),
        (pl.col("home_tov_def") - pl.col("away_tov_def")).alias("tov_def_diff"),
        (pl.col("home_top1_scoring_share") - pl.col("away_top1_scoring_share")).alias(
            "top1_share_diff"
        ),
        (pl.col("home_scoring_hhi") - pl.col("away_scoring_hhi")).alias("scoring_hhi_diff"),
        (pl.col("home_bench_points_share") - pl.col("away_bench_points_share")).alias(
            "bench_share_diff"
        ),
        (pl.col("home_net_eff_std") - pl.col("away_net_eff_std")).alias("net_eff_std_diff"),
    ).sort(["season", "game_date", "game_id"])


def _fit_predict_linear_pair(
    train_x: np.ndarray,
    train_y: np.ndarray,
    train_margin: np.ndarray,
    test_x: np.ndarray,
    c_reg: float = 1.0,
    ridge_alpha: float = 10.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Fit LogisticRegression (win prob) and Ridge (spread) with median imputation."""
    clf = Pipeline(
        [
            ("imp", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
            ("lr", LogisticRegression(C=c_reg, max_iter=1000)),
        ]
    )
    reg = Pipeline(
        [
            ("imp", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
            ("ridge", Ridge(alpha=ridge_alpha)),
        ]
    )
    clf.fit(train_x, train_y)
    reg.fit(train_x, train_margin)
    probs = clf.predict_proba(test_x)[:, 1]
    spreads = reg.predict(test_x)
    return probs, spreads


def _analytic_ap_seed_prior(
    rank_diff: np.ndarray, hca_sign: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Zero-leakage analytic prior when < 20 prior-season labeled rank/seed games exist."""
    logit = 0.16 * rank_diff + 0.55 * hca_sign
    probs = 1.0 / (1.0 + np.exp(-np.clip(logit, -20.0, 20.0)))
    spreads = 0.70 * rank_diff + 3.20 * hca_sign
    return probs, spreads


def run_walkforward_predictions(
    dataset: pl.DataFrame,
    eval_seasons: tuple[int, ...],
) -> pl.DataFrame:
    """Generate strictly out-of-sample walk-forward predictions for all models.

    For each season `S` in `eval_seasons`, models are calibrated ONLY on seasons `< S`
    and evaluated on season `S`.
    """
    frames: list[pl.DataFrame] = []

    for season in eval_seasons:
        train_df = dataset.filter(pl.col("season") < season)
        test_df = dataset.filter(pl.col("season") == season)
        if test_df.is_empty() or train_df.is_empty():
            continue

        y_train = train_df["home_win"].to_numpy()
        m_train = train_df["actual_margin"].to_numpy()

        # 1. SOS Efficiency (AdjEM diff + HCA)
        sos_cols = ["adj_em_diff", "hca_sign"]
        sos_prob, sos_spread = _fit_predict_linear_pair(
            train_df.select(sos_cols).to_numpy(),
            y_train,
            m_train,
            test_df.select(sos_cols).to_numpy(),
            c_reg=1.0,
            ridge_alpha=10.0,
        )

        # 2. Hybrid Efficiency + Roster Concentration + Four Factors
        hyb_prob, hyb_spread = _fit_predict_linear_pair(
            train_df.select(list(HYBRID_FEATURE_COLS)).to_numpy(),
            y_train,
            m_train,
            test_df.select(list(HYBRID_FEATURE_COLS)).to_numpy(),
            c_reg=0.5,
            ridge_alpha=50.0,
        )

        # 3. Human AP / Seed (trained on prior seasons with AP/Seed labels, else analytic prior)
        ap_train = train_df.filter(pl.col("is_ap_ranked_game") | pl.col("is_ncaa_seeded_game"))
        test_rank_x = test_df.select(["human_rank_diff", "hca_sign"]).to_numpy()
        if len(ap_train) >= 20:
            ap_prob, ap_spread = _fit_predict_linear_pair(
                ap_train.select(["human_rank_diff", "hca_sign"]).to_numpy(),
                ap_train["home_win"].to_numpy(),
                ap_train["actual_margin"].to_numpy(),
                test_rank_x,
                c_reg=1.0,
                ridge_alpha=10.0,
            )
        else:
            ap_prob, ap_spread = _analytic_ap_seed_prior(
                test_rank_x[:, 0],
                test_rank_x[:, 1],
            )

        # 4. Poll + Efficiency Ensemble (fixed out-of-sample 0.35 Human + 0.65 SOS Efficiency)
        ens_prob = 0.35 * ap_prob + 0.65 * sos_prob
        ens_spread = 0.35 * ap_spread + 0.65 * sos_spread

        frames.append(
            test_df.with_columns(
                pl.Series("pred_ap_seed_prob", ap_prob),
                pl.Series("pred_ap_seed_spread", ap_spread),
                pl.Series("pred_sos_eff_prob", sos_prob),
                pl.Series("pred_sos_eff_spread", sos_spread),
                pl.Series("pred_hybrid_prob", hyb_prob),
                pl.Series("pred_hybrid_spread", hyb_spread),
                pl.Series("pred_ensemble_prob", ens_prob),
                pl.Series("pred_ensemble_spread", ens_spread),
            )
        )

    if not frames:
        return dataset.head(0)
    return pl.concat(frames).sort(["season", "game_date", "game_id"])


def _evaluate_cohort(df: pl.DataFrame, include_human_models: bool = True) -> dict[str, Any]:
    """Evaluate all relevant models on a filtered game cohort."""
    if df.is_empty():
        return {"n_games": 0, "models": {}}

    y = df["home_win"].to_numpy()
    margin = df["actual_margin"].to_numpy()
    ap_prob = df["pred_ap_seed_prob"].to_numpy() if include_human_models else None

    models: dict[str, Any] = {}
    if include_human_models:
        models["ap_seed"] = compute_model_metrics(
            y,
            margin,
            df["pred_ap_seed_prob"].to_numpy(),
            df["pred_ap_seed_spread"].to_numpy(),
            ap_seed_prob=None,
        )
    models["sos_efficiency"] = compute_model_metrics(
        y,
        margin,
        df["pred_sos_eff_prob"].to_numpy(),
        df["pred_sos_eff_spread"].to_numpy(),
        ap_seed_prob=ap_prob,
    )
    models["hybrid_roster"] = compute_model_metrics(
        y,
        margin,
        df["pred_hybrid_prob"].to_numpy(),
        df["pred_hybrid_spread"].to_numpy(),
        ap_seed_prob=ap_prob,
    )
    if include_human_models:
        models["poll_efficiency_ensemble"] = compute_model_metrics(
            y,
            margin,
            df["pred_ensemble_prob"].to_numpy(),
            df["pred_ensemble_spread"].to_numpy(),
            ap_seed_prob=ap_prob,
        )

    return {"n_games": int(len(df)), "models": models}


def compute_ingame_vs_pregame_star_test(
    pred_tourney: pl.DataFrame,
    game_box: pl.DataFrame,
) -> dict[str, Any]:
    """Compare in-game (contemporaneous) vs strictly pre-game top1_scoring_share.

    Honest hypothesis test in NCAA Tournament games: measures whether in-game
    star scoring concentration correlates with outcomes differently from
    strictly pre-game roster concentration.
    """
    if pred_tourney.is_empty() or game_box.is_empty():
        return {"n_games": 0, "available": False}

    tourney_ids = pred_tourney["game_id"].unique().to_list()
    gb_t = game_box.filter(pl.col("game_id").is_in(tourney_ids))
    if gb_t.is_empty():
        return {"n_games": 0, "available": False}

    team_ingame = (
        gb_t.with_columns(pl.col("points").fill_null(0).cast(pl.Float64).alias("_pts"))
        .group_by(["game_id", "team_id"])
        .agg(
            pl.col("_pts").max().alias("_max_pts"),
            pl.col("_pts").sum().alias("_tot_pts"),
        )
        .with_columns(
            pl.when(pl.col("_tot_pts") > 0)
            .then(pl.col("_max_pts") / pl.col("_tot_pts"))
            .otherwise(None)
            .alias("ingame_top1_share")
        )
        .select(["game_id", "team_id", "ingame_top1_share"])
    )

    joined = (
        pred_tourney.join(
            team_ingame.rename({"team_id": "home_id", "ingame_top1_share": "home_ingame_top1"}),
            on=["game_id", "home_id"],
            how="left",
        )
        .join(
            team_ingame.rename({"team_id": "away_id", "ingame_top1_share": "away_ingame_top1"}),
            on=["game_id", "away_id"],
            how="left",
        )
        .with_columns(
            (pl.col("home_ingame_top1") - pl.col("away_ingame_top1")).alias("ingame_top1_diff")
        )
        .filter(pl.col("ingame_top1_diff").is_not_null() & pl.col("top1_share_diff").is_not_null())
    )

    if len(joined) < 10:
        return {"n_games": int(len(joined)), "available": False}

    y = joined["home_win"].to_numpy()
    ingame_diff = joined["ingame_top1_diff"].to_numpy()
    pregame_diff = joined["top1_share_diff"].to_numpy()

    ingame_corr = float(np.corrcoef(ingame_diff, y)[0, 1]) if np.std(ingame_diff) > 0 else 0.0
    pregame_corr = float(np.corrcoef(pregame_diff, y)[0, 1]) if np.std(pregame_diff) > 0 else 0.0

    # Paired bootstrap on |corr| difference (in-game vs pre-game)
    rng = np.random.default_rng(42)
    n = len(y)
    boot_diffs = np.empty(2000, dtype=np.float64)
    for i in range(2000):
        idx = rng.integers(0, n, size=n)
        yi = y[idx]
        ig = ingame_diff[idx]
        pg = pregame_diff[idx]
        c_ig = abs(float(np.corrcoef(ig, yi)[0, 1])) if np.std(ig) > 0 and np.std(yi) > 0 else 0.0
        c_pg = abs(float(np.corrcoef(pg, yi)[0, 1])) if np.std(pg) > 0 and np.std(yi) > 0 else 0.0
        boot_diffs[i] = c_ig - c_pg

    return {
        "n_games": int(n),
        "available": True,
        "ingame_top1_diff_corr_with_win": round(ingame_corr, 4),
        "pregame_top1_diff_corr_with_win": round(pregame_corr, 4),
        "abs_corr_delta_ingame_minus_pregame": round(abs(ingame_corr) - abs(pregame_corr), 4),
        "abs_corr_delta_ci_95": [
            round(float(np.percentile(boot_diffs, 2.5)), 4),
            round(float(np.percentile(boot_diffs, 97.5)), 4),
        ],
    }


def _load_barttorvik_reference(
    eval_seasons: tuple[int, ...],
    teams_df: pl.DataFrame,
    team_season_df: pl.DataFrame,
    pred_ncaa: pl.DataFrame,
    cache_dir: str | Path | None = None,
    allow_network: bool = False,
) -> dict[str, Any]:
    """Load BartTorvik season-end reference snapshots (from cache or optional network)."""
    bt_frames: list[pl.DataFrame] = []
    for yr in eval_seasons:
        cache_file = Path(cache_dir) / f"barttorvik_ncaaw_{yr}.csv" if cache_dir else None
        if cache_file is not None and cache_file.exists():
            bt_frames.append(fetch_barttorvik_season(yr, cache_dir=cache_dir))
        elif allow_network:
            try:
                bt_frames.append(fetch_barttorvik_season(yr, cache_dir=cache_dir))
            except RuntimeError:
                continue

    if not bt_frames:
        return {
            "available": False,
            "is_season_end_snapshot": True,
            "snapshot_type": SNAPSHOT_TYPE,
            "note": "BartTorvik CSVs unavailable offline; benchmark remains strictly pre-game.",
        }

    bt_all = pl.concat(bt_frames)
    bt_xwalk = build_barttorvik_crosswalk(bt_all, teams_df).filter(pl.col("team_id").is_not_null())

    # Season-level rank correlation vs our pre-game AdjEM
    season_corrs: dict[str, Any] = {}
    for yr in eval_seasons:
        bt_yr = bt_xwalk.filter(pl.col("season") == yr).select(
            ["team_id", "bt_rank", "bt_adj_em", "bt_barthag"]
        )
        ts_yr = team_season_df.filter(pl.col("season") == yr).select(["team_id", "adj_em"])
        joined = bt_yr.join(ts_yr, on="team_id", how="inner").filter(
            pl.col("bt_adj_em").is_not_null() & pl.col("adj_em").is_not_null()
        )
        if len(joined) >= 20:
            rho, pval = spearmanr(joined["adj_em"].to_numpy(), joined["bt_adj_em"].to_numpy())
            season_corrs[str(yr)] = {
                "n_matched_teams": int(len(joined)),
                "spearman_rho_adj_em": round(float(rho), 4),
                "p_value": round(float(pval), 6),
            }

    # March Madness game-level accuracy (explicitly tagged season-end snapshot!)
    ncaa_eval: dict[str, Any] = {"n_games": 0, "accuracy": None}
    if not pred_ncaa.is_empty():
        bt_home = bt_xwalk.select(
            ["season", pl.col("team_id").alias("home_id"), pl.col("bt_adj_em").alias("home_bt_em")]
        )
        bt_away = bt_xwalk.select(
            ["season", pl.col("team_id").alias("away_id"), pl.col("bt_adj_em").alias("away_bt_em")]
        )
        bt_games = (
            pred_ncaa.join(bt_home, on=["season", "home_id"], how="inner")
            .join(bt_away, on=["season", "away_id"], how="inner")
            .filter(pl.col("home_bt_em").is_not_null() & pl.col("away_bt_em").is_not_null())
        )
        if not bt_games.is_empty():
            bt_pick = (bt_games["home_bt_em"] >= bt_games["away_bt_em"]).to_numpy()
            y = (bt_games["home_win"] == 1.0).to_numpy()
            ncaa_eval = {
                "n_games": int(len(bt_games)),
                "accuracy": round(float(np.mean(bt_pick == y)), 4),
            }

    return {
        "available": True,
        "is_season_end_snapshot": True,
        "snapshot_type": SNAPSHOT_TYPE,
        "seasons_loaded": sorted(bt_xwalk["season"].unique().to_list()),
        "season_rank_correlation": season_corrs,
        "ncaa_tournament_snapshot_eval": ncaa_eval,
        "crosswalk_df": bt_xwalk,
    }


def _attach_official_system_probs(
    pred_df: pl.DataFrame,
    official_rankings: pl.DataFrame,
) -> pl.DataFrame:
    """Attach strictly walk-forward `pred_net_wab_prob`, `pred_ncaa_rpi_prob`, `pred_elo_prob`."""
    if pred_df.is_empty():
        return pred_df.with_columns(
            pl.lit(0.5, dtype=pl.Float64).alias("pred_net_wab_prob"),
            pl.lit(0.5, dtype=pl.Float64).alias("pred_ncaa_rpi_prob"),
            pl.lit(0.5, dtype=pl.Float64).alias("pred_elo_prob"),
        )

    sys_cols = ["net_wab", "ncaa_rpi", "elo_rating"]
    home_off = official_rankings.select(
        [
            "season",
            pl.col("team_id").alias("home_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_h_{c}") for c in sys_cols],
        ]
    )
    away_off = official_rankings.select(
        [
            "season",
            pl.col("team_id").alias("away_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_a_{c}") for c in sys_cols],
        ]
    )

    fallbacks = {"net_wab": 0.0, "ncaa_rpi": 0.5, "elo_rating": 1500.0}
    joined = (
        pred_df.join(home_off, on=["season", "home_id", "game_date"], how="left")
        .join(away_off, on=["season", "away_id", "game_date"], how="left")
        .with_columns(
            [
                (
                    pl.col(f"_h_{c}").fill_null(fallbacks[c])
                    - pl.col(f"_a_{c}").fill_null(fallbacks[c])
                ).alias(f"_diff_{c}")
                for c in sys_cols
            ]
        )
    )

    seasons = sorted(int(s) for s in joined["season"].unique().to_list())
    frames: list[pl.DataFrame] = []
    prob_map = {
        "net_wab": "pred_net_wab_prob",
        "ncaa_rpi": "pred_ncaa_rpi_prob",
        "elo_rating": "pred_elo_prob",
    }
    analytic_scales = {"net_wab": 0.25, "ncaa_rpi": 8.0, "elo_rating": 1.0 / 173.7178}

    for s in seasons:
        test_s = joined.filter(pl.col("season") == s)
        train_s = joined.filter(pl.col("season") < s)
        new_cols: list[pl.Series] = []
        for col in sys_cols:
            diff_col = f"_diff_{col}"
            x_test = np.column_stack(
                [
                    test_s[diff_col].to_numpy().astype(np.float64),
                    test_s["hca_sign"].to_numpy().astype(np.float64),
                ]
            )
            if len(train_s) >= 20 and train_s["home_win"].n_unique() >= 2:
                x_tr = np.column_stack(
                    [
                        train_s[diff_col].to_numpy().astype(np.float64),
                        train_s["hca_sign"].to_numpy().astype(np.float64),
                    ]
                )
                y_tr = train_s["home_win"].to_numpy().astype(np.float64)
                clf = Pipeline(
                    [
                        ("imp", SimpleImputer(strategy="median")),
                        ("scaler", StandardScaler()),
                        ("lr", LogisticRegression(C=1.0, max_iter=500)),
                    ]
                )
                clf.fit(x_tr, y_tr)
                probs = clf.predict_proba(x_test)[:, 1]
            else:
                logit = analytic_scales[col] * x_test[:, 0] + 0.55 * x_test[:, 1]
                probs = 1.0 / (1.0 + np.exp(-np.clip(logit, -20.0, 20.0)))
            new_cols.append(pl.Series(prob_map[col], _clip_probs(probs)))
        frames.append(test_s.with_columns(new_cols))

    drop_cols = (
        [f"_h_{c}" for c in sys_cols]
        + [f"_a_{c}" for c in sys_cols]
        + [f"_diff_{c}" for c in sys_cols]
    )
    return pl.concat(frames).drop(drop_cols).sort(["season", "game_date", "game_id"])


def _build_team_season_snapshots(
    games: pl.DataFrame,
    efficiency: pl.DataFrame,
    roster: pl.DataFrame,
    teams_df: pl.DataFrame,
    team_signals_df: pl.DataFrame | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Build strictly pre-tournament D1 team-season feature snapshots."""
    ncaa_g = games.filter(
        (pl.col("season_type") == config.postseason_type)
        & (pl.col("tournament_id") == config.ncaa_tournament_id)
    )
    tourney_start = ncaa_g.group_by("season").agg(
        pl.col("game_date").min().alias("min_tourney_date")
    )

    def _pre_tourney(df: pl.DataFrame) -> pl.DataFrame:
        return (
            df.join(tourney_start, on="season", how="left")
            .filter(
                pl.col("min_tourney_date").is_null()
                | (pl.col("game_date") < pl.col("min_tourney_date"))
            )
            .drop("min_tourney_date")
        )

    def _agg_wl(
        df: pl.DataFrame,
        wins_col: str,
        losses_col: str,
        gp_col: str | None,
    ) -> pl.DataFrame:
        home_wl = df.select(
            [
                "season",
                pl.col("home_id").alias("team_id"),
                (pl.col("home_score") > pl.col("away_score")).cast(pl.Int64).alias("win"),
            ]
        )
        away_wl = df.select(
            [
                "season",
                pl.col("away_id").alias("team_id"),
                (pl.col("away_score") > pl.col("home_score")).cast(pl.Int64).alias("win"),
            ]
        )
        aggs = [
            pl.col("win").sum().alias(wins_col),
            (pl.len() - pl.col("win").sum()).alias(losses_col),
        ]
        if gp_col is not None:
            aggs.append(pl.len().alias(gp_col))
        return pl.concat([home_wl, away_wl]).group_by(["season", "team_id"]).agg(aggs)

    pre_games = _pre_tourney(games)
    wl = _agg_wl(pre_games, "wins", "losses", "games_played")
    final_wl = _agg_wl(games, "final_wins", "final_losses", None)

    # Latest pre-tournament efficiency & roster snapshot per (season, team_id)
    latest_eff = (
        _pre_tourney(efficiency)
        .sort(["season", "team_id", "game_date"])
        .group_by(["season", "team_id"])
        .last()
    )
    latest_ros = (
        _pre_tourney(roster)
        .sort(["season", "team_id", "game_date"])
        .group_by(["season", "team_id"])
        .last()
    )

    # Best/latest AP rank (season_type == 2) & NCAA seed (season_type == 3, tournament_id == 22)
    reg_home = games.filter(pl.col("season_type") == config.regular_season_type).select(
        [
            "season",
            "game_date",
            pl.col("home_id").alias("team_id"),
            pl.col("home_current_rank").alias("rank"),
        ]
    )
    reg_away = games.filter(pl.col("season_type") == config.regular_season_type).select(
        [
            "season",
            "game_date",
            pl.col("away_id").alias("team_id"),
            pl.col("away_current_rank").alias("rank"),
        ]
    )
    latest_ap = (
        pl.concat([reg_home, reg_away])
        .filter(pl.col("rank") <= 25.0)
        .sort(["season", "team_id", "game_date"])
        .group_by(["season", "team_id"])
        .last()
        .select(["season", "team_id", pl.col("rank").cast(pl.Int64).alias("ap_rank")])
    )

    ncaa_teams = (
        pl.concat(
            [
                ncaa_g.select(
                    [
                        "season",
                        pl.col("home_id").alias("team_id"),
                        pl.col("home_current_rank").alias("seed"),
                    ]
                ),
                ncaa_g.select(
                    [
                        "season",
                        pl.col("away_id").alias("team_id"),
                        pl.col("away_current_rank").alias("seed"),
                    ]
                ),
            ]
        )
        .group_by(["season", "team_id"])
        .agg(
            pl.lit(True).alias("made_ncaa_tournament"),
            pl.col("seed")
            .filter(pl.col("seed") < config.unranked_sentinel)
            .min()
            .cast(pl.Int64)
            .alias("ncaa_seed"),
        )
    )

    team_meta = teams_df.select(
        [
            "team_id",
            "display_name",
            "abbreviation",
            "conference_id",
            "conference_short_name",
        ]
    ).filter(pl.col("display_name").is_not_null())

    base = (
        latest_eff.join(latest_ros, on=["season", "team_id"], how="left")
        .join(wl, on=["season", "team_id"], how="left")
        .join(final_wl, on=["season", "team_id"], how="left")
        .join(latest_ap, on=["season", "team_id"], how="left")
        .join(ncaa_teams, on=["season", "team_id"], how="left")
        .join(team_meta, on="team_id", how="inner")
    )

    if team_signals_df is not None and not team_signals_df.is_empty():
        latest_sigs = (
            _pre_tourney(team_signals_df)
            .sort(["season", "team_id", "game_date"])
            .group_by(["season", "team_id"])
            .last()
            .drop("game_date")
        )
        sig_keep = [c for c in INGREDIENT_ORDER if c in latest_sigs.columns]
        base = base.join(
            latest_sigs.select(["season", "team_id", *sig_keep]),
            on=["season", "team_id"],
            how="left",
        )

    return base.with_columns(
        pl.col("made_ncaa_tournament").fill_null(False),
        pl.col("adj_em")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("adj_em_rank"),
    )


def _build_all_team_seasons(
    team_seasons_df: pl.DataFrame,
    bt_xwalk: pl.DataFrame | None,
) -> list[dict[str, Any]]:
    """Build pure D1 team-seasons (2017–2026) with compact 20-signal percentiles & 4 ranks."""
    sub = team_seasons_df

    if bt_xwalk is not None and not bt_xwalk.is_empty():
        bt_sub = bt_xwalk.select(["season", "team_id", "bt_rank", "bt_adj_em"])
        sub = sub.join(bt_sub, on=["season", "team_id"], how="left")
    else:
        sub = sub.with_columns(
            pl.lit(None, dtype=pl.Int64).alias("bt_rank"),
            pl.lit(None, dtype=pl.Float64).alias("bt_adj_em"),
        )

    def _col_or_null(name: str) -> pl.Expr:
        return (
            pl.col(name).cast(pl.Float64) if name in sub.columns else pl.lit(None, dtype=pl.Float64)
        )

    sub = sub.with_columns(
        pl.when((pl.col("wins").fill_null(0) + pl.col("losses").fill_null(0)) > 0)
        .then(
            pl.col("wins").fill_null(0).cast(pl.Float64)
            / (pl.col("wins").fill_null(0) + pl.col("losses").fill_null(0)).cast(pl.Float64)
        )
        .otherwise(None)
        .alias("_win_pct"),
        pl.when(pl.col("ap_rank").is_not_null())
        .then(68.0 - pl.col("ap_rank").cast(pl.Float64))
        .when(pl.col("ncaa_seed").is_not_null())
        .then(68.0 - ((pl.col("ncaa_seed").cast(pl.Float64) - 1.0) * 4.0 + 2.0))
        .otherwise(0.0)
        .alias("_ing_ap_seed_prior"),
        _col_or_null("net_wab").alias("_ing_net_wab"),
        _col_or_null("ncaa_rpi").alias("_ing_ncaa_rpi"),
        _col_or_null("elo_rating").alias("_ing_elo_rating"),
        _col_or_null("adj_o").alias("_ing_off_eff"),
        (-_col_or_null("adj_d")).alias("_ing_def_eff"),
        _col_or_null("efg_margin").alias("_ing_efg_margin"),
        _col_or_null("turnover_margin").alias("_ing_turnover_margin"),
        _col_or_null("reb_ftr_edge").alias("_ing_reb_ftr_edge"),
        _col_or_null("sos").alias("_ing_sos"),
        _col_or_null("road_neutral_win_pct").alias("_ing_road_neutral_win_pct"),
        _col_or_null("clutch_win_pct").alias("_ing_clutch_win_pct"),
        _col_or_null("march_pedigree").alias("_ing_march_pedigree"),
        _col_or_null("momentum_last10").alias("_ing_momentum_last10"),
        (-_col_or_null("net_eff_std")).alias("_ing_consistency"),
        _col_or_null("bench_points_share").alias("_ing_bench_depth"),
        _col_or_null("top1_scoring_share").alias("_ing_star_reliance"),
        _col_or_null("returning_pts_share").alias("_ing_homegrown_returning"),
        _col_or_null("transfer_pts_share").alias("_ing_transfer_experience"),
    ).with_columns(
        pl.col("_win_pct").alias("_ing_win_pct"),
        pl.col("_win_pct")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("win_pct_rank"),
        pl.col("_ing_ap_seed_prior")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("ap_seed_rank"),
        pl.col("_ing_net_wab")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("net_wab_rank"),
        pl.col("_ing_ncaa_rpi")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("rpi_rank"),
        pl.col("_ing_elo_rating")
        .rank(method="ordinal", descending=True)
        .over("season")
        .cast(pl.Int64)
        .alias("elo_rank"),
    )

    # Compute within-season 0..100 percentiles for all 20 ingredients
    pct_exprs: list[pl.Expr] = []
    for ing_key in INGREDIENT_ORDER:
        src_col = f"_ing_{ing_key}"
        n_valid = pl.col(src_col).is_not_null().sum().over("season")
        rk = pl.col(src_col).rank(method="average", descending=False).over("season")
        pct = (
            pl.when(pl.col(src_col).is_null())
            .then(50.0)
            .when(n_valid > 1)
            .then(((rk - 1.0) / (n_valid.cast(pl.Float64) - 1.0)) * 100.0)
            .otherwise(50.0)
            .alias(f"_pct_{ing_key}")
        )
        pct_exprs.append(pct)

    sub = sub.with_columns(pct_exprs)

    records: list[dict[str, Any]] = []
    for row in sub.sort(["season", "adj_em_rank"]).iter_rows(named=True):
        ap_rank = row.get("ap_rank")
        ncaa_seed = row.get("ncaa_seed")
        adj_em_rank = int(row["adj_em_rank"])
        if ap_rank is not None:
            human_equiv: int | None = int(ap_rank)
        elif ncaa_seed is not None:
            human_equiv = int((ncaa_seed - 1) * 4 + 2)
        else:
            human_equiv = None

        if human_equiv is not None:
            gap: int | None = human_equiv - adj_em_rank
            if gap >= 5:
                val_label = "undervalued"
            elif gap <= -5:
                val_label = "overvalued"
            else:
                val_label = "fairly_valued"
        else:
            gap = None
            val_label = "unranked"

        wins = int(row["wins"] or 0)
        losses = int(row["losses"] or 0)
        final_wins = int(row.get("final_wins") if row.get("final_wins") is not None else wins)
        final_losses = int(
            row.get("final_losses") if row.get("final_losses") is not None else losses
        )
        total_g = wins + losses
        pcts = [int(round(float(row[f"_pct_{k}"]))) for k in INGREDIENT_ORDER]
        rec: dict[str, Any] = {
            "season": int(row["season"]),
            "team_id": int(row["team_id"]),
            "team_name": row.get("display_name"),
            "abbreviation": row.get("abbreviation"),
            "conference": row.get("conference_short_name"),
            "wins": wins,
            "losses": losses,
            "final_wins": final_wins,
            "final_losses": final_losses,
            "win_pct": round(wins / total_g, 3) if total_g > 0 else None,
            "win_pct_rank": int(row["win_pct_rank"])
            if row.get("win_pct_rank") is not None
            else None,
            "ap_seed_rank": int(row["ap_seed_rank"])
            if row.get("ap_seed_rank") is not None
            else None,
            "net_wab_rank": int(row["net_wab_rank"])
            if row.get("net_wab_rank") is not None
            else None,
            "rpi_rank": int(row["rpi_rank"]) if row.get("rpi_rank") is not None else None,
            "elo_rank": int(row["elo_rank"]) if row.get("elo_rank") is not None else None,
            "made_ncaa_tournament": bool(row.get("made_ncaa_tournament")),
            "adj_em_rank": adj_em_rank,
            "valuation": val_label,
            "adj_o": _safe_float(row.get("adj_o"), 1),
            "adj_d": _safe_float(row.get("adj_d"), 1),
            "adj_em": _safe_float(row.get("adj_em"), 1),
            "sos": _safe_float(row.get("sos"), 1),
            "top1_scoring_share": _safe_float(row.get("top1_scoring_share"), 2),
            "bench_points_share": _safe_float(row.get("bench_points_share"), 2),
            "returning_pts_share": _safe_float(row.get("returning_pts_share"), 2),
            "transfer_pts_share": _safe_float(row.get("transfer_pts_share"), 2),
            "net_eff_std": _safe_float(row.get("net_eff_std"), 1),
            "pcts": pcts,
        }
        if ap_rank is not None:
            rec["ap_rank"] = int(ap_rank)
        if ncaa_seed is not None:
            rec["ncaa_seed"] = int(ncaa_seed)
        if human_equiv is not None:
            rec["human_rank_equiv"] = human_equiv
        if gap is not None:
            rec["mispricing_gap"] = gap
        if row.get("bt_rank") is not None:
            rec["bt_rank_snapshot"] = int(row["bt_rank"])
        if row.get("bt_adj_em") is not None:
            rec["bt_adj_em_snapshot"] = _safe_float(row.get("bt_adj_em"), 2)
        records.append(rec)
    return records


def _build_notable_games(
    pred_18_26: pl.DataFrame,
    pred_24_26: pl.DataFrame,
    bracket_trees: dict[str, Any],
    max_reg_rows: int = 250,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> list[dict[str, Any]]:
    """Build all March Madness games (2018-2026) + top 250 Reg/Conf Tourney notable matchups."""
    round_by_gid: dict[int, str] = {}
    for tree in bracket_trees.get("trees", {}).values():
        for node in tree.get("nodes", []):
            round_by_gid[int(node["game_id"])] = str(node["round_label"])

    def _row_to_dict(row: dict[str, Any], ctx: str) -> dict[str, Any]:
        home_win = row["home_win"] == 1.0
        h_rank = row.get("home_current_rank")
        a_rank = row.get("away_current_rank")
        h_seed = int(h_rank) if h_rank is not None and h_rank < config.unranked_sentinel else None
        a_seed = int(a_rank) if a_rank is not None and a_rank < config.unranked_sentinel else None
        ap_p = row.get("pred_ap_seed_prob")
        sos_p = row.get("pred_sos_eff_prob")
        disagree = (
            (sos_p >= 0.5) != (ap_p >= 0.5) if (sos_p is not None and ap_p is not None) else False
        )
        upset = (ap_p >= 0.5) != home_win if ap_p is not None else False
        rec: dict[str, Any] = {
            "game_id": int(row["game_id"]),
            "season": int(row["season"]),
            "game_date": row["game_date"].isoformat(),
            "context": ctx,
            "is_ncaa_tournament": bool(row["is_ncaa_tourney"]),
            "home_team": row.get("home_display_name"),
            "away_team": row.get("away_display_name"),
            "home_score": int(row["home_score"]),
            "away_score": int(row["away_score"]),
            "winner": row.get("home_display_name") if home_win else row.get("away_display_name"),
            "home_adj_em": _safe_float(row.get("home_adj_em"), 2),
            "away_adj_em": _safe_float(row.get("away_adj_em"), 2),
            "ap_seed_home_prob": _safe_float(ap_p, 3),
            "net_wab_home_prob": _safe_float(row.get("pred_net_wab_prob"), 3),
            "ncaa_rpi_home_prob": _safe_float(row.get("pred_ncaa_rpi_prob"), 3),
            "elo_home_prob": _safe_float(row.get("pred_elo_prob"), 3),
            "sos_eff_home_prob": _safe_float(sos_p, 3),
            "hybrid_roster_home_prob": _safe_float(row.get("pred_hybrid_prob"), 3),
            "ensemble_home_prob": _safe_float(row.get("pred_ensemble_prob"), 3),
            "disagreement": bool(disagree),
            "upset": bool(upset),
        }
        if row["is_ncaa_tourney"]:
            rec["round_label"] = round_by_gid.get(int(row["game_id"]))
        if h_seed is not None:
            rec["home_rank_or_seed"] = h_seed
        if a_seed is not None:
            rec["away_rank_or_seed"] = a_seed
        return rec

    records: list[dict[str, Any]] = []
    mm_df = pred_18_26.filter(pl.col("is_ncaa_tourney")).sort(["season", "game_date", "game_id"])
    for row in mm_df.iter_rows(named=True):
        records.append(_row_to_dict(row, "march_madness"))

    non_mm = pred_24_26.filter(~pl.col("is_ncaa_tourney")).with_columns(
        identify_conference_tournament_expr(pred_24_26.columns, config=config),
        (
            (pl.col("home_id") == PURDUE_TEAM_ID)
            | (pl.col("away_id") == PURDUE_TEAM_ID)
            | (pl.col("home_conference_id") == BIG_TEN_CONFERENCE_ID)
            | (pl.col("away_conference_id") == BIG_TEN_CONFERENCE_ID)
        ).alias("_is_b10_or_pur"),
        ((pl.col("pred_ap_seed_prob") >= 0.5) != (pl.col("home_win") == 1.0)).alias("_upset"),
        ((pl.col("pred_sos_eff_prob") >= 0.5) != (pl.col("pred_ap_seed_prob") >= 0.5)).alias(
            "_disagree"
        ),
        (pl.col("pred_sos_eff_prob") - pl.col("pred_ap_seed_prob")).abs().alias("_gap"),
    )

    notable_reg = (
        non_mm.filter(
            pl.col("_upset")
            | pl.col("_disagree")
            | (pl.col("home_id") == PURDUE_TEAM_ID)
            | (pl.col("away_id") == PURDUE_TEAM_ID)
        )
        .sort(
            ["_upset", "_disagree", "is_conf_tourney", "_is_b10_or_pur", "_gap"],
            descending=[True, True, True, True, True],
        )
        .head(max_reg_rows)
    )
    for row in notable_reg.iter_rows(named=True):
        ctx = "conference_tournaments" if row["is_conf_tourney"] else "regular_season"
        records.append(_row_to_dict(row, ctx))

    return records


def _build_purdue_spotlight(team_seasons_df: pl.DataFrame) -> dict[str, Any]:
    """Build Purdue & Big Ten Spotlight dataset across 2017–2026."""
    b10 = team_seasons_df.filter(pl.col("conference_id") == BIG_TEN_CONFERENCE_ID)
    seasons = sorted(b10["season"].unique().to_list())
    yearly: list[dict[str, Any]] = []

    for season in seasons:
        s_b10 = b10.filter(pl.col("season") == season).sort("adj_em", descending=True)
        purdue_rows = s_b10.filter(pl.col("team_id") == PURDUE_TEAM_ID)
        if purdue_rows.is_empty():
            continue
        p = purdue_rows.row(0, named=True)
        b10_ids = s_b10["team_id"].to_list()
        b10_rank = b10_ids.index(PURDUE_TEAM_ID) + 1

        tourney_b10 = s_b10.filter(pl.col("made_ncaa_tournament"))
        b10_med_em = float(s_b10["adj_em"].median()) if not s_b10.is_empty() else None
        b10_med_o = float(s_b10["adj_o"].median()) if not s_b10.is_empty() else None
        b10_med_d = float(s_b10["adj_d"].median()) if not s_b10.is_empty() else None
        t_mean_em = float(tourney_b10["adj_em"].mean()) if not tourney_b10.is_empty() else None
        t_min_em = float(tourney_b10["adj_em"].min()) if not tourney_b10.is_empty() else None

        wins = int(p["wins"] or 0)
        losses = int(p["losses"] or 0)
        tot = wins + losses

        peers = [
            {
                "team_id": int(r["team_id"]),
                "team_name": r.get("display_name"),
                "adj_o": _safe_float(r.get("adj_o"), 2),
                "adj_d": _safe_float(r.get("adj_d"), 2),
                "adj_em": _safe_float(r.get("adj_em"), 2),
                "sos": _safe_float(r.get("sos"), 2),
                "wins": int(r["wins"] or 0),
                "losses": int(r["losses"] or 0),
                "made_ncaa_tournament": bool(r["made_ncaa_tournament"]),
            }
            for r in s_b10.iter_rows(named=True)
        ]

        yearly.append(
            {
                "season": int(season),
                "purdue": {
                    "team_id": PURDUE_TEAM_ID,
                    "wins": wins,
                    "losses": losses,
                    "win_pct": round(wins / tot, 4) if tot > 0 else None,
                    "adj_o": _safe_float(p.get("adj_o"), 2),
                    "adj_d": _safe_float(p.get("adj_d"), 2),
                    "adj_em": _safe_float(p.get("adj_em"), 2),
                    "sos": _safe_float(p.get("sos"), 2),
                    "adj_em_rank": int(p["adj_em_rank"]),
                    "big_ten_rank": b10_rank,
                    "made_ncaa_tournament": bool(p["made_ncaa_tournament"]),
                    "efg_off": _safe_float(p.get("efg_off"), 4),
                    "tov_off": _safe_float(p.get("tov_off"), 4),
                    "orb_off": _safe_float(p.get("orb_off"), 4),
                    "ftr_off": _safe_float(p.get("ftr_off"), 4),
                    "efg_def": _safe_float(p.get("efg_def"), 4),
                    "tov_def": _safe_float(p.get("tov_def"), 4),
                    "top1_scoring_share": _safe_float(p.get("top1_scoring_share"), 4),
                    "top2_scoring_share": _safe_float(p.get("top2_scoring_share"), 4),
                    "scoring_hhi": _safe_float(p.get("scoring_hhi"), 4),
                    "bench_points_share": _safe_float(p.get("bench_points_share"), 4),
                    "net_eff_std": _safe_float(p.get("net_eff_std"), 2),
                },
                "big_ten_benchmarks": {
                    "n_teams": int(len(s_b10)),
                    "n_ncaa_tourney_teams": int(len(tourney_b10)),
                    "b10_median_adj_em": _safe_float(b10_med_em, 2),
                    "b10_median_adj_o": _safe_float(b10_med_o, 2),
                    "b10_median_adj_d": _safe_float(b10_med_d, 2),
                    "b10_ncaa_tourney_mean_adj_em": _safe_float(t_mean_em, 2),
                    "b10_ncaa_tourney_min_adj_em": _safe_float(t_min_em, 2),
                },
                "big_ten_teams": peers,
            }
        )

    return {
        "team_id": PURDUE_TEAM_ID,
        "team_name": "Purdue Boilermakers",
        "conference_id": BIG_TEN_CONFERENCE_ID,
        "conference_name": "Big Ten Conference",
        "seasons": yearly,
    }


def run_benchmark_pipeline(
    data_dir: str | Path | None = None,
    league_config: LeagueConfig = DEFAULT_CONFIG,
    bench_config: BenchmarkConfig = BenchmarkConfig(),
    barttorvik_cache_dir: str | Path | None = "/tmp/barttorvik_cache",
    allow_barttorvik_network: bool = False,
) -> dict[str, Any]:
    """Execute the full end-to-end walk-forward benchmark and return all 5 split contracts."""
    raw_games = load_games(data_dir, config=league_config)
    seeds_df = load_supplemental_seeds(data_dir)
    games = (
        apply_supplemental_seeds(raw_games, seeds_df, config=league_config)
        if not seeds_df.is_empty()
        else raw_games
    )
    team_box = load_team_box(data_dir, config=league_config, games_df=games)
    game_box_all = load_game_box(data_dir, config=league_config, min_season=2006)
    athlete_history = compute_athlete_prior_history(game_box_all)
    game_box = game_box_all.filter(pl.col("season") >= league_config.min_box_season)
    teams_df = load_teams(data_dir)

    efficiency = compute_walkforward_efficiency(team_box, league_config=league_config)
    roster = compute_walkforward_roster_features(
        game_box, team_box=team_box, athlete_history=athlete_history
    )

    # Group A (4 Official Rankings) + Group B & C (16 Signals)
    official_rankings = compute_official_rankings(
        games,
        team_box_df=team_box,
        eff_df=efficiency,
        seeds_df=seeds_df,
        teams_df=teams_df,
        league_config=league_config,
    )
    signals_df = compute_walkforward_signals(
        games, team_box=team_box, efficiency=efficiency, roster=roster, config=league_config
    )
    team_signals_df = official_rankings.join(
        signals_df, on=["season", "team_id", "game_date"], how="left"
    )

    dataset = build_model_dataset(games, efficiency, roster, config=league_config)

    # Walk-forward predictions for 2024–2026 and 2018–2026
    pred_24_26 = _attach_official_system_probs(
        run_walkforward_predictions(dataset, eval_seasons=bench_config.eval_seasons),
        official_rankings,
    )
    pred_18_26 = _attach_official_system_probs(
        run_walkforward_predictions(dataset, eval_seasons=bench_config.tourney_eval_seasons),
        official_rankings,
    )

    ap_reg_24_26 = pred_24_26.filter(pl.col("is_ap_ranked_game"))
    ncaa_24_26 = pred_24_26.filter(pl.col("is_ncaa_seeded_game"))
    conf_tourney_24_26 = pred_24_26.filter(
        identify_conference_tournament_expr(pred_24_26.columns, config=league_config)
    )
    ranked_and_tourney_24_26 = pred_24_26.filter(
        pl.col("is_ap_ranked_game") | pl.col("is_ncaa_seeded_game")
    )
    ncaa_18_26 = pred_18_26.filter(pl.col("is_ncaa_tourney"))

    # Paired bootstrap hypothesis tests
    bootstrap_tests = {
        "sos_eff_vs_ap_seed_ranked_24_26": paired_bootstrap_delta(
            ranked_and_tourney_24_26["home_win"].to_numpy(),
            ranked_and_tourney_24_26["pred_sos_eff_prob"].to_numpy(),
            ranked_and_tourney_24_26["pred_ap_seed_prob"].to_numpy(),
            n_bootstrap=bench_config.n_bootstrap,
            seed=bench_config.bootstrap_seed,
        ),
        "hybrid_vs_sos_eff_all_24_26": paired_bootstrap_delta(
            pred_24_26["home_win"].to_numpy(),
            pred_24_26["pred_hybrid_prob"].to_numpy(),
            pred_24_26["pred_sos_eff_prob"].to_numpy(),
            n_bootstrap=bench_config.n_bootstrap,
            seed=bench_config.bootstrap_seed,
        ),
        "hybrid_vs_sos_eff_ncaa_18_26": paired_bootstrap_delta(
            ncaa_18_26["home_win"].to_numpy(),
            ncaa_18_26["pred_hybrid_prob"].to_numpy(),
            ncaa_18_26["pred_sos_eff_prob"].to_numpy(),
            n_bootstrap=bench_config.n_bootstrap,
            seed=bench_config.bootstrap_seed,
        ),
    }

    ingame_vs_pregame_test = compute_ingame_vs_pregame_star_test(ncaa_18_26, game_box)

    # Blind-spot diagnostics across the 4 Official Rankings
    from src.diagnostics import run_blind_spot_diagnostics

    diag_df = attach_matchup_signal_diffs(ranked_and_tourney_24_26, signals_df)
    blind_spot_diagnostics = run_blind_spot_diagnostics(diag_df, teams_df=teams_df)

    team_seasons_df = _build_team_season_snapshots(
        games,
        efficiency,
        roster,
        teams_df,
        team_signals_df=team_signals_df,
        config=league_config,
    )

    bt_result = _load_barttorvik_reference(
        eval_seasons=bench_config.eval_seasons,
        teams_df=teams_df,
        team_season_df=team_seasons_df,
        pred_ncaa=ncaa_24_26,
        cache_dir=barttorvik_cache_dir,
        allow_network=allow_barttorvik_network,
    )
    bt_xwalk = bt_result.pop("crosswalk_df", None)

    summary_and_diagnostics = {
        "eval_seasons": list(bench_config.eval_seasons),
        "tourney_eval_seasons": list(bench_config.tourney_eval_seasons),
        "cohorts": {
            "combined_ranked_and_tourney_24_26": _evaluate_cohort(
                ranked_and_tourney_24_26, include_human_models=True
            ),
            "ap_top25_regular_season_24_26": _evaluate_cohort(
                ap_reg_24_26, include_human_models=True
            ),
            "conference_tournaments_24_26": _evaluate_cohort(
                conf_tourney_24_26, include_human_models=True
            ),
            "ncaa_tournament_24_26": _evaluate_cohort(ncaa_24_26, include_human_models=True),
            "all_games_24_26": _evaluate_cohort(pred_24_26, include_human_models=False),
            "ncaa_tournament_18_26": _evaluate_cohort(ncaa_18_26, include_human_models=False),
        },
        "hypothesis_tests": {
            "paired_bootstrap": bootstrap_tests,
            "ingame_vs_pregame_top1_share_ncaa_18_26": ingame_vs_pregame_test,
        },
        "barttorvik_reference": bt_result,
        "blind_spot_diagnostics": blind_spot_diagnostics,
    }

    team_seasons_payload = {
        "eval_seasons": list(bench_config.eval_seasons),
        "all_seasons": sorted(team_seasons_df["season"].unique().to_list()),
        "ingredient_order": list(INGREDIENT_ORDER),
        "teams": _build_all_team_seasons(team_seasons_df, bt_xwalk=bt_xwalk),
    }

    purdue_spotlight_payload = _build_purdue_spotlight(team_seasons_df)
    ranking_lab_payload = build_ranking_lab_payload(
        pred_18_26,
        games,
        team_signals_df=team_signals_df,
        teams_df=teams_df,
        config=league_config,
        eval_seasons=bench_config.eval_seasons,
        tourney_seasons=bench_config.tourney_eval_seasons,
    )

    notable_games_list = _build_notable_games(
        pred_18_26,
        pred_24_26,
        bracket_trees=ranking_lab_payload["bracket_trees"],
        max_reg_rows=250,
        config=league_config,
    )
    notable_games_payload = {
        "eval_seasons": list(bench_config.eval_seasons),
        "tourney_eval_seasons": list(bench_config.tourney_eval_seasons),
        "n_games": len(notable_games_list),
        "games": notable_games_list,
    }

    return {
        "summary_and_diagnostics": summary_and_diagnostics,
        "team_seasons": team_seasons_payload,
        "notable_games": notable_games_payload,
        "purdue_spotlight": purdue_spotlight_payload,
        "ranking_lab": ranking_lab_payload,
    }
