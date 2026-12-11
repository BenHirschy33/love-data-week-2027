"""Unit tests for non-D1/postseason snapshot filtering and blind-spot diagnostics."""

from __future__ import annotations

from datetime import date

import polars as pl
import pytest

from src.benchmark import _build_team_season_snapshots
from src.config import DEFAULT_CONFIG
from src.diagnostics import run_blind_spot_diagnostics
from src.signals import ALL_SIGNAL_KEYS


def test_snapshot_filters_non_d1_and_freezes_pretourney() -> None:
    teams_df = pl.DataFrame(
        {
            "team_id": [2509, 100, 200],
            "display_name": ["Purdue Boilermakers", "Team 100", "Team 200"],
            "abbreviation": ["PUR", "T100", "T200"],
            "conference_id": [7, 7, 10],
            "conference_short_name": ["Big Ten", "Big Ten", "Other"],
            "logo": ["", "", ""],
        }
    )

    games = pl.DataFrame(
        {
            "season": [2024, 2024, 2024, 2024],
            "season_type": [2, 2, 3, 3],
            "tournament_id": [None, None, 22.0, 22.0],
            "game_date": [
                date(2024, 1, 15),
                date(2024, 2, 15),
                date(2024, 3, 22),
                date(2024, 3, 24),
            ],
            "home_id": [2509, 100, 2509, 2509],
            "away_id": [999999, 200, 200, 100],
            "home_score": [80, 75, 72, 68],
            "away_score": [60, 70, 65, 62],
            "home_current_rank": [10.0, 99.0, 4.0, 4.0],
            "away_current_rank": [99.0, 99.0, 13.0, 5.0],
        }
    )

    # Non-D1 ghost 999999 has highest adj_em, and postseason 2024-03-24 leaks adj_em=999.0
    efficiency = pl.DataFrame(
        {
            "season": [2024, 2024, 2024, 2024, 2024],
            "team_id": [2509, 100, 200, 999999, 2509],
            "game_date": [
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 3, 24),
            ],
            "adj_o": [105.0, 100.0, 95.0, 130.0, 999.0],
            "adj_d": [85.0, 90.0, 95.0, 70.0, 10.0],
            "adj_em": [20.0, 10.0, 0.0, 60.0, 989.0],
            "sos": [5.0, 3.0, -2.0, 0.0, 50.0],
        }
    )

    roster = pl.DataFrame(
        {
            "season": [2024, 2024, 2024, 2024, 2024],
            "team_id": [2509, 100, 200, 999999, 2509],
            "game_date": [
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 2, 15),
                date(2024, 3, 24),
            ],
            "net_eff_std": [8.0, 9.0, 10.0, 2.0, 0.1],
            "bench_points_share": [0.25, 0.25, 0.25, 0.25, 0.99],
            "top1_scoring_share": [0.25, 0.25, 0.25, 0.25, 0.01],
            "returning_pts_share": [0.6, 0.6, 0.6, 0.6, 0.99],
            "transfer_pts_share": [0.1, 0.1, 0.1, 0.1, 0.0],
        }
    )

    snap = _build_team_season_snapshots(games, efficiency, roster, teams_df, config=DEFAULT_CONFIG)

    # Non-D1 ghost 999999 must be excluded; ranks must be 1..3
    assert set(snap["team_id"].to_list()) == {2509, 100, 200}
    assert sorted(snap["adj_em_rank"].to_list()) == [1, 2, 3]

    pur = snap.filter(pl.col("team_id") == 2509).row(0, named=True)
    # Pre-tournament adj_em is 20.0 (not 989.0), pre-tournament wins=1, final_wins=3
    assert pur["adj_em"] == pytest.approx(20.0)
    assert pur["wins"] == 1
    assert pur["losses"] == 0
    assert pur["final_wins"] == 3
    assert pur["final_losses"] == 0


def test_blind_spot_diagnostics_attribution_and_recipe() -> None:
    teams_df = pl.DataFrame(
        {
            "team_id": [1, 2, 3, 4],
            "conference_id": [7, 7, 10, 10],
            "conference_short_name": ["Big Ten", "Big Ten", "MVC", "MVC"],
        }
    )

    # Build 20 games: 14 where systems are right, 6 upsets where Big Ten underdogs win
    # and clutch_win_pct / efg_margin strictly favor the winner.
    rows: list[dict[str, object]] = []
    for gid in range(20):
        is_upset = gid >= 14
        # Home is Big Ten (7) underdog in upsets; Away is MVC (10) favorite
        h_conf = 7 if is_upset or gid % 2 == 0 else 10
        a_conf = 10 if h_conf == 7 else 7
        home_win = 1.0 if (is_upset or gid < 7) else 0.0
        # Systems pick away in upsets (prob = 0.25), and pick correctly in non-upsets
        prob = 0.25 if is_upset else (0.80 if home_win == 1.0 else 0.20)

        row: dict[str, object] = {
            "season": 2024,
            "game_id": gid + 1,
            "home_win": home_win,
            "hca_sign": 0.0,
            "is_ncaa_tourney": True,
            "home_conference_id": h_conf,
            "away_conference_id": a_conf,
            "home_current_rank": 11.0 if is_upset else 3.0,
            "away_current_rank": 6.0 if is_upset else 14.0,
            "pred_ap_seed_prob": prob,
            "pred_net_wab_prob": prob,
            "pred_ncaa_rpi_prob": prob,
            "pred_elo_prob": prob,
        }
        for k in ALL_SIGNAL_KEYS:
            if k in ("clutch_win_pct", "efg_margin"):
                # Strictly favors actual winner (+1.5 if home_win == 1 else -1.5)
                row[f"diff_{k}"] = 1.5 if home_win == 1.0 else -1.5
            else:
                row[f"diff_{k}"] = 0.0
        rows.append(row)

    eval_df = pl.DataFrame(rows)
    res = run_blind_spot_diagnostics(eval_df, teams_df=teams_df, n_bootstrap=200, seed=7)

    assert set(res["systems"].keys()) == {"ap_seed", "net_wab", "ncaa_rpi", "elo"}
    ap = res["systems"]["ap_seed"]
    assert ap["n_games"] == 20
    assert ap["n_upsets"] == 6
    assert ap["upset_rate"] == pytest.approx(0.30)
    assert ap["accuracy"] == pytest.approx(0.70)

    # Seed tiers present
    tiers = {t["tier"]: t for t in ap["upset_by_seed_tier"]}
    assert set(tiers.keys()) == {"1-4", "5-8", "9-12", "13-16"}
    assert tiers["5-8"]["n_upsets"] == 6

    # Big Ten (conf 7) outperformed expectations (positive bias)
    bias_map = {c["conference_id"]: c for c in ap["conference_bias"]}
    assert bias_map[7]["bias"] > 0.0

    # clutch_win_pct and efg_margin have 100% catch rate and positive standardized edge
    sig_map = {s["key"]: s for s in ap["signal_attribution"]}
    for key in ("clutch_win_pct", "efg_margin"):
        assert sig_map[key]["pregame_catch_rate"] == pytest.approx(1.0)
        assert sig_map[key]["mean_standardized_edge"] > 0.0
        lo, hi = sig_map[key]["edge_ci_95"]
        assert lo <= sig_map[key]["mean_standardized_edge"] <= hi

    # Hole-filling WeightMap is a valid simplex over all 16 signals
    recipe = ap["hole_filling_weight_map"]
    assert set(recipe.keys()) == set(ALL_SIGNAL_KEYS)
    assert all(v >= 0.0 for v in recipe.values())
    assert sum(recipe.values()) == pytest.approx(1.0, abs=1e-4)
