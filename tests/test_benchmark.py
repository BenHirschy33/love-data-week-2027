"""Unit and synthetic end-to-end tests for benchmark metrics, bootstrap CIs, and JSON export."""

from __future__ import annotations

import math
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from src.benchmark import (
    compute_brier_score,
    compute_calibration_curve,
    compute_log_loss,
    compute_model_metrics,
    compute_spread_mae,
    paired_bootstrap_delta,
)
from src.config import LeagueConfig
from src.export import export_all, verify_exports, write_strict_json


def test_metric_math_exactness() -> None:
    y = np.array([1.0, 0.0, 1.0, 0.0])
    p = np.array([0.8, 0.2, 0.6, 0.4])
    margin = np.array([10.0, -6.0, 4.0, -2.0])
    spread = np.array([8.0, -4.0, 2.0, -4.0])

    # Brier: mean([0.04, 0.04, 0.16, 0.16]) = 0.10
    assert compute_brier_score(y, p) == pytest.approx(0.10, abs=1e-9)
    # Log loss: -mean([log(0.8), log(0.8), log(0.6), log(0.6)])
    expected_ll = -0.5 * (math.log(0.8) + math.log(0.6))
    assert compute_log_loss(y, p) == pytest.approx(expected_ll, abs=1e-9)
    # Spread MAE: mean([2, 2, 2, 2]) = 2.0
    assert compute_spread_mae(margin, spread) == pytest.approx(2.0, abs=1e-9)

    cal = compute_calibration_curve(y, p, n_bins=10)
    assert len(cal) == 10
    assert sum(b["n_games"] for b in cal) == 4


def test_disagreement_win_rate() -> None:
    y = np.array([1.0, 0.0, 1.0, 0.0])
    margin = np.array([5.0, -5.0, 5.0, -5.0])
    ap_prob = np.array([0.4, 0.6, 0.6, 0.4])  # agrees on last 2, disagrees on first 2
    model_prob = np.array([0.7, 0.3, 0.7, 0.3])  # model is 4/4, AP is 2/4
    metrics = compute_model_metrics(y, margin, model_prob, margin, ap_seed_prob=ap_prob)
    dis = metrics["disagreement_vs_ap_seed"]
    assert dis is not None
    assert dis["n_disagreements"] == 2
    assert dis["model_win_rate"] == pytest.approx(1.0)
    assert dis["ap_seed_win_rate"] == pytest.approx(0.0)


def test_paired_bootstrap_ci_identifies_better_model() -> None:
    rng = np.random.default_rng(7)
    n = 200
    y = rng.integers(0, 2, size=n).astype(np.float64)
    # Model A is sharp & accurate; Model B is noisy around 0.5
    prob_a = np.where(y == 1.0, 0.85, 0.15)
    prob_b = np.where(y == 1.0, 0.55, 0.45)

    res = paired_bootstrap_delta(y, prob_a, prob_b, n_bootstrap=500, seed=42)
    assert res["n_games"] == n
    assert res["delta_brier"] < 0.0
    assert res["brier_ci_95"][1] < 0.0
    assert res["delta_log_loss"] < 0.0
    assert res["log_loss_ci_95"][1] < 0.0
    assert 0.0 <= res["brier_p_value"] <= 1.0


def test_write_strict_json_rejects_nan(tmp_path: Path) -> None:
    bad_payload = {"ok": 1.0, "bad": float("nan")}
    with pytest.raises(ValueError):
        write_strict_json(bad_payload, tmp_path / "bad.json")


def _write_synthetic_parquet_dataset(raw_dir: Path) -> None:
    """Create minimal synthetic SportsDataverse parquet files for E2E export verification."""
    raw_dir.mkdir(parents=True, exist_ok=True)

    # 4 teams (including Purdue 2509 in Big Ten 7)
    teams_tbl = pa.table(
        {
            "team_id": [2509, 100, 200, 300],
            "abbreviation": ["PUR", "T1", "T2", "T3"],
            "display_name": ["Purdue Boilermakers", "Team One", "Team Two", "Team Three"],
            "short_name": ["Purdue", "Team 1", "Team 2", "Team 3"],
            "team": ["Purdue", "Team 1", "Team 2", "Team 3"],
            "mascot": ["Boilermakers", "A", "B", "C"],
            "nickname": ["Purdue", "T1", "T2", "T3"],
            "conference_id": [7, 7, 10, 10],
            "conference_name": [
                "Big Ten Conference",
                "Big Ten Conference",
                "Other",
                "Other",
            ],
            "conference_short_name": ["Big Ten", "Big Ten", "Other", "Other"],
            "logo": ["", "", "", ""],
        }
    )
    pq.write_table(teams_tbl, raw_dir / "teams.parquet")

    games_rows = []
    tb_rows = []
    gb_rows = []

    team_ids = [2509, 100, 200, 300]
    gid = 1
    for season in (2023, 2024):
        base_d = date(season - 1, 11, 15)
        for round_idx in range(4):
            d = base_d + timedelta(days=round_idx * 5)
            # Pairings: (2509 vs 100), (200 vs 300), then (2509 vs 200), (100 vs 300)
            pairs = [(2509, 100), (200, 300)] if round_idx % 2 == 0 else [(2509, 200), (100, 300)]
            for h_id, a_id in pairs:
                if round_idx % 2 == 0:
                    h_score, a_score = 78, 64
                else:
                    h_score, a_score = 62, 74
                h_win = h_score > a_score
                h_rank = 10.0 if h_id == 2509 else 99.0
                a_rank = 20.0 if a_id == 100 else 99.0
                games_rows.append(
                    {
                        "game_id": gid,
                        "season": season,
                        "season_type": 2,
                        "game_date": d,
                        "neutral_site": False,
                        "conference_competition": False,
                        "tournament_id": None,
                        "status_type_completed": True,
                        "home_id": h_id,
                        "home_location": f"Loc {h_id}",
                        "home_display_name": f"Team {h_id}",
                        "home_abbreviation": f"T{h_id}",
                        "home_conference_id": 7 if h_id in (2509, 100) else 10,
                        "home_score": h_score,
                        "home_winner": h_win,
                        "home_current_rank": h_rank,
                        "away_id": a_id,
                        "away_location": f"Loc {a_id}",
                        "away_display_name": f"Team {a_id}",
                        "away_abbreviation": f"T{a_id}",
                        "away_conference_id": 7 if a_id in (2509, 100) else 10,
                        "away_score": a_score,
                        "away_winner": not h_win,
                        "away_current_rank": a_rank,
                    }
                )
                for tid, oid, pts, opts, ha, win in (
                    (h_id, a_id, h_score, a_score, "home", h_win),
                    (a_id, h_id, a_score, h_score, "away", not h_win),
                ):
                    tb_rows.append(
                        {
                            "game_id": gid,
                            "season": season,
                            "season_type": 2,
                            "game_date": d,
                            "team_id": tid,
                            "team_display_name": f"Team {tid}",
                            "team_home_away": ha,
                            "team_score": pts,
                            "team_winner": win,
                            "field_goals_made": 28,
                            "field_goals_attempted": 60,
                            "three_point_field_goals_made": 6,
                            "three_point_field_goals_attempted": 18,
                            "free_throws_made": 10,
                            "free_throws_attempted": 14,
                            "offensive_rebounds": 10,
                            "defensive_rebounds": 24,
                            "total_rebounds": 34,
                            "turnovers": 12,
                            "total_turnovers": 12,
                            "assists": 15,
                            "steals": 7,
                            "blocks": 3,
                            "fouls": 16,
                            "opponent_team_id": oid,
                            "opponent_team_score": opts,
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
                                "athlete_display_name": f"Player {tid}-{slot}",
                                "team_id": tid,
                                "minutes": 30.0 if slot == 0 else 20.0,
                                "points": int(pts * (0.45 if slot == 0 else 0.55)),
                                "field_goals_made": 10,
                                "field_goals_attempted": 20,
                                "three_point_field_goals_made": 2,
                                "three_point_field_goals_attempted": 6,
                                "free_throws_made": 4,
                                "free_throws_attempted": 5,
                                "offensive_rebounds": 3,
                                "defensive_rebounds": 6,
                                "rebounds": 9,
                                "assists": 4,
                                "steals": 2,
                                "blocks": 1,
                                "turnovers": 3,
                                "fouls": 2,
                                "starter": slot == 0,
                                "did_not_play": False,
                                "home_away": ha,
                                "team_score": pts,
                                "opponent_team_id": oid,
                                "opponent_team_score": opts,
                            }
                        )
                gid += 1

        # Add 1 NCAA tournament game in 2024
        if season == 2024:
            d_t = date(2024, 3, 22)
            games_rows.append(
                {
                    "game_id": gid,
                    "season": 2024,
                    "season_type": 3,
                    "game_date": d_t,
                    "neutral_site": True,
                    "conference_competition": False,
                    "tournament_id": 22.0,
                    "status_type_completed": True,
                    "home_id": 2509,
                    "home_location": "Purdue",
                    "home_display_name": "Purdue Boilermakers",
                    "home_abbreviation": "PUR",
                    "home_conference_id": 7,
                    "home_score": 70,
                    "home_winner": True,
                    "home_current_rank": 5.0,
                    "away_id": 200,
                    "away_location": "Loc 200",
                    "away_display_name": "Team Two",
                    "away_abbreviation": "T2",
                    "away_conference_id": 10,
                    "away_score": 62,
                    "away_winner": False,
                    "away_current_rank": 12.0,
                }
            )
            for tid, oid, pts, opts, ha, win in (
                (2509, 200, 70, 62, "home", True),
                (200, 2509, 62, 70, "away", False),
            ):
                tb_rows.append(
                    {
                        "game_id": gid,
                        "season": 2024,
                        "season_type": 3,
                        "game_date": d_t,
                        "team_id": tid,
                        "team_display_name": f"Team {tid}",
                        "team_home_away": ha,
                        "team_score": pts,
                        "team_winner": win,
                        "field_goals_made": 25,
                        "field_goals_attempted": 55,
                        "three_point_field_goals_made": 7,
                        "three_point_field_goals_attempted": 18,
                        "free_throws_made": 13,
                        "free_throws_attempted": 16,
                        "offensive_rebounds": 9,
                        "defensive_rebounds": 23,
                        "total_rebounds": 32,
                        "turnovers": 11,
                        "total_turnovers": 11,
                        "assists": 14,
                        "steals": 6,
                        "blocks": 3,
                        "fouls": 15,
                        "opponent_team_id": oid,
                        "opponent_team_score": opts,
                    }
                )
            gid += 1

    pq.write_table(pa.Table.from_pylist(games_rows), raw_dir / "games.parquet")
    pq.write_table(pa.Table.from_pylist(tb_rows), raw_dir / "team_box.parquet")
    pq.write_table(pa.Table.from_pylist(gb_rows), raw_dir / "game_box.parquet")
    assert len(team_ids) == 4


def test_export_and_verify_synthetic_e2e(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    raw_dir = tmp_path / "raw"
    out_dir = tmp_path / "processed"
    _write_synthetic_parquet_dataset(raw_dir)

    # Restrict eval_seasons to (2024,) for the synthetic fixture
    monkeypatch.setattr(
        "src.benchmark.BenchmarkConfig.eval_seasons",
        (2024,),
    )
    monkeypatch.setattr(
        "src.benchmark.BenchmarkConfig.tourney_eval_seasons",
        (2024,),
    )
    monkeypatch.setattr(
        "src.benchmark.DEFAULT_CONFIG",
        LeagueConfig(eval_seasons=(2024,)),
    )

    sizes = export_all(
        data_dir=raw_dir,
        output_dir=out_dir,
        barttorvik_cache_dir=tmp_path / "no_cache",
        allow_barttorvik_network=False,
        verify=True,
    )
    assert set(sizes.keys()) == {
        "summary_and_diagnostics.json",
        "team_seasons.json",
        "notable_games.json",
        "purdue_spotlight.json",
        "ranking_lab.json",
    }
    verified = verify_exports(out_dir)
    assert verified == sizes

    import json

    lab = json.loads((out_dir / "ranking_lab.json").read_text(encoding="utf-8"))
    assert len(lab["ingredients"]) == 20
    assert set(lab["presets"].keys()) == {
        "regular_season",
        "conference_tournaments",
        "march_madness",
    }
    assert "best_bracket_score" in lab["presets"]["march_madness"]
    assert "champion_predictor" in lab["presets"]["march_madness"]

    ts = json.loads((out_dir / "team_seasons.json").read_text(encoding="utf-8"))
    assert len(ts["ingredient_order"]) == 20
    assert all(len(t["pcts"]) == 20 for t in ts["teams"])
    assert not any(t["team_name"] == f"Team {t['team_id']}" for t in ts["teams"])
