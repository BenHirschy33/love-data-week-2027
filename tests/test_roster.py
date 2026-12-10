"""Unit tests for strictly walk-forward roster features in src/roster.py."""

from __future__ import annotations

from datetime import date

import numpy as np
import polars as pl
import pytest

from src.roster import compute_athlete_prior_history, compute_walkforward_roster_features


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


def test_athlete_prior_history_and_continuity_zero_leakage() -> None:
    """Verify returning/transfer/newcomer flags and pre-game continuity shares."""
    gb = pl.DataFrame(
        {
            "game_id": [1, 2, 3, 4, 5, 6],
            "season": [2022, 2023, 2024, 2024, 2024, 2024],
            "game_date": [
                date(2022, 1, 10),
                date(2023, 1, 10),
                date(2024, 1, 5),
                date(2024, 1, 5),
                date(2024, 1, 5),
                date(2024, 1, 12),
            ],
            "team_id": [10, 20, 10, 10, 10, 10],
            # Athlete 101: team 10 in 2022 -> returning in 2024 (1 prior season)
            # Athlete 102: team 20 in 2023 -> transfer to team 10 in 2024 (1 prior season)
            # Athlete 103: never played before 2024 -> newcomer in 2024 (0 prior seasons)
            "athlete_id": [101, 102, 101, 102, 103, 101],
            "points": [15, 12, 20, 10, 10, 30],
            "minutes": [25.0, 22.0, 30.0, 20.0, 15.0, 35.0],
            "starter": [True, True, True, True, False, True],
            "did_not_play": [False, False, False, False, False, False],
        }
    )

    hist = compute_athlete_prior_history(gb)
    h24 = hist.filter(pl.col("season") == 2024).sort("athlete_id")
    rows = h24.to_dicts()
    # Athlete 101: returning
    assert rows[0]["is_returning"] is True
    assert rows[0]["is_transfer"] is False
    assert rows[0]["is_newcomer"] is False
    assert rows[0]["prior_d1_seasons"] == 1
    # Athlete 102: transfer
    assert rows[1]["is_returning"] is False
    assert rows[1]["is_transfer"] is True
    assert rows[1]["is_newcomer"] is False
    assert rows[1]["prior_d1_seasons"] == 1
    # Athlete 103: newcomer
    assert rows[2]["is_returning"] is False
    assert rows[2]["is_transfer"] is False
    assert rows[2]["is_newcomer"] is True
    assert rows[2]["prior_d1_seasons"] == 0

    # Walk-forward roster features on 2024-01-12 must reflect only 2024-01-05 (20 + 10 + 10 = 40)
    ros = compute_walkforward_roster_features(gb, athlete_history=hist)
    d_jan5 = ros.filter((pl.col("season") == 2024) & (pl.col("game_date") == date(2024, 1, 5))).row(
        0, named=True
    )
    assert d_jan5["returning_pts_share"] is None

    d_jan12 = ros.filter(
        (pl.col("season") == 2024) & (pl.col("game_date") == date(2024, 1, 12))
    ).row(0, named=True)
    assert d_jan12["returning_pts_share"] == pytest.approx(20.0 / 40.0, abs=1e-12)
    assert d_jan12["transfer_pts_share"] == pytest.approx(10.0 / 40.0, abs=1e-12)
    assert d_jan12["newcomer_pts_share"] == pytest.approx(10.0 / 40.0, abs=1e-12)
    assert d_jan12["avg_d1_experience"] == pytest.approx(
        (20.0 * 1 + 10.0 * 1 + 10.0 * 0) / 40.0, abs=1e-12
    )
