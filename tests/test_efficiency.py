"""Unit tests for strictly walk-forward efficiency engine in src/efficiency.py."""

from __future__ import annotations

from datetime import date

import numpy as np
import polars as pl

from src.efficiency import EfficiencyConfig, compute_walkforward_efficiency


def _make_team_box_rows(
    games: list[tuple[int, int, date, int, int, float, float, bool]],
) -> pl.DataFrame:
    """Build minimal `team_box` from (game_id, season, date, home, away, h_eff, a_eff, neut)."""
    rows = []
    for gid, season, gdate, home_id, away_id, h_eff, a_eff, neut in games:
        rows.append(
            {
                "game_id": gid,
                "season": season,
                "game_date": gdate,
                "team_id": home_id,
                "opponent_team_id": away_id,
                "team_home_away": "home",
                "neutral_site": neut,
                "off_eff": h_eff,
                "def_eff": a_eff,
                "efg_off": 0.50,
                "tov_off": 0.15,
                "orb_off": 0.30,
                "ftr_off": 0.25,
                "efg_def": 0.45,
                "tov_def": 0.18,
            }
        )
        rows.append(
            {
                "game_id": gid,
                "season": season,
                "game_date": gdate,
                "team_id": away_id,
                "opponent_team_id": home_id,
                "team_home_away": "away",
                "neutral_site": neut,
                "off_eff": a_eff,
                "def_eff": h_eff,
                "efg_off": 0.45,
                "tov_off": 0.18,
                "orb_off": 0.28,
                "ftr_off": 0.22,
                "efg_def": 0.50,
                "tov_def": 0.15,
            }
        )
    return pl.DataFrame(rows)


def test_zero_future_game_leakage() -> None:
    """Mutating games on date t or t+1 must not alter pre-game ratings on date t."""
    base_games = [
        (1, 2024, date(2024, 1, 1), 1, 2, 105.0, 95.0, True),
        (2, 2024, date(2024, 1, 5), 2, 3, 100.0, 90.0, True),
        (3, 2024, date(2024, 1, 10), 1, 3, 110.0, 85.0, True),  # date t
        (4, 2024, date(2024, 1, 15), 1, 2, 98.0, 102.0, True),  # date t+1
    ]
    mutated_games = [
        (1, 2024, date(2024, 1, 1), 1, 2, 105.0, 95.0, True),
        (2, 2024, date(2024, 1, 5), 2, 3, 100.0, 90.0, True),
        (3, 2024, date(2024, 1, 10), 1, 3, 150.0, 40.0, True),  # mutated on t
        (4, 2024, date(2024, 1, 15), 1, 2, 50.0, 160.0, True),  # mutated on t+1
    ]

    r_base = compute_walkforward_efficiency(_make_team_box_rows(base_games))
    r_mut = compute_walkforward_efficiency(_make_team_box_rows(mutated_games))

    t_date = date(2024, 1, 10)
    b_t = r_base.filter(pl.col("game_date") <= t_date).sort(["team_id", "game_date"])
    m_t = r_mut.filter(pl.col("game_date") <= t_date).sort(["team_id", "game_date"])

    for col in ("adj_o", "adj_d", "adj_em", "sos", "hca", "efg_off", "tov_off"):
        np.testing.assert_allclose(
            b_t[col].to_numpy(),
            m_t[col].to_numpy(),
            atol=1e-12,
            err_msg=f"Leakage detected in column {col}",
        )


def test_sos_scaling_strong_vs_weak_opponent() -> None:
    """Beating a strong opponent by +10 beats beating a weak opponent by +10."""
    # Teams 1 & 2 are strong (beat 5 & 6 by +20); Teams 3 & 4 are weak (lose to 5 & 6 by -20).
    # Then Team 10 beats Team 1 (strong) by +10, while Team 20 beats Team 3 (weak) by +10.
    games = [
        (1, 2024, date(2024, 1, 1), 1, 5, 110.0, 90.0, True),
        (2, 2024, date(2024, 1, 1), 2, 6, 110.0, 90.0, True),
        (3, 2024, date(2024, 1, 1), 3, 5, 80.0, 100.0, True),
        (4, 2024, date(2024, 1, 1), 4, 6, 80.0, 100.0, True),
        (5, 2024, date(2024, 1, 5), 10, 1, 105.0, 95.0, True),  # +10 vs strong
        (6, 2024, date(2024, 1, 5), 20, 3, 105.0, 95.0, True),  # +10 vs weak
        (7, 2024, date(2024, 1, 10), 10, 20, 100.0, 100.0, True),  # checkpoint on Jan 10
    ]
    eff = compute_walkforward_efficiency(
        _make_team_box_rows(games),
        eff_config=EfficiencyConfig(ridge_alpha=5.0, prior_shrink=0.5),
    )
    jan10 = eff.filter(pl.col("game_date") == date(2024, 1, 10))
    t10 = jan10.filter(pl.col("team_id") == 10).row(0, named=True)
    t20 = jan10.filter(pl.col("team_id") == 20).row(0, named=True)

    assert t10["sos"] > t20["sos"]
    assert t10["adj_em"] > t20["adj_em"]
