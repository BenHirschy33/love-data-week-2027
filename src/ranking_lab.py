"""20-ingredient 3-context simplex-constrained Ranking Lab & interactive evaluation contract."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import polars as pl
from scipy.optimize import minimize

from src.brackets import (
    RAW_SIGNAL_FALLBACKS,
    build_all_bracket_trees,
    compute_walkforward_signal_scales,
)
from src.config import (
    DEFAULT_CONFIG,
    INGREDIENT_ORDER,
    INGREDIENT_SPECS,
    INTANGIBLES_INDICES,
    N_INGREDIENTS,
    OFFICIAL_INDICES,
    STATS_INDICES,
    LeagueConfig,
)
from src.monte_carlo import (
    compile_bracket_tree,
    evaluate_all_brackets_exact_dp,
    optimize_bracket_objectives,
)

# Re-export canonical 20-ingredient constants for downstream callers & tests
INGREDIENTS = INGREDIENT_SPECS
INGREDIENT_KEYS = INGREDIENT_ORDER

# Power 4 conference IDs in SportsDataverse NCAAW (ACC=2, Big Ten=7, Big 12=8, SEC=23)
POWER_CONFERENCE_IDS: frozenset[int] = frozenset({2, 7, 8, 23})


def identify_conference_tournament_expr(
    columns: list[str] | tuple[str, ...],
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.Expr:
    """Identify Conference Tournament games (`season_type == 2` in Feb/Mar with tourney signal)."""
    is_reg = pl.col("season_type") == config.regular_season_type
    in_feb_mar = pl.col("game_date").dt.month().is_in([2, 3])
    has_tid = pl.col("tournament_id").is_not_null() if "tournament_id" in columns else pl.lit(False)
    has_note = (
        pl.col("notes_headline")
        .fill_null("")
        .cast(pl.Utf8)
        .str.to_uppercase()
        .str.contains(r"TOURNAMENT|CHAMPIONSHIP|PLAYOFFS")
        if "notes_headline" in columns
        else pl.lit(False)
    )
    return (is_reg & in_feb_mar & (has_tid | has_note)).alias("is_conf_tourney")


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

    return (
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
    s_init = float(np.sum(init))
    if s_init <= 0.0:
        return np.zeros(n_cols, dtype=np.float64)
    init /= s_init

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
    team_signals_df: pl.DataFrame,
    games_df: pl.DataFrame,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Attach 20 raw ingredient differentials and walk-forward standardized `d_0..d_19`."""
    sig_cols = [c for c in INGREDIENT_ORDER if c in team_signals_df.columns]
    home_sig = team_signals_df.select(
        [
            "season",
            pl.col("team_id").alias("home_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_h_{c}") for c in sig_cols],
        ]
    )
    away_sig = team_signals_df.select(
        [
            "season",
            pl.col("team_id").alias("away_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_a_{c}") for c in sig_cols],
        ]
    )

    df = (
        dataset_with_probs.join(home_sig, on=["season", "home_id", "game_date"], how="left")
        .join(away_sig, on=["season", "away_id", "game_date"], how="left")
        .with_columns(
            identify_conference_tournament_expr(dataset_with_probs.columns, config=config),
            (
                pl.col("home_conference_id").cast(pl.Int64).is_in(list(POWER_CONFERENCE_IDS))
                & pl.col("away_conference_id").cast(pl.Int64).is_in(list(POWER_CONFERENCE_IDS))
            ).alias("is_power_conf"),
            *[
                (
                    pl.col(f"_h_{c}").fill_null(RAW_SIGNAL_FALLBACKS[c])
                    - pl.col(f"_a_{c}").fill_null(RAW_SIGNAL_FALLBACKS[c])
                ).alias(f"raw_d_{idx}")
                if c in sig_cols
                else pl.lit(0.0, dtype=pl.Float64).alias(f"raw_d_{idx}")
                for idx, c in enumerate(INGREDIENT_ORDER)
            ],
        )
    )

    seasons = sorted(int(s) for s in df["season"].unique().to_list())
    scales_by_season = compute_walkforward_signal_scales(
        games_df=games_df,
        team_signals_df=team_signals_df,
        seasons=seasons,
    )

    raw_cols = [f"raw_d_{i}" for i in range(N_INGREDIENTS)]
    frames: list[pl.DataFrame] = []
    for season in seasons:
        test_s = df.filter(pl.col("season") == season)
        raw_test = test_s.select(raw_cols).to_numpy().astype(np.float64)
        scales = scales_by_season[season]
        std_mat = np.clip(
            np.nan_to_num(raw_test / scales, nan=0.0, posinf=0.0, neginf=0.0),
            -6.0,
            6.0,
        )
        frames.append(
            test_s.with_columns([pl.Series(f"d_{j}", std_mat[:, j]) for j in range(N_INGREDIENTS)])
        )

    return pl.concat(frames).sort(["season", "game_date", "game_id"])


def _build_conf_tourney_breakdown(
    eval_ct: pl.DataFrame,
    weights: np.ndarray,
    d_cols: list[str],
    logit_scale: float,
    hca_coef: float,
    teams_df: pl.DataFrame | None,
) -> list[dict[str, Any]]:
    """Compute per-conference OOS accuracy breakdown for Conference Tournaments."""
    if eval_ct.is_empty():
        return []

    conf_names: dict[int, str] = {}
    if teams_df is not None and not teams_df.is_empty() and "conference_id" in teams_df.columns:
        name_col = (
            "conference_short_name"
            if "conference_short_name" in teams_df.columns
            else "conference_name"
        )
        if name_col in teams_df.columns:
            for row in (
                teams_df.select(["conference_id", name_col])
                .drop_nulls()
                .unique(subset=["conference_id"])
                .iter_rows(named=True)
            ):
                conf_names[int(row["conference_id"])] = str(row[name_col])

    d_mat = eval_ct.select(d_cols).to_numpy().astype(np.float64)
    hca = eval_ct["hca_sign"].to_numpy().astype(np.float64)
    y = eval_ct["home_win"].to_numpy().astype(np.float64)
    probs = np.clip(_sigmoid(logit_scale * (d_mat @ weights) + hca_coef * hca), 1e-15, 1.0 - 1e-15)
    correct = ((probs >= 0.5).astype(np.float64) == y).astype(np.float64)
    briers = (probs - y) ** 2

    h_conf = eval_ct["home_conference_id"].to_numpy()
    buckets: dict[int, list[int | float]] = {}
    for idx, cid in enumerate(h_conf):
        if cid is None or (isinstance(cid, float) and not math.isfinite(cid)):
            continue
        c_int = int(cid)
        b = buckets.setdefault(c_int, [0, 0.0, 0.0])
        b[0] += 1
        b[1] += float(correct[idx])
        b[2] += float(briers[idx])

    rows: list[dict[str, Any]] = []
    for cid, (n_g, n_ok, sum_b) in buckets.items():
        rows.append(
            {
                "conference_id": cid,
                "conference_name": conf_names.get(cid, f"Conf {cid}"),
                "n_games": int(n_g),
                "accuracy": round(float(n_ok) / int(n_g), 4),
                "brier_score": round(float(sum_b) / int(n_g), 4),
            }
        )
    rows.sort(key=lambda r: (-r["n_games"], r["conference_name"]))
    return rows


def build_ranking_lab_payload(
    pred_18_26: pl.DataFrame,
    games: pl.DataFrame,
    team_signals_df: pl.DataFrame,
    teams_df: pl.DataFrame | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
    eval_seasons: tuple[int, ...] = (2024, 2025, 2026),
    tourney_seasons: tuple[int, ...] = (2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026),
    mc_sims: int = 2000,
    mc_iterations: int = 800,
) -> dict[str, Any]:
    """Build `ranking_lab.json` with 20 ingredients, 3-context presets, MC/DP & bracket trees."""
    logit_scale = 1.35
    hca_coef = 0.55

    std_df = _prepare_standardized_games(
        pred_18_26,
        team_signals_df=team_signals_df,
        games_df=games,
        config=config,
    )
    d_cols = [f"d_{j}" for j in range(N_INGREDIENTS)]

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

    min_eval = min(eval_seasons)
    is_reg_ctx = (pl.col("season_type") == config.regular_season_type) & (
        ~pl.col("is_conf_tourney")
    )
    is_ct_ctx = pl.col("is_conf_tourney")
    is_mm_ctx = pl.col("is_ncaa_tourney")

    train_reg = std_df.filter((pl.col("season") < min_eval) & is_reg_ctx)
    if len(train_reg) < 20:
        train_reg = std_df.filter(is_reg_ctx)
    if len(train_reg) < 20:
        train_reg = std_df

    eval_reg = std_df.filter(pl.col("season").is_in(list(eval_seasons)) & is_reg_ctx)
    eval_reg_ranked = eval_reg.filter(pl.col("is_ap_ranked_game"))

    train_ct = std_df.filter((pl.col("season") < min_eval) & is_ct_ctx)
    if len(train_ct) < 20:
        train_ct = train_reg
    eval_ct = std_df.filter(pl.col("season").is_in(list(eval_seasons)) & is_ct_ctx)

    mm_all = std_df.filter(is_mm_ctx)

    preset_recipes: tuple[tuple[str, str, str, tuple[int, ...] | None], ...] = (
        (
            "overall_all_in",
            "Overall All-In (20 Signals)",
            "Simplex-optimal blend across all 20 Official, Stat, and Intangible signals.",
            (),
        ),
        (
            "official_only",
            "Official Rankings Only",
            "Optimal blend restricted to Group A (AP/Seed, NET/WAB, NCAA RPI, Elo).",
            STATS_INDICES + INTANGIBLES_INDICES,
        ),
        (
            "stats_only",
            "Team Stats Only",
            "Optimal blend restricted to Group B (Win%, AdjO, AdjD, eFG%, TOV, Reb/FTR).",
            OFFICIAL_INDICES + INTANGIBLES_INDICES,
        ),
        (
            "intangibles_only",
            "Intangibles & Roster Only",
            "Optimal blend restricted to Group C (SOS, Road/Clutch, Pedigree, Momentum, Roster).",
            OFFICIAL_INDICES + STATS_INDICES,
        ),
        (
            "equal_weights",
            "Equal Weights (5% Each)",
            "Uniform 5% weight across all 20 ingredients.",
            None,
        ),
    )

    # 1. Regular Season Context
    reg_presets: dict[str, Any] = {}
    d_tr_reg, h_tr_reg, y_tr_reg, _ = _extract_arrays(train_reg)
    d_ev_reg, h_ev_reg, y_ev_reg, ap_ev_reg = _extract_arrays(eval_reg)
    d_ev_rk, h_ev_rk, y_ev_rk, ap_ev_rk = _extract_arrays(eval_reg_ranked)
    for key, label, desc, zero_idx in preset_recipes:
        if zero_idx is None:
            w = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
        else:
            w = optimize_simplex_weights(
                d_tr_reg, h_tr_reg, y_tr_reg, logit_scale, hca_coef, zero_indices=zero_idx
            )
        reg_presets[key] = {
            "label": label,
            "description": desc,
            "weights": _round_simplex_weights(w),
            "metrics": _evaluate_weights(
                w, d_ev_reg, h_ev_reg, y_ev_reg, logit_scale, hca_coef, ap_seed_prob=ap_ev_reg
            ),
            "ranked_subcohort": _evaluate_weights(
                w, d_ev_rk, h_ev_rk, y_ev_rk, logit_scale, hca_coef, ap_seed_prob=ap_ev_rk
            ),
        }

    # 2. Conference Tournaments Context
    ct_presets: dict[str, Any] = {}
    d_tr_ct, h_tr_ct, y_tr_ct, _ = _extract_arrays(train_ct)
    d_ev_ct, h_ev_ct, y_ev_ct, ap_ev_ct = _extract_arrays(eval_ct)
    w_ct_all = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
    for key, label, desc, zero_idx in preset_recipes:
        if zero_idx is None:
            w = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
        else:
            w = optimize_simplex_weights(
                d_tr_ct, h_tr_ct, y_tr_ct, logit_scale, hca_coef, zero_indices=zero_idx
            )
        if key == "overall_all_in":
            w_ct_all = w
        ct_presets[key] = {
            "label": label,
            "description": desc,
            "weights": _round_simplex_weights(w),
            "metrics": _evaluate_weights(
                w, d_ev_ct, h_ev_ct, y_ev_ct, logit_scale, hca_coef, ap_seed_prob=ap_ev_ct
            ),
        }

    conf_tourney_breakdown = _build_conf_tourney_breakdown(
        eval_ct, w_ct_all, d_cols, logit_scale, hca_coef, teams_df
    )

    # 3. March Madness Context (walk-forward across all 8 tournaments 2018-2026)
    bracket_trees = build_all_bracket_trees(
        games_df=games,
        team_signals_df=team_signals_df,
        tourney_seasons=tourney_seasons,
        config=config,
    )
    compiled_trees = [
        compile_bracket_tree(bracket_trees["trees"][str(s)]) for s in bracket_trees["seasons"]
    ]

    mm_presets: dict[str, Any] = {}
    mm_seasons_present = sorted(int(s) for s in mm_all["season"].unique().to_list())
    train_mm_pre24 = mm_all.filter(pl.col("season") < min_eval)
    if len(train_mm_pre24) < 20:
        train_mm_pre24 = train_reg

    for key, label, desc, zero_idx in preset_recipes:
        if zero_idx is None:
            w_display = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
        else:
            d_tr_mm, h_tr_mm, y_tr_mm, _ = _extract_arrays(train_mm_pre24)
            w_display = optimize_simplex_weights(
                d_tr_mm, h_tr_mm, y_tr_mm, logit_scale, hca_coef, zero_indices=zero_idx
            )

        # Strict walk-forward evaluation across all 8 tournaments
        wf_preds: list[np.ndarray] = []
        wf_y: list[np.ndarray] = []
        wf_ap: list[np.ndarray] = []
        for s in mm_seasons_present:
            test_s = mm_all.filter(pl.col("season") == s)
            if zero_idx is None:
                w_s = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
            else:
                prior_mm = mm_all.filter(pl.col("season") < s)
                if len(prior_mm) < 20:
                    prior_reg = std_df.filter((pl.col("season") < s) & is_reg_ctx)
                    prior_fit = prior_reg if len(prior_reg) >= 20 else train_reg
                else:
                    prior_fit = prior_mm
                d_p, h_p, y_p, _ = _extract_arrays(prior_fit)
                w_s = optimize_simplex_weights(
                    d_p, h_p, y_p, logit_scale, hca_coef, zero_indices=zero_idx
                )
            d_s, h_s, y_s, ap_s = _extract_arrays(test_s)
            probs_s = np.clip(
                _sigmoid(logit_scale * (d_s @ w_s) + hca_coef * h_s), 1e-15, 1.0 - 1e-15
            )
            wf_preds.append(probs_s)
            wf_y.append(y_s)
            if ap_s is not None:
                wf_ap.append(ap_s)

        if wf_preds:
            p_all = np.concatenate(wf_preds)
            y_all = np.concatenate(wf_y)
            ap_all = np.concatenate(wf_ap) if wf_ap else None
            preds_bin = (p_all >= 0.5).astype(np.float64)
            n_mm = int(len(y_all))
            dis_rate = None
            dis_win = None
            if ap_all is not None:
                mask = preds_bin != (ap_all >= 0.5).astype(np.float64)
                n_dis = int(np.sum(mask))
                dis_rate = round(n_dis / n_mm, 4)
                if n_dis > 0:
                    dis_win = round(float(np.mean(preds_bin[mask] == y_all[mask])), 4)
            mm_metrics = {
                "n_games": n_mm,
                "accuracy": round(float(np.mean(preds_bin == y_all)), 4),
                "brier_score": round(float(np.mean((p_all - y_all) ** 2)), 4),
                "log_loss": round(
                    float(-np.mean(y_all * np.log(p_all) + (1.0 - y_all) * np.log(1.0 - p_all))),
                    4,
                ),
                "disagreement_rate": dis_rate,
                "disagreement_win_rate": dis_win,
            }
        else:
            mm_metrics = _evaluate_weights(
                w_display,
                np.empty((0, N_INGREDIENTS)),
                np.empty(0),
                np.empty(0),
                logit_scale,
                hca_coef,
            )

        dp_eval = evaluate_all_brackets_exact_dp(compiled_trees, w_display, logit_scale=logit_scale)
        mm_presets[key] = {
            "label": label,
            "description": desc,
            "weights": _round_simplex_weights(w_display),
            "metrics": mm_metrics,
            "bracket_dp": dp_eval,
        }

    # Add Monte Carlo / Exact DP bracket-optimized presets
    mc_presets = optimize_bracket_objectives(
        compiled_trees=compiled_trees,
        logit_scale=logit_scale,
        n_sims=mc_sims,
        n_iterations=mc_iterations,
        seed=42,
    )
    mm_presets["best_bracket_score"] = mc_presets["best_bracket_score"]
    mm_presets["champion_predictor"] = mc_presets["champion_predictor"]

    # Solo 100% benchmarks across all 3 contexts
    d_mm_all, h_mm_all, y_mm_all, ap_mm_all = _extract_arrays(mm_all)
    solo_benchmarks: dict[str, Any] = {}
    for i, ing_key in enumerate(INGREDIENT_KEYS):
        w_solo = np.zeros(N_INGREDIENTS, dtype=np.float64)
        w_solo[i] = 1.0
        solo_benchmarks[ing_key] = {
            "regular_season": _evaluate_weights(
                w_solo, d_ev_reg, h_ev_reg, y_ev_reg, logit_scale, hca_coef, ap_seed_prob=ap_ev_reg
            ),
            "regular_season_ranked": _evaluate_weights(
                w_solo, d_ev_rk, h_ev_rk, y_ev_rk, logit_scale, hca_coef, ap_seed_prob=ap_ev_rk
            ),
            "conference_tournaments": _evaluate_weights(
                w_solo, d_ev_ct, h_ev_ct, y_ev_ct, logit_scale, hca_coef, ap_seed_prob=ap_ev_ct
            ),
            "march_madness": _evaluate_weights(
                w_solo, d_mm_all, h_mm_all, y_mm_all, logit_scale, hca_coef, ap_seed_prob=ap_mm_all
            ),
        }

    # Compact eval_games for instant client-side slider evaluation
    eval_games_df = std_df.filter(
        (pl.col("season").is_in(list(eval_seasons)) & (pl.col("is_ap_ranked_game") | is_ct_ctx))
        | is_mm_ctx
    )
    eval_games: list[dict[str, Any]] = []
    for row in eval_games_df.iter_rows(named=True):
        if row["is_ncaa_tourney"]:
            ctx_code = "mm"
        elif row["is_conf_tourney"]:
            ctx_code = "ct"
        else:
            ctx_code = "rs"
        eval_games.append(
            {
                "s": int(row["season"]),
                "c": ctx_code,
                "d": [round(float(row[f"d_{j}"]), 2) for j in range(N_INGREDIENTS)],
                "h": int(round(float(row["hca_sign"]))),
                "y": int(round(float(row["home_win"]))),
                "ap": round(float(row["pred_ap_seed_prob"]), 3),
                "p": 1 if row["is_power_conf"] else 0,
            }
        )

    return {
        "eval_seasons": list(eval_seasons),
        "calibration": {
            "logit_scale": logit_scale,
            "hca_coef": hca_coef,
        },
        "ingredients": list(INGREDIENTS),
        "presets": {
            "regular_season": reg_presets,
            "conference_tournaments": ct_presets,
            "march_madness": mm_presets,
        },
        "solo_benchmarks": solo_benchmarks,
        "conf_tourney_breakdown": conf_tourney_breakdown,
        "eval_games": eval_games,
        "bracket_trees": bracket_trees,
    }
