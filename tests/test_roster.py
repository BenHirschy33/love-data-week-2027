"""Unit tests for strictly walk-forward roster features in src/roster.py."""

from __future__ import annotations

from datetime import date

import numpy as np
import polars as pl
import pytest

from src.roster import compute_walkforward_roster_features


def _make_game_box() -> pl.DataFrame:
    return pl.DataFrame(
        {
            "game_id": [1, 1, 1, 1, 2, 2, 2, 3, 3, 3],
            "season": [2024] * 10,
            "game_date": [
                date(2024, 1, 1),
                date(2024, 1, 1),
                date(2024, 1, 1),
                date(2024, 1, 1),
                date(2024, 1, 5),
                date(2024, 1, 5),
                date(2024, 1, 5),
                date(2024, 1, 10),
                date(2024, 1, 10),
                date(2024, 1, 10),
            ],
            "team_id": [10] * 10,
            "athlete_id": [1, 2, 3, 4, 1, 2, 3, 1, 2, 3],
            "points": [20, 10, 10, 50, 30, 10, 0, 5, 25, 10],
            "starter": [True, True, False, True, True, True, False, True, True, False],
            "did_not_play": [False, False, False, True, False, False, False, False, False, False],
        }
    )


def test_roster_zero_future_leakage_and_dnp_filtering() -> None:
    gb = _make_game_box()
    gb_mut = gb.with_columns(
        pl.when(pl.col("game_date") >= date(2024, 1, 5))
        .then(pl.lit(999))
        .otherwise(pl.col("points"))
        .alias("points")
    )

    r1 = compute_walkforward_roster_features(gb)
    r2 = compute_walkforward_roster_features(gb_mut)

    # First game date has null prior features
    d1 = r1.filter(pl.col("game_date") == date(2024, 1, 1))
    assert d1["top1_scoring_share"][0] is None

    # On Jan 5 (date t), mutating Jan 5 and Jan 10 must not affect Jan 5 features
    d5_1 = r1.filter(pl.col("game_date") == date(2024, 1, 5)).row(0, named=True)
    d5_2 = r2.filter(pl.col("game_date") == date(2024, 1, 5)).row(0, named=True)
    for col in ("top1_scoring_share", "top2_scoring_share", "scoring_hhi", "bench_points_share"):
        assert d5_1[col] == pytest.approx(d5_2[col], abs=1e-12)

    # Verify athlete 4 (did_not_play=True, points=50) was excluded:
    # Jan 1 active points = [20, 10, 10], total = 40
    # top1 = 20/40 = 0.50, top2 = 30/40 = 0.75, hhi = 0.25 + 0.0625 + 0.0625 = 0.375
    # bench (athlete 3, starter=False) = 10/40 = 0.25
    assert d5_1["top1_scoring_share"] == pytest.approx(0.50, abs=1e-12)
    assert d5_1["top2_scoring_share"] == pytest.approx(0.75, abs=1e-12)
    assert d5_1["scoring_hhi"] == pytest.approx(0.375, abs=1e-12)
    assert d5_1["bench_points_share"] == pytest.approx(0.25, abs=1e-12)


def test_roster_rolling_net_eff_std() -> None:
    gb = _make_game_box()
    tb = pl.DataFrame(
        {
            "season": [2024, 2024, 2024],
            "team_id": [10, 10, 10],
            "game_date": [date(2024, 1, 1), date(2024, 1, 5), date(2024, 1, 10)],
            "off_eff": [100.0, 110.0, 120.0],
            "def_eff": [90.0, 90.0, 90.0],
        }
    )
    out = compute_walkforward_roster_features(gb, team_box=tb).sort("game_date")
    # Jan 1: 0 prior -> None; Jan 5: 1 prior -> None; Jan 10: [10.0, 20.0] -> std = sqrt(50)
    assert out["net_eff_std"][0] is None
    assert out["net_eff_std"][1] is None
    assert out["net_eff_std"][2] == pytest.approx(float(np.std([10.0, 20.0], ddof=1)), abs=1e-12)
