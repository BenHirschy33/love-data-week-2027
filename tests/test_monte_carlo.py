"""Unit tests for topological bracket reconstruction, Exact Tree DP, and Monte Carlo."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from src.brackets import build_season_bracket_tree
from src.config import INGREDIENT_ORDER, N_INGREDIENTS
from src.monte_carlo import (
    compile_bracket_tree,
    evaluate_all_brackets_exact_dp,
    evaluate_bracket_exact_dp,
    optimize_bracket_objectives,
    simulate_bracket_monte_carlo,
)


def _make_synthetic_bracket_68() -> tuple[pl.DataFrame, pl.DataFrame]:
    """Create a full 68-team (67-game: 4 First Four + 63 Main) single-elimination bracket."""
    team_ids = list(range(1, 69))
    base_date = date(2024, 3, 20)
    rows: list[dict[str, object]] = []
    gid = 1000

    # 4 First Four games on Day 0 (61..64 beat 65..68 and advance)
    ff_winners: list[int] = []
    for k in range(4):
        t_a = 61 + k
        t_b = 65 + k
        rows.append(
            {
                "game_id": gid,
                "season": 2024,
                "season_type": 3,
                "tournament_id": 22.0,
                "game_date": base_date,
                "home_id": t_a,
                "away_id": t_b,
                "home_display_name": f"School {t_a}",
                "away_display_name": f"School {t_b}",
                "home_current_rank": 16.0,
                "away_current_rank": 16.0,
                "home_score": 70,
                "away_score": 60,
            }
        )
        ff_winners.append(t_a)
        gid += 1

    # 64-team main draw: teams 1..60 + 4 First Four winners (61..64)
    round_teams = list(range(1, 61)) + ff_winners
    for r_idx in range(6):  # R64, R32, S16, E8, F4, Champ
        g_date = base_date + timedelta(days=r_idx + 1)
        next_round: list[int] = []
        for i in range(0, len(round_teams), 2):
            t_a = round_teams[i]
            t_b = round_teams[i + 1]
            # Lower team_id wins (so team 1 is champion)
            h_win = t_a < t_b
            rows.append(
                {
                    "game_id": gid,
                    "season": 2024,
                    "season_type": 3,
                    "tournament_id": 22.0,
                    "game_date": g_date,
                    "home_id": t_a,
                    "away_id": t_b,
                    "home_display_name": f"School {t_a}",
                    "away_display_name": f"School {t_b}",
                    "home_current_rank": float(min(16, (t_a - 1) // 4 + 1)),
                    "away_current_rank": float(min(16, (t_b - 1) // 4 + 1)),
                    "home_score": 80 if h_win else 65,
                    "away_score": 65 if h_win else 80,
                }
            )
            next_round.append(t_a if h_win else t_b)
            gid += 1
        round_teams = next_round

    games_df = pl.DataFrame(rows)

    # Pre-tourney signals on March 10 + a post-tourney signal on March 25 (must be ignored!)
    sig_rows: list[dict[str, object]] = []
    for tid in team_ids:
        pre_row: dict[str, object] = {
            "season": 2024,
            "team_id": tid,
            "game_date": date(2024, 3, 10),
        }
        post_row: dict[str, object] = {
            "season": 2024,
            "team_id": tid,
            "game_date": date(2024, 3, 25),
        }
        for k in INGREDIENT_ORDER:
            # Better teams (lower tid) get higher pre-tourney signal
            pre_row[k] = float(100 - tid)
            # Poison post-tourney row with inverted extreme values to detect any leakage
            post_row[k] = float(-9999.0 if tid == 1 else 9999.0)
        sig_rows.append(pre_row)
        sig_rows.append(post_row)

    sigs_df = pl.DataFrame(sig_rows)
    return games_df, sigs_df


def test_topological_bracket_tree_and_zero_leakage() -> None:
    games_df, sigs_df = _make_synthetic_bracket_68()
    scales = np.ones(N_INGREDIENTS, dtype=np.float64)
    tree = build_season_bracket_tree(
        season=2024,
        season_tourney_games=games_df,
        team_signals_df=sigs_df,
        scales=scales,
    )

    assert tree["n_games"] == 67
    assert tree["champion_team_id"] == 1
    assert len(tree["teams"]) == 68

    nodes = tree["nodes"]
    # Verify topological ordering (every child index < parent index)
    for node in nodes:
        if node["left_child"] is not None:
            assert node["left_child"] < node["node_id"]
        if node["right_child"] is not None:
            assert node["right_child"] < node["node_id"]

    # Verify ESPN points sum to 1,920 and First Four has 0 pts
    total_pts = sum(int(n["points"]) for n in nodes)
    assert total_pts == 1920
    ff_nodes = [n for n in nodes if n["round_label"] == "First Four"]
    assert len(ff_nodes) == 4
    assert all(n["points"] == 0 for n in ff_nodes)

    # Zero postseason leakage: Team 1's z[1] (net_wab) must be positive (Mar 10), not -6.0
    z_team1 = tree["teams"]["1"]["z"]
    assert z_team1[1] > 0.0


def test_uncentered_signals_preserve_pairwise_diffs() -> None:
    games_df, sigs_df = _make_synthetic_bracket_68()
    # Set realistic uncentered magnitudes: elo_rating ~1500-1800, off_eff ~95-115
    sigs_uncentered = sigs_df.with_columns(
        (pl.lit(1500.0) + (pl.lit(68) - pl.col("team_id")) * 5.0).alias("elo_rating"),
        (pl.lit(95.0) + (pl.lit(68) - pl.col("team_id")) * 0.4).alias("off_eff"),
    )
    scales = np.ones(N_INGREDIENTS, dtype=np.float64)
    scales[3] = 100.0  # elo_rating std
    scales[5] = 8.0  # off_eff std
    tree = build_season_bracket_tree(2024, games_df, sigs_uncentered, scales=scales)
    compiled = compile_bracket_tree(tree)
    i1 = compiled.team_ids.index(1)
    i2 = compiled.team_ids.index(2)
    assert compiled.pairwise_d[i1, i2, 3] > 0.0
    assert compiled.pairwise_d[i1, i2, 5] > 0.0


def test_exact_dp_vs_monte_carlo_convergence() -> None:
    games_df, sigs_df = _make_synthetic_bracket_68()
    scales = np.full(N_INGREDIENTS, 20.0, dtype=np.float64)
    tree_dict = build_season_bracket_tree(
        season=2024,
        season_tourney_games=games_df,
        team_signals_df=sigs_df,
        scales=scales,
    )
    compiled = compile_bracket_tree(tree_dict)
    w = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)

    dp_res = evaluate_bracket_exact_dp(compiled, w, logit_scale=1.35)
    rng = np.random.default_rng(42)
    u_mat = rng.random((20000, compiled.n_nodes))
    mc_res = simulate_bracket_monte_carlo(compiled, w, u_mat, logit_scale=1.35)

    # Exact Tree DP and Monte Carlo mean ESPN score must converge tightly
    assert mc_res["mean_espn_score"] == pytest.approx(dp_res["exact_expected_espn_score"], abs=8.0)
    assert mc_res["champion_prob"] == pytest.approx(dp_res["champion_prob"], abs=0.015)

    agg = evaluate_all_brackets_exact_dp([compiled], w, logit_scale=1.35)
    assert agg["n_tournaments"] == 1
    assert agg["n_champions"] == 1
    assert agg["mean_expected_espn_score"] == dp_res["exact_expected_espn_score"]


def test_checkpoint_save_and_resume(tmp_path: Path) -> None:
    games_df, sigs_df = _make_synthetic_bracket_68()
    scales = np.full(N_INGREDIENTS, 20.0, dtype=np.float64)
    compiled = compile_bracket_tree(
        build_season_bracket_tree(2024, games_df, sigs_df, scales=scales)
    )
    ckpt = tmp_path / "mc_checkpoint.json"

    res1 = optimize_bracket_objectives(
        [compiled], n_sims=200, n_iterations=50, seed=7, checkpoint_path=ckpt
    )
    assert ckpt.exists()
    # Resume with higher iteration count
    res2 = optimize_bracket_objectives(
        [compiled], n_sims=200, n_iterations=100, seed=7, checkpoint_path=ckpt
    )
    assert (
        res2["best_bracket_score"]["metrics"]["mean_expected_espn_score"]
        >= res1["best_bracket_score"]["metrics"]["mean_expected_espn_score"]
    )
    assert sum(res2["best_bracket_score"]["weights"].values()) == pytest.approx(1.0, abs=1e-6)
    assert sum(res2["champion_predictor"]["weights"].values()) == pytest.approx(1.0, abs=1e-6)
