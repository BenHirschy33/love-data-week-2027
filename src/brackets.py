"""Topological NCAA Tournament bracket tree reconstruction with zero-leakage team vectors."""

from __future__ import annotations

from collections import deque
from typing import Any

import numpy as np
import polars as pl

from src.config import DEFAULT_CONFIG, INGREDIENT_ORDER, N_INGREDIENTS, LeagueConfig
from src.signals import SIGNAL_FALLBACKS

ROUND_POINTS_BY_DEPTH: dict[int, int] = {
    0: 320,
    1: 160,
    2: 80,
    3: 40,
    4: 20,
    5: 10,
    6: 0,
}

ROUND_LABELS_BY_DEPTH: dict[int, str] = {
    0: "Championship",
    1: "Final Four",
    2: "Elite 8",
    3: "Sweet 16",
    4: "Round of 32",
    5: "Round of 64",
    6: "First Four",
}

RAW_SIGNAL_FALLBACKS: dict[str, float] = {
    "ap_seed_prior": 0.0,
    "net_wab": 0.0,
    "ncaa_rpi": 0.5,
    "elo_rating": 1500.0,
    **SIGNAL_FALLBACKS,
}


def compute_walkforward_signal_scales(
    games_df: pl.DataFrame,
    team_signals_df: pl.DataFrame,
    seasons: list[int] | tuple[int, ...],
) -> dict[int, np.ndarray]:
    """Compute strictly prior-season (`season < S`) differential std scales for 20 signals."""
    if games_df.is_empty() or team_signals_df.is_empty():
        return {int(s): np.ones(N_INGREDIENTS, dtype=np.float64) for s in seasons}

    valid = games_df.filter(
        pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    ).select(["season", "game_date", "home_id", "away_id"])

    sig_cols = [c for c in INGREDIENT_ORDER if c in team_signals_df.columns]
    home_sig = team_signals_df.select(
        [
            "season",
            pl.col("team_id").alias("home_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_h_{c}") for c in sig_cols],
        ]
    )
    away_sig = team_signals_df.select(
        [
            "season",
            pl.col("team_id").alias("away_id"),
            "game_date",
            *[pl.col(c).cast(pl.Float64).alias(f"_a_{c}") for c in sig_cols],
        ]
    )

    joined = valid.join(home_sig, on=["season", "home_id", "game_date"], how="inner").join(
        away_sig, on=["season", "away_id", "game_date"], how="inner"
    )

    diff_exprs = [
        (
            pl.col(f"_h_{c}").fill_null(RAW_SIGNAL_FALLBACKS[c])
            - pl.col(f"_a_{c}").fill_null(RAW_SIGNAL_FALLBACKS[c])
        ).alias(c)
        if c in sig_cols
        else pl.lit(0.0, dtype=pl.Float64).alias(c)
        for c in INGREDIENT_ORDER
    ]
    diffs_df = joined.select(["season", *diff_exprs])

    scales_by_season: dict[int, np.ndarray] = {}
    for s in sorted({int(x) for x in seasons}):
        prior = diffs_df.filter(pl.col("season") < s)
        scales = np.ones(N_INGREDIENTS, dtype=np.float64)
        if len(prior) > 1:
            mat = prior.select(list(INGREDIENT_ORDER)).to_numpy().astype(np.float64)
            for j in range(N_INGREDIENTS):
                col = mat[:, j]
                fin = col[np.isfinite(col)]
                if len(fin) > 1:
                    sd = float(np.std(fin))
                    if sd > 1e-6:
                        scales[j] = sd
        scales_by_season[s] = scales

    return scales_by_season


def _extract_season_pre_tourney_vectors(
    season: int,
    tourney_games: pl.DataFrame,
    team_signals_df: pl.DataFrame,
    scales: np.ndarray,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> dict[int, dict[str, Any]]:
    """Build strictly pre-Selection-Sunday (`game_date < min_tourney_date`) team vectors."""
    min_date = tourney_games["game_date"].min()
    if min_date is None:
        return {}

    # Collect tournament participants, names, and Selection Sunday seeds
    participants: dict[int, dict[str, Any]] = {}
    for row in tourney_games.iter_rows(named=True):
        for side in ("home", "away"):
            tid = int(row[f"{side}_id"])
            raw_seed = row.get(f"{side}_current_rank")
            seed_val: int | None = None
            if raw_seed is not None:
                try:
                    rs = float(raw_seed)
                    if 1.0 <= rs <= 16.0 and rs < config.unranked_sentinel:
                        seed_val = int(round(rs))
                except (TypeError, ValueError):
                    seed_val = None

            name = row.get(f"{side}_display_name") or f"Team {tid}"
            if tid not in participants:
                participants[tid] = {
                    "team_id": tid,
                    "team_name": str(name),
                    "seed": seed_val,
                }
            elif participants[tid]["seed"] is None and seed_val is not None:
                participants[tid]["seed"] = seed_val

    pre_sigs = (
        team_signals_df.filter(
            (pl.col("season") == season)
            & (pl.col("game_date") < min_date)
            & pl.col("team_id").is_in(list(participants.keys()))
        )
        .sort(["team_id", "game_date"])
        .group_by("team_id")
        .last()
    )

    sig_by_team: dict[int, dict[str, float]] = {}
    for row in pre_sigs.iter_rows(named=True):
        tid = int(row["team_id"])
        sig_by_team[tid] = {
            k: float(row[k])
            if (k in row and row[k] is not None and np.isfinite(float(row[k])))
            else RAW_SIGNAL_FALLBACKS[k]
            for k in INGREDIENT_ORDER
        }

    fallback_vec = np.array([RAW_SIGNAL_FALLBACKS[k] for k in INGREDIENT_ORDER], dtype=np.float64)
    out: dict[int, dict[str, Any]] = {}
    for tid, meta in sorted(participants.items()):
        raw_map = sig_by_team.get(tid, dict(RAW_SIGNAL_FALLBACKS))
        seed_val = meta["seed"]
        # Selection Sunday seed is known strictly prior to any tournament game
        if seed_val is not None:
            raw_map = dict(raw_map)
            raw_map["ap_seed_prior"] = float(17 - seed_val)

        raw_vec = np.array([raw_map.get(k, RAW_SIGNAL_FALLBACKS[k]) for k in INGREDIENT_ORDER])
        # Center around league fallback before clipping so uncentered scales (Elo~1500, AdjO~95)
        # do not saturate to +/-6.0 and zero out pairwise differences.
        z_vec = np.clip(
            np.nan_to_num((raw_vec - fallback_vec) / scales, nan=0.0, posinf=6.0, neginf=-6.0),
            -6.0,
            6.0,
        )
        out[tid] = {
            "team_id": tid,
            "team_name": meta["team_name"],
            "seed": seed_val,
            "z": [round(float(v), 2) for v in z_vec],
        }

    return out


def build_season_bracket_tree(
    season: int,
    season_tourney_games: pl.DataFrame,
    team_signals_df: pl.DataFrame,
    scales: np.ndarray,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> dict[str, Any]:
    """Reconstruct a single season's topological single-elimination bracket tree."""
    ordered = season_tourney_games.filter(
        pl.col("home_score").is_not_null()
        & pl.col("away_score").is_not_null()
        & (pl.col("home_score") != pl.col("away_score"))
    ).sort(["game_date", "game_id"])

    if ordered.is_empty():
        return {
            "season": int(season),
            "n_games": 0,
            "root_node_id": None,
            "champion_team_id": None,
            "teams": {},
            "nodes": [],
        }

    teams_map = _extract_season_pre_tourney_vectors(
        season=season,
        tourney_games=ordered,
        team_signals_df=team_signals_df,
        scales=scales,
        config=config,
    )

    raw_nodes: list[dict[str, Any]] = []
    last_game_for_team: dict[int, int] = {}
    has_parent: set[int] = set()

    for idx, row in enumerate(ordered.iter_rows(named=True)):
        h_id = int(row["home_id"])
        a_id = int(row["away_id"])
        h_score = int(row["home_score"])
        a_score = int(row["away_score"])
        winner_id = h_id if h_score > a_score else a_id

        left_child = last_game_for_team.get(h_id)
        right_child = last_game_for_team.get(a_id)
        if left_child is not None:
            has_parent.add(left_child)
        if right_child is not None:
            has_parent.add(right_child)

        raw_nodes.append(
            {
                "raw_id": idx,
                "game_id": int(row["game_id"]),
                "game_date": row["game_date"].isoformat(),
                "left_child": left_child,
                "right_child": right_child,
                "left_team_id": h_id if left_child is None else None,
                "right_team_id": a_id if right_child is None else None,
                "actual_home_id": h_id,
                "actual_away_id": a_id,
                "actual_winner_id": winner_id,
                "home_score": h_score,
                "away_score": a_score,
            }
        )
        last_game_for_team[h_id] = idx
        last_game_for_team[a_id] = idx

    roots = [n["raw_id"] for n in raw_nodes if n["raw_id"] not in has_parent]
    root_raw_id = roots[-1] if roots else len(raw_nodes) - 1

    # Compute depth from root via BFS
    depths: dict[int, int] = {root_raw_id: 0}
    q: deque[int] = deque([root_raw_id])
    while q:
        cur = q.popleft()
        d = depths[cur]
        node = raw_nodes[cur]
        for child_key in ("left_child", "right_child"):
            cid = node[child_key]
            if cid is not None and cid not in depths:
                depths[cid] = d + 1
                q.append(cid)

    # Topological post-order from root (children always appear before parents)
    post_order: list[int] = []
    visited: set[int] = set()

    def _dfs(nid: int) -> None:
        if nid in visited:
            return
        visited.add(nid)
        node = raw_nodes[nid]
        if node["left_child"] is not None:
            _dfs(node["left_child"])
        if node["right_child"] is not None:
            _dfs(node["right_child"])
        post_order.append(nid)

    _dfs(root_raw_id)
    # Include any disconnected nodes in synthetic/partial tests
    for n in raw_nodes:
        if n["raw_id"] not in visited:
            _dfs(n["raw_id"])

    raw_to_topo = {raw_id: topo_id for topo_id, raw_id in enumerate(post_order)}
    nodes_out: list[dict[str, Any]] = []
    for topo_id, raw_id in enumerate(post_order):
        rn = raw_nodes[raw_id]
        depth = depths.get(raw_id, 0)
        pts = ROUND_POINTS_BY_DEPTH.get(depth, 0)
        r_label = ROUND_LABELS_BY_DEPTH.get(depth, f"Round {depth}")
        nodes_out.append(
            {
                "node_id": topo_id,
                "game_id": rn["game_id"],
                "game_date": rn["game_date"],
                "depth": depth,
                "round_label": r_label,
                "points": pts,
                "left_child": raw_to_topo[rn["left_child"]]
                if rn["left_child"] is not None
                else None,
                "right_child": raw_to_topo[rn["right_child"]]
                if rn["right_child"] is not None
                else None,
                "left_team_id": rn["left_team_id"],
                "right_team_id": rn["right_team_id"],
                "actual_winner_id": rn["actual_winner_id"],
            }
        )

    root_topo_id = raw_to_topo[root_raw_id]
    champ_id = nodes_out[root_topo_id]["actual_winner_id"]

    return {
        "season": int(season),
        "n_games": len(nodes_out),
        "root_node_id": root_topo_id,
        "champion_team_id": champ_id,
        "teams": {str(tid): info for tid, info in teams_map.items()},
        "nodes": nodes_out,
    }


def build_all_bracket_trees(
    games_df: pl.DataFrame,
    team_signals_df: pl.DataFrame,
    tourney_seasons: tuple[int, ...] = (2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026),
    config: LeagueConfig = DEFAULT_CONFIG,
) -> dict[str, Any]:
    """Reconstruct topological bracket trees for all NCAA Tournament seasons."""
    mm_games = games_df.filter(
        (pl.col("season_type") == config.postseason_type)
        & (pl.col("tournament_id") == config.ncaa_tournament_id)
        & pl.col("season").is_in(list(tourney_seasons))
    )

    present_seasons = sorted(int(s) for s in mm_games["season"].unique().to_list())
    scales_by_season = compute_walkforward_signal_scales(
        games_df=games_df,
        team_signals_df=team_signals_df,
        seasons=present_seasons,
    )

    trees: dict[str, dict[str, Any]] = {}
    total_games = 0
    for s in present_seasons:
        s_games = mm_games.filter(pl.col("season") == s)
        tree = build_season_bracket_tree(
            season=s,
            season_tourney_games=s_games,
            team_signals_df=team_signals_df,
            scales=scales_by_season[s],
            config=config,
        )
        trees[str(s)] = tree
        total_games += int(tree["n_games"])

    return {
        "seasons": present_seasons,
        "n_tournaments": len(present_seasons),
        "total_games": total_games,
        "trees": trees,
    }
