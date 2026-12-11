"""Zero-leakage and finiteness tests for Group B & C pre-game signals."""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np
import polars as pl
import pytest

from src.config import DEFAULT_CONFIG
from src.efficiency import compute_walkforward_efficiency
from src.loader import compute_box_metrics
from src.roster import compute_athlete_prior_history, compute_walkforward_roster_features
from src.signals import (
    ALL_SIGNAL_KEYS,
    attach_matchup_signal_diffs,
    compute_walkforward_signals,
)


def _make_synthetic_inputs(
    mutate_after: date | None = None,
) -> tuple[pl.DataFrame, pl.DataFrame, pl.DataFrame, pl.DataFrame]:
    """Create multi-season synthetic games, team_box, efficiency, and roster DataFrames."""
    games_rows: list[dict[str, object]] = []
    tb_rows: list[dict[str, object]] = []
    gb_rows: list[dict[str, object]] = []
    gid = 1

    # Seasons 2021..2024: NCAA tourney wins in 2021, 2022, 2023 test march_pedigree for 2024
    for season in (2021, 2022, 2023, 2024):
        # 14 regular season games for team 1 vs team 2 in 2024 (2 in other seasons)
        n_reg = 14 if season == 2024 else 2
        base_d = date(season - 1, 11, 10)
        for idx in range(n_reg):
            d = base_d + timedelta(days=idx * 6)
            is_future = mutate_after is not None and season == 2024 and d >= mutate_after

            # Team 1 plays away on even idx, home on odd idx
            h_id, a_id = (2, 1) if idx % 2 == 0 else (1, 2)
            if is_future:
                h_score, a_score = (50, 95) if h_id == 1 else (95, 50)
            elif season == 2024:
                # First 2 games close/even, next 10+ games team 1 wins by +12 eff
                if idx < 2:
                    h_score, a_score = (70, 70 + 2) if h_id == 2 else (72, 70)
                else:
                    h_score, a_score = (64, 76) if h_id == 2 else (76, 64)
            else:
                h_score, a_score = 72, 66

            games_rows.append(
                {
                    "game_id": gid,
                    "season": season,
                    "season_type": 2,
                    "game_date": d,
                    "neutral_site": False,
                    "tournament_id": None,
                    "home_id": h_id,
                    "away_id": a_id,
                    "home_score": h_score,
                    "away_score": a_score,
                }
            )
            for tid, oid, pts, opts, ha in (
                (h_id, a_id, h_score, a_score, "home"),
                (a_id, h_id, a_score, h_score, "away"),
            ):
                # Use ~100 possessions (FGA=80, OREB=10, TOV=20, FTA=20 -> 80-10+20+9.5=99.5)
                # Simpler: FGA=90, OREB=10, TOV=20, FTA=0 -> poss=100.0
                tb_rows.append(
                    {
                        "game_id": gid,
                        "season": season,
                        "season_type": 2,
                        "game_date": d,
                        "team_id": tid,
                        "opponent_team_id": oid,
                        "team_home_away": ha,
                        "neutral_site": False,
                        "team_score": pts,
                        "opponent_team_score": opts,
                        "field_goals_made": 30 if not is_future else 15,
                        "field_goals_attempted": 90,
                        "three_point_field_goals_made": 6,
                        "three_point_field_goals_attempted": 20,
                        "free_throws_made": 0,
                        "free_throws_attempted": 0,
                        "offensive_rebounds": 10,
                        "defensive_rebounds": 25,
                        "turnovers": 20,
                        "total_turnovers": 20,
                    }
                )
                for slot in range(2):
                    gb_rows.append(
                        {
                            "game_id": gid,
                            "season": season,
                            "season_type": 2,
                            "game_date": d,
                            "athlete_id": tid * 10 + slot,
                            "team_id": tid,
                            "minutes": 25.0,
                            "points": int(pts * (0.6 if slot == 0 else 0.4)),
                            "starter": slot == 0,
                            "did_not_play": False,
                        }
                    )
            gid += 1

        # Add NCAA tournament game in March
        d_ncaa = date(season, 3, 20)
        is_future_ncaa = mutate_after is not None and season == 2024 and d_ncaa >= mutate_after
        games_rows.append(
            {
                "game_id": gid,
                "season": season,
                "season_type": 3,
                "game_date": d_ncaa,
                "neutral_site": True,
                "tournament_id": 22.0,
                "home_id": 1,
                "away_id": 2,
                "home_score": 60 if is_future_ncaa else 75,
                "away_score": 80 if is_future_ncaa else 65,
            }
        )
        gid += 1

    games = pl.DataFrame(games_rows).with_columns(pl.col("game_date").cast(pl.Date))
    team_box = compute_box_metrics(
        pl.DataFrame(tb_rows).with_columns(pl.col("game_date").cast(pl.Date))
    )
    game_box = pl.DataFrame(gb_rows).with_columns(pl.col("game_date").cast(pl.Date))

    efficiency = compute_walkforward_efficiency(team_box, league_config=DEFAULT_CONFIG)
    athlete_hist = compute_athlete_prior_history(game_box)
    roster = compute_walkforward_roster_features(
        game_box, team_box=team_box, athlete_history=athlete_hist
    )
    return games, team_box, efficiency, roster


def test_signals_zero_future_leakage() -> None:
    cutoff = date(2024, 1, 10)
    g1, tb1, eff1, ros1 = _make_synthetic_inputs(mutate_after=None)
    g2, tb2, eff2, ros2 = _make_synthetic_inputs(mutate_after=cutoff)

    sig1 = compute_walkforward_signals(g1, tb1, eff1, ros1)
    sig2 = compute_walkforward_signals(g2, tb2, eff2, ros2)

    # Strictly < cutoff in 2024 (and all prior seasons) must be bit-for-bit identical;
    # even ON cutoff itself, mutating games >= cutoff must not alter pre-game signals at cutoff!
    pre1 = sig1.filter((pl.col("season") < 2024) | (pl.col("game_date") <= cutoff)).sort(
        ["season", "team_id", "game_date"]
    )
    pre2 = sig2.filter((pl.col("season") < 2024) | (pl.col("game_date") <= cutoff)).sort(
        ["season", "team_id", "game_date"]
    )

    assert len(pre1) == len(pre2)
    for col in ALL_SIGNAL_KEYS:
        np.testing.assert_allclose(
            pre1[col].to_numpy(),
            pre2[col].to_numpy(),
            atol=1e-12,
            err_msg=f"Future leakage detected in signal '{col}'",
        )


def test_signals_100_percent_finite_and_exact_formulas() -> None:
    games, team_box, efficiency, roster = _make_synthetic_inputs()
    signals = compute_walkforward_signals(games, team_box, efficiency, roster)

    assert not signals.is_empty()
    for col in ALL_SIGNAL_KEYS:
        arr = signals[col].to_numpy()
        assert np.all(np.isfinite(arr)), f"Non-finite values in signal '{col}'"
        assert signals[col].null_count() == 0

    # March pedigree for team 1 in 2024: won 1 NCAA tourney game in each of 2021, 2022, 2023 => 3.0
    t1_2024 = signals.filter((pl.col("season") == 2024) & (pl.col("team_id") == 1)).sort(
        "game_date"
    )
    assert t1_2024["march_pedigree"][0] == pytest.approx(3.0)

    # Day 1 (0 prior games) Bayesian-shrunk fallbacks: road_neutral == 0.5, clutch == 0.5
    assert t1_2024["road_neutral_win_pct"][0] == pytest.approx(0.5)
    assert t1_2024["clutch_win_pct"][0] == pytest.approx(0.5)

    # After 12 prior games in 2024 (first 2 net_eff=-2/+2, next 10 net_eff=+12):
    # Check momentum_last10 is strictly positive on game 13 (index 12)
    assert t1_2024["momentum_last10"][12] > 0.0

    # Matchup diffs are 100% finite
    matchups = games.filter(pl.col("season") == 2024).select(
        ["season", "game_id", "game_date", "home_id", "away_id"]
    )
    with_diffs = attach_matchup_signal_diffs(matchups, signals)
    for col in ALL_SIGNAL_KEYS:
        d_arr = with_diffs[f"diff_{col}"].to_numpy()
        assert np.all(np.isfinite(d_arr))
