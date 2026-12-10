"""Unit tests for 10-ingredient simplex Ranking Lab in src/ranking_lab.py."""

from __future__ import annotations

from datetime import date

import numpy as np
import polars as pl
import pytest

from src.ranking_lab import (
    INGREDIENT_KEYS,
    N_INGREDIENTS,
    _round_simplex_weights,
    compute_walkforward_win_pct,
    optimize_simplex_weights,
)


def test_optimize_simplex_weights_constraints_and_zero_mask() -> None:
    rng = np.random.default_rng(123)
    n = 200
    d_mat = rng.normal(0.0, 1.0, size=(n, N_INGREDIENTS))
    hca = rng.integers(0, 2, size=n).astype(np.float64)
    # True signal driven by off_eff (idx 2) and def_eff (idx 3)
    logits = 1.5 * (0.6 * d_mat[:, 2] + 0.4 * d_mat[:, 3]) + 0.55 * hca
    probs = 1.0 / (1.0 + np.exp(-logits))
    y = (rng.random(n) < probs).astype(np.float64)

    w = optimize_simplex_weights(d_mat, hca, y, logit_scale=1.35, hca_coef=0.55, zero_indices=(0,))
    assert len(w) == N_INGREDIENTS
    assert w[0] == pytest.approx(0.0, abs=1e-12)
    assert np.all(w >= -1e-12)
    assert float(np.sum(w)) == pytest.approx(1.0, abs=1e-6)
    # Signal ingredients 2 and 3 should receive substantial weight
    assert w[2] + w[3] > 0.5


def test_compute_walkforward_win_pct_zero_leakage() -> None:
    games = pl.DataFrame(
        {
            "game_id": [1, 2, 3],
            "season": [2024, 2024, 2024],
            "game_date": [date(2024, 1, 1), date(2024, 1, 5), date(2024, 1, 10)],
            "home_id": [10, 10, 10],
            "away_id": [20, 30, 40],
            "home_score": [70, 60, 80],
            "away_score": [60, 70, 75],
        }
    )
    wp = compute_walkforward_win_pct(games).filter(pl.col("team_id") == 10).sort("game_date")
    vals = wp["win_pct_prior"].to_list()
    assert vals[0] is None
    assert vals[1] == pytest.approx(1.0, abs=1e-12)
    assert vals[2] == pytest.approx(0.5, abs=1e-12)
    assert len(INGREDIENT_KEYS) == N_INGREDIENTS == 10


def test_round_simplex_weights_exact_sum() -> None:
    w = np.zeros(N_INGREDIENTS, dtype=np.float64)
    w[:3] = 1.0 / 3.0
    rounded = _round_simplex_weights(w, decimals=4)
    assert sum(rounded.values()) == pytest.approx(1.0, abs=1e-12)
    assert round(sum(rounded.values()), 4) == 1.0
