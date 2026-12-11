"""Empirical 'Pricing Blind Spots & What Fills the Holes' audit across Official Ranking systems."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import polars as pl

from src.benchmark import compute_brier_score
from src.ranking_lab import optimize_simplex_weights
from src.signals import ALL_SIGNAL_KEYS, SIGNAL_SPECS

OFFICIAL_SYSTEM_LABELS: dict[str, str] = {
    "ap_seed": "AP/Seed",
    "net_wab": "NET/WAB",
    "ncaa_rpi": "NCAA RPI",
    "elo": "Elo",
}

DEFAULT_SYSTEM_PROB_COLS: dict[str, str] = {
    "ap_seed": "pred_ap_seed_prob",
    "net_wab": "pred_net_wab_prob",
    "ncaa_rpi": "pred_ncaa_rpi_prob",
    "elo": "pred_elo_prob",
}

SEED_TIERS: tuple[tuple[str, int, int], ...] = (
    ("1-4", 1, 4),
    ("5-8", 5, 8),
    ("9-12", 9, 12),
    ("13-16", 13, 16),
)

SIGNAL_META_MAP: dict[str, dict[str, str]] = {spec["key"]: spec for spec in SIGNAL_SPECS}


def _round_simplex_to_keys(
    weights: np.ndarray,
    keys: tuple[str, ...],
    decimals: int = 4,
) -> dict[str, float]:
    """Round non-negative simplex weights to `decimals` so their sum equals 1.0."""
    scale = 10**decimals
    clipped = np.clip(weights.astype(np.float64), 0.0, 1.0)
    total = float(np.sum(clipped))
    if total <= 0.0 or not math.isfinite(total):
        clipped = np.full(len(keys), 1.0 / len(keys), dtype=np.float64)
    else:
        clipped = clipped / total

    scaled = clipped * scale
    floors = np.floor(scaled).astype(np.int64)
    remainder = int(scale - int(np.sum(floors)))
    if remainder > 0:
        order = np.argsort(-(scaled - floors), kind="mergesort")
        for idx in order[:remainder]:
            floors[idx] += 1
    elif remainder < 0:
        order = np.argsort(scaled - floors, kind="mergesort")
        for idx in order[:(-remainder)]:
            if floors[idx] > 0:
                floors[idx] -= 1

    return {keys[i]: round(float(floors[i]) / scale, decimals) for i in range(len(keys))}


def _compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 10) -> float:
    """Compute Expected Calibration Error (ECE) across `n_bins` probability bins."""
    if len(y_true) == 0:
        return 0.0
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    for idx in range(n_bins):
        lo, hi = edges[idx], edges[idx + 1]
        if idx == n_bins - 1:
            mask = (y_prob >= lo) & (y_prob <= hi)
        else:
            mask = (y_prob >= lo) & (y_prob < hi)
        cnt = int(np.sum(mask))
        if cnt > 0:
            ece += (cnt / n) * abs(float(np.mean(y_true[mask])) - float(np.mean(y_prob[mask])))
    return float(ece)


def _bootstrap_mean_ci(
    values: np.ndarray,
    n_bootstrap: int = 500,
    seed: int = 42,
) -> tuple[float, float, float]:
    """Return `(mean, ci_low_95, ci_high_95)` via deterministic case bootstrap."""
    n = len(values)
    if n == 0:
        return 0.0, 0.0, 0.0
    mean_val = float(np.mean(values))
    if n == 1:
        return mean_val, mean_val, mean_val

    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_bootstrap, n))
    boot_means = values[idx].mean(axis=1)
    lo = float(np.quantile(boot_means, 0.025))
    hi = float(np.quantile(boot_means, 0.975))
    return mean_val, lo, hi


def _standardize_signal_diffs(eval_df: pl.DataFrame) -> np.ndarray:
    """Build walk-forward standardized `(n_games, n_signals)` matrix for `ALL_SIGNAL_KEYS`."""
    diff_cols = [f"diff_{k}" for k in ALL_SIGNAL_KEYS]
    raw_all = eval_df.select(
        [
            pl.col(c).cast(pl.Float64) if c in eval_df.columns else pl.lit(0.0).alias(c)
            for c in diff_cols
        ]
    )
    raw_mat = raw_all.to_numpy().astype(np.float64)
    raw_mat = np.nan_to_num(raw_mat, nan=0.0, posinf=0.0, neginf=0.0)

    if "season" not in eval_df.columns or eval_df["season"].n_unique() <= 1:
        scales = np.std(raw_mat, axis=0)
        scales = np.where(scales > 1e-6, scales, 1.0)
        return np.clip(raw_mat / scales, -6.0, 6.0)

    seasons = eval_df["season"].to_numpy()
    unique_seasons = sorted(int(s) for s in np.unique(seasons))
    std_mat = np.zeros_like(raw_mat, dtype=np.float64)

    for s in unique_seasons:
        cur_mask = seasons == s
        prior_mask = seasons < s
        ref = raw_mat[prior_mask] if np.any(prior_mask) else raw_mat[cur_mask]
        scales = np.std(ref, axis=0) if len(ref) > 1 else np.ones(raw_mat.shape[1])
        scales = np.where(scales > 1e-6, scales, 1.0)
        std_mat[cur_mask] = np.clip(raw_mat[cur_mask] / scales, -6.0, 6.0)

    return std_mat


def _compute_seed_tier_upsets(
    sub_df: pl.DataFrame,
    prob: np.ndarray,
    y_true: np.ndarray,
) -> list[dict[str, Any]]:
    """Compute upset rate by picked team's NCAA Seed Tier (`1-4`, `5-8`, `9-12`, `13-16`)."""
    has_ranks = "home_current_rank" in sub_df.columns and "away_current_rank" in sub_df.columns
    if not has_ranks:
        return [
            {"tier": label, "n_games": 0, "n_upsets": 0, "upset_rate": 0.0}
            for label, _, _ in SEED_TIERS
        ]

    if "is_ncaa_tourney" in sub_df.columns:
        tourney_mask = sub_df["is_ncaa_tourney"].fill_null(False).to_numpy()
    elif "is_ncaa_seeded_game" in sub_df.columns:
        tourney_mask = sub_df["is_ncaa_seeded_game"].fill_null(False).to_numpy()
    else:
        tourney_mask = np.ones(len(sub_df), dtype=bool)

    h_rank = sub_df["home_current_rank"].fill_null(99.0).to_numpy().astype(np.float64)
    a_rank = sub_df["away_current_rank"].fill_null(99.0).to_numpy().astype(np.float64)

    pick_home = prob >= 0.5
    picked_seed = np.where(pick_home, h_rank, a_rank)
    is_upset = (pick_home & (y_true < 0.5)) | ((~pick_home) & (y_true >= 0.5))

    tiers: list[dict[str, Any]] = []
    for label, lo, hi in SEED_TIERS:
        tier_mask = tourney_mask & (picked_seed >= lo) & (picked_seed <= hi)
        n_g = int(np.sum(tier_mask))
        n_up = int(np.sum(tier_mask & is_upset))
        tiers.append(
            {
                "tier": label,
                "n_games": n_g,
                "n_upsets": n_up,
                "upset_rate": round(n_up / n_g, 4) if n_g > 0 else 0.0,
            }
        )
    return tiers


def _compute_conference_bias(
    sub_df: pl.DataFrame,
    prob: np.ndarray,
    y_true: np.ndarray,
    conf_names: dict[int, str],
) -> list[dict[str, Any]]:
    """Compute systematic conference bias (`actual_win_rate - expected_win_rate`)."""
    if "home_conference_id" not in sub_df.columns or "away_conference_id" not in sub_df.columns:
        return []

    h_conf = sub_df["home_conference_id"].to_numpy()
    a_conf = sub_df["away_conference_id"].to_numpy()

    conf_ids = np.concatenate([h_conf, a_conf])
    actual = np.concatenate([y_true, 1.0 - y_true])
    expected = np.concatenate([prob, 1.0 - prob])

    agg_df = (
        pl.DataFrame({"conference_id": conf_ids, "actual": actual, "expected": expected})
        .with_columns(pl.col("conference_id").cast(pl.Int64, strict=False))
        .filter(pl.col("conference_id").is_not_null())
        .group_by("conference_id")
        .agg(
            pl.len().cast(pl.Int64).alias("n_team_games"),
            pl.col("actual").mean().alias("actual_win_rate"),
            pl.col("expected").mean().alias("expected_win_rate"),
        )
        .with_columns((pl.col("actual_win_rate") - pl.col("expected_win_rate")).alias("bias"))
        .sort(pl.col("bias").abs(), descending=True)
    )

    out: list[dict[str, Any]] = []
    for row in agg_df.iter_rows(named=True):
        cid = int(row["conference_id"])
        out.append(
            {
                "conference_id": cid,
                "conference_name": conf_names.get(cid, f"Conf {cid}"),
                "n_team_games": int(row["n_team_games"]),
                "actual_win_rate": round(float(row["actual_win_rate"]), 4),
                "expected_win_rate": round(float(row["expected_win_rate"]), 4),
                "bias": round(float(row["bias"]), 4),
            }
        )
    return out


def _fit_hole_filling_recipe(
    z_upsets: np.ndarray,
    hca_upsets: np.ndarray,
    y_upsets: np.ndarray,
    catch_rates: np.ndarray,
) -> dict[str, float]:
    """Fit simplex-constrained hole-filling `WeightMap` over `ALL_SIGNAL_KEYS`."""
    if len(y_upsets) >= 10 and len(np.unique(y_upsets)) >= 2:
        w = optimize_simplex_weights(
            d_mat=z_upsets,
            hca=hca_upsets,
            y=y_upsets,
            logit_scale=1.35,
            hca_coef=0.0,
            l2_reg=1e-2,
        )
        return _round_simplex_to_keys(w, ALL_SIGNAL_KEYS, decimals=4)

    edge_pos = np.clip(catch_rates - 0.5, 0.0, None)
    if float(np.sum(edge_pos)) > 0.0:
        w = edge_pos / float(np.sum(edge_pos))
    else:
        w = np.full(len(ALL_SIGNAL_KEYS), 1.0 / len(ALL_SIGNAL_KEYS), dtype=np.float64)
    return _round_simplex_to_keys(w, ALL_SIGNAL_KEYS, decimals=4)


def run_blind_spot_diagnostics(
    eval_df: pl.DataFrame,
    teams_df: pl.DataFrame | None = None,
    system_prob_cols: dict[str, str] | None = None,
    n_bootstrap: int = 500,
    seed: int = 42,
) -> dict[str, Any]:
    """Audit Official Ranking blind spots and Group B/C hole-filling signal attribution.

    Args:
        eval_df: Game-level evaluation DataFrame containing `home_win`, `diff_<signal>`
            columns (from `attach_matchup_signal_diffs`), and Official System probability
            columns (e.g. `pred_ap_seed_prob`, `pred_net_wab_prob`, `pred_ncaa_rpi_prob`,
            `pred_elo_prob`).
        teams_df: Optional D1 teams metadata for mapping `conference_id` to readable names.
        system_prob_cols: Optional mapping of `{system_key: prob_column_name}`. Defaults to
            `DEFAULT_SYSTEM_PROB_COLS` filtered to columns present in `eval_df`.
        n_bootstrap: Bootstrap iterations for 95% confidence intervals on mean signal edge.
        seed: Deterministic RNG seed.

    Returns:
        Structured dictionary with per-system blind-spot metrics, NCAA seed-tier upset
        rates, conference bias, per-signal catch rates & standardized edges with 95% CI,
        and pre-fitted hole-filling `WeightMap` recipes.
    """
    conf_names: dict[int, str] = {}
    if teams_df is not None and not teams_df.is_empty():
        name_col = (
            "conference_short_name"
            if "conference_short_name" in teams_df.columns
            else "conference_name"
        )
        if "conference_id" in teams_df.columns and name_col in teams_df.columns:
            for row in (
                teams_df.select(["conference_id", name_col])
                .drop_nulls()
                .unique(subset=["conference_id"])
                .iter_rows(named=True)
            ):
                conf_names[int(row["conference_id"])] = str(row[name_col])

    col_map = system_prob_cols or {
        k: c for k, c in DEFAULT_SYSTEM_PROB_COLS.items() if c in eval_df.columns
    }

    if eval_df.is_empty() or not col_map:
        return {"systems": {}, "signal_keys": list(ALL_SIGNAL_KEYS)}

    z_all = _standardize_signal_diffs(eval_df)
    y_all = eval_df["home_win"].cast(pl.Float64).to_numpy()
    hca_all = (
        eval_df["hca_sign"].cast(pl.Float64).to_numpy()
        if "hca_sign" in eval_df.columns
        else np.zeros(len(eval_df), dtype=np.float64)
    )

    systems_out: dict[str, Any] = {}
    for sys_key, prob_col in col_map.items():
        if prob_col not in eval_df.columns:
            continue

        raw_p = eval_df[prob_col].cast(pl.Float64).to_numpy()
        valid_mask = np.isfinite(raw_p) & np.isfinite(y_all)
        if not np.any(valid_mask):
            continue

        sub_df = eval_df.filter(pl.Series(valid_mask))
        prob = np.clip(raw_p[valid_mask], 1e-6, 1.0 - 1e-6)
        y_true = y_all[valid_mask]
        z_sub = z_all[valid_mask]
        hca_sub = hca_all[valid_mask]

        pred_home = prob >= 0.5
        actual_home = y_true >= 0.5
        correct = pred_home == actual_home
        upset_mask = ~correct

        n_games = int(len(y_true))
        n_upsets = int(np.sum(upset_mask))
        accuracy = float(np.mean(correct))
        brier = compute_brier_score(y_true, prob)
        conf_err = float(np.mean(np.abs(prob - y_true)))
        ece = _compute_ece(y_true, prob)

        seed_tiers = _compute_seed_tier_upsets(sub_df, prob, y_true)
        conf_bias = _compute_conference_bias(sub_df, prob, y_true, conf_names)

        # Attribution across upset games where Official System `sys_key` picked the loser
        z_upsets = z_sub[upset_mask]
        y_upsets = y_true[upset_mask]
        hca_upsets = hca_sub[upset_mask]
        winner_sign = np.where(y_upsets >= 0.5, 1.0, -1.0)

        signal_rows: list[dict[str, Any]] = []
        catch_arr = np.zeros(len(ALL_SIGNAL_KEYS), dtype=np.float64)
        for idx, sig_key in enumerate(ALL_SIGNAL_KEYS):
            if n_upsets > 0:
                winner_edges = winner_sign * z_upsets[:, idx]
                catch_rate = float(np.mean(winner_edges > 0.0))
                mean_edge, ci_lo, ci_hi = _bootstrap_mean_ci(
                    winner_edges, n_bootstrap=n_bootstrap, seed=seed + idx
                )
            else:
                catch_rate = 0.0
                mean_edge, ci_lo, ci_hi = 0.0, 0.0, 0.0

            catch_arr[idx] = catch_rate
            meta = SIGNAL_META_MAP[sig_key]
            signal_rows.append(
                {
                    "key": sig_key,
                    "label": meta["label"],
                    "group": meta["group"],
                    "n_upsets": n_upsets,
                    "pregame_catch_rate": round(catch_rate, 4),
                    "mean_standardized_edge": round(mean_edge, 4),
                    "edge_ci_95": [round(ci_lo, 4), round(ci_hi, 4)],
                }
            )

        signal_rows.sort(
            key=lambda r: (r["pregame_catch_rate"], r["mean_standardized_edge"]),
            reverse=True,
        )

        recipe = _fit_hole_filling_recipe(z_upsets, hca_upsets, y_upsets, catch_arr)

        systems_out[sys_key] = {
            "system_key": sys_key,
            "label": OFFICIAL_SYSTEM_LABELS.get(sys_key, sys_key),
            "n_games": n_games,
            "n_upsets": n_upsets,
            "upset_rate": round(n_upsets / n_games, 4) if n_games > 0 else 0.0,
            "accuracy": round(accuracy, 4),
            "brier_score": round(brier, 4),
            "confidence_error": round(conf_err, 4),
            "ece": round(ece, 4),
            "upset_by_seed_tier": seed_tiers,
            "conference_bias": conf_bias,
            "signal_attribution": signal_rows,
            "hole_filling_weight_map": recipe,
        }

    return {
        "systems": systems_out,
        "signal_keys": list(ALL_SIGNAL_KEYS),
    }
