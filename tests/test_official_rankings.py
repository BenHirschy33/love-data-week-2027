"""Unit and zero-leakage tests for src/official_rankings.py."""

from __future__ import annotations

from datetime import date

import polars as pl
import pytest

from src.official_rankings import (
    OfficialRankingsConfig,
    compute_ap_seed_prior,
    compute_official_rankings,
    compute_walkforward_elo,
    compute_walkforward_rpi,
    compute_walkforward_wab,
)


def _synthetic_games_and_box() -> tuple[pl.DataFrame, pl.DataFrame]:
    games = pl.DataFrame(
        {
            "game_id": [1, 2, 3, 4, 5, 6],
            "season": [2024, 2024, 2024, 2024, 2025, 2025],
            "season_type": [2, 2, 2, 3, 2, 2],
            "tournament_id": [None, None, None, 22.0, None, None],
            "game_date": [
                date(2024, 1, 10),
                date(2024, 1, 12),
                date(2024, 1, 15),
                date(2024, 3, 22),
                date(2025, 1, 10),
                date(2025, 1, 15),
            ],
            "neutral_site": [False, False, True, True, False, False],
            "home_id": [1, 2, 3, 1, 1, 2],
            "away_id": [2, 3, 1, 4, 3, 4],
            "home_score": [80, 72, 60, 85, 78, 70],
            "away_score": [65, 68, 74, 55, 60, 75],
            "home_current_rank": [3.0, 99.0, 99.0, 1.0, 2.0, 99.0],
            "away_current_rank": [15.0, 99.0, 2.0, 16.0, 99.0, 10.0],
        }
    )

    box_rows = []
    for g in games.iter_rows(named=True):
        for tid, opp, pts, opp_pts, ha in (
            (g["home_id"], g["away_id"], g["home_score"], g["away_score"], "home"),
            (g["away_id"], g["home_id"], g["away_score"], g["home_score"], "away"),
        ):
            box_rows.append(
                {
                    "game_id": g["game_id"],
                    "season": g["season"],
                    "season_type": g["season_type"],
                    "game_date": g["game_date"],
                    "team_id": tid,
                    "opponent_team_id": opp,
                    "team_home_away": ha,
                    "neutral_site": g["neutral_site"],
                    "team_score": pts,
                    "opponent_team_score": opp_pts,
                    "possessions": 70.0,
                    "off_eff": 100.0 * pts / 70.0,
                    "def_eff": 100.0 * opp_pts / 70.0,
                    "efg_off": 0.52,
                    "tov_off": 0.16,
                    "orb_off": 0.30,
                    "ftr_off": 0.28,
                    "efg_def": 0.46,
                    "tov_def": 0.18,
                }
            )
    return games, pl.DataFrame(box_rows)


def test_ap_seed_prior_regular_season_and_march_madness() -> None:
    games, _ = _synthetic_games_and_box()
    ap = compute_ap_seed_prior(games)

    # 2024-01-10: home team 1 ranked #3 AP -> 26 - 3 = 23.0; away team 2 ranked #15 -> 11.0
    row_t1 = ap.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 10)))
    row_t2 = ap.filter((pl.col("team_id") == 2) & (pl.col("game_date") == date(2024, 1, 10)))
    assert row_t1["ap_seed_prior"][0] == pytest.approx(23.0)
    assert row_t2["ap_seed_prior"][0] == pytest.approx(11.0)

    # 2024-01-12: team 2 unranked (99.0) -> 0.0
    row_unranked = ap.filter((pl.col("team_id") == 2) & (pl.col("game_date") == date(2024, 1, 12)))
    assert row_unranked["ap_seed_prior"][0] == pytest.approx(0.0)

    # 2024-03-22 (March Madness): team 1 is #1 seed -> 17 - 1 = 16.0; team 4 is #16 seed -> 1.0
    mm_t1 = ap.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 3, 22)))
    mm_t4 = ap.filter((pl.col("team_id") == 4) & (pl.col("game_date") == date(2024, 3, 22)))
    assert mm_t1["ap_seed_prior"][0] == pytest.approx(16.0)
    assert mm_t4["ap_seed_prior"][0] == pytest.approx(1.0)


def test_elo_initial_hca_mov_and_offseason_regression() -> None:
    games, _ = _synthetic_games_and_box()
    cfg = OfficialRankingsConfig(elo_init=1500.0, elo_offseason_retention=0.75, elo_hca=65.0)
    elo = compute_walkforward_elo(games, rankings_config=cfg)

    # First game (2024-01-10): both teams start at 1500.0
    d1 = elo.filter(pl.col("game_date") == date(2024, 1, 10))
    assert d1["elo_rating"].to_list() == [pytest.approx(1500.0), pytest.approx(1500.0)]

    # Team 1 won at home by 15 -> pre-game Elo on 2024-01-15 must be > 1500.0
    t1_d3 = elo.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 15)))
    assert t1_d3["elo_rating"][0] > 1500.0

    # Offseason regression into 2025-01-10: Team 1 won on 2024-03-22 (85-55),
    # so end-of-2024 Elo > pre-2024-03-22 Elo, and 2025-01-10 regresses 25% toward 1500.0.
    t1_mm = elo.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 3, 22)))
    t1_2025 = elo.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2025, 1, 10)))
    assert t1_2025["elo_rating"][0] > t1_mm["elo_rating"][0]
    # Verify exact 0.75 retention on a 1-game season -> next season transition
    two_season_games = games.filter(pl.col("game_id").is_in([1, 5]))
    two_elo = compute_walkforward_elo(two_season_games, rankings_config=cfg)
    t2_2025 = two_elo.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2025, 1, 10)))
    t1_after_g1 = elo.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 15)))
    expected_regressed = 1500.0 + 0.75 * (t1_after_g1["elo_rating"][0] - 1500.0)
    assert t2_2025["elo_rating"][0] == pytest.approx(expected_regressed, abs=1e-9)


def test_rpi_location_adjusted_wp_and_owp() -> None:
    games = pl.DataFrame(
        {
            "game_id": [1, 2],
            "season": [2024, 2024],
            "season_type": [2, 2],
            "tournament_id": [None, None],
            "game_date": [date(2024, 1, 10), date(2024, 1, 15)],
            "neutral_site": [False, False],
            "home_id": [1, 2],
            "away_id": [2, 1],
            "home_score": [70, 60],
            "away_score": [60, 70],
            "home_current_rank": [99.0, 99.0],
            "away_current_rank": [99.0, 99.0],
        }
    )
    rpi = compute_walkforward_rpi(games)
    # Day 1 (no prior games): 0.25*0.5 + 0.5*0.5 + 0.25*0.5 = 0.5
    d1 = rpi.filter(pl.col("game_date") == date(2024, 1, 10))
    assert d1["ncaa_rpi"].to_list() == [pytest.approx(0.5), pytest.approx(0.5)]

    # Day 2: Team 1 beat Team 2 at home -> WP(1) = 1.0, OWP(1) = 0.5 (Team 2 has 0 games excl 1)
    # OOWP(1) = 0.5 -> 0.25*1.0 + 0.50*0.5 + 0.25*0.5 = 0.625
    t1_d2 = rpi.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 15)))
    t2_d2 = rpi.filter((pl.col("team_id") == 2) & (pl.col("game_date") == date(2024, 1, 15)))
    assert t1_d2["ncaa_rpi"][0] == pytest.approx(0.625)
    assert t2_d2["ncaa_rpi"][0] == pytest.approx(0.375)


def test_wab_positive_for_wins_above_bubble_and_skips_non_d1() -> None:
    games = pl.DataFrame(
        {
            "game_id": [1, 2, 3],
            "season": [2024, 2024, 2024],
            "season_type": [2, 2, 2],
            "tournament_id": [None, None, None],
            "game_date": [date(2024, 1, 10), date(2024, 1, 12), date(2024, 1, 15)],
            "neutral_site": [False, False, True],
            "home_id": [1, 1, 1],
            "away_id": [2, 999, 2],
            "home_score": [80, 100, 75],
            "away_score": [60, 40, 70],
            "home_current_rank": [99.0, 99.0, 99.0],
            "away_current_rank": [99.0, 99.0, 99.0],
        }
    )
    eff_df = pl.DataFrame(
        {
            "season": [2024, 2024, 2024, 2024],
            "game_date": [
                date(2024, 1, 12),
                date(2024, 1, 12),
                date(2024, 1, 15),
                date(2024, 1, 15),
            ],
            "team_id": [1, 2, 1, 2],
            "adj_em": [15.0, 5.0, 16.0, 4.0],
            "hca": [3.0, 3.0, 3.0, 3.0],
        }
    )
    wab = compute_walkforward_wab(games, eff_df=eff_df, d1_team_ids={1, 2})
    # Day 1: no prior games -> 0.0
    t1_d1 = wab.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 10)))
    assert t1_d1["net_wab"][0] == pytest.approx(0.0)
    # Day 3: only D1 game 1 (team 1 beat team 2 at home) counts; non-D1 game 2 (vs 999) is skipped.
    # bubble_em = min(16.0, 4.0) = 4.0; opp_em = 4.0; loc_sign = +1 -> diff = +3.0 > 0
    # So p_bubble > 0.5, and 1.0 - p_bubble is strictly in (0.0, 0.5).
    t1_d3 = wab.filter((pl.col("team_id") == 1) & (pl.col("game_date") == date(2024, 1, 15)))
    t2_d3 = wab.filter((pl.col("team_id") == 2) & (pl.col("game_date") == date(2024, 1, 15)))
    assert 0.0 < t1_d3["net_wab"][0] < 0.5
    assert t2_d3["net_wab"][0] < 0.0


def test_official_rankings_strict_zero_future_leakage() -> None:
    games, box = _synthetic_games_and_box()
    cutoff = date(2024, 1, 15)

    baseline = compute_official_rankings(games, team_box_df=box)
    base_prefix = baseline.filter(pl.col("game_date") <= cutoff)

    # Mutate all game outcomes/scores >= cutoff and future game_dates > cutoff.
    mutated_games = games.with_columns(
        pl.when(pl.col("game_date") >= cutoff)
        .then(pl.col("away_score") + 40)
        .otherwise(pl.col("home_score"))
        .alias("home_score"),
        pl.when(pl.col("game_date") >= cutoff)
        .then(pl.col("home_score") - 20)
        .otherwise(pl.col("away_score"))
        .alias("away_score"),
    )
    mutated_box = box.with_columns(
        pl.when(pl.col("game_date") >= cutoff)
        .then(pl.col("off_eff") - 25.0)
        .otherwise(pl.col("off_eff"))
        .alias("off_eff")
    )

    after_mutation = compute_official_rankings(mutated_games, team_box_df=mutated_box)
    mutated_prefix = after_mutation.filter(pl.col("game_date") <= cutoff)

    assert base_prefix.shape == mutated_prefix.shape
    for col in ("ap_seed_prior", "net_wab", "ncaa_rpi", "elo_rating"):
        assert base_prefix[col].to_list() == pytest.approx(mutated_prefix[col].to_list(), abs=1e-12)
