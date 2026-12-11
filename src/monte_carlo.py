"""Exact Tree DP bracket evaluator & vectorized Monte Carlo simulator/optimizer."""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from src.config import INGREDIENT_ORDER, N_INGREDIENTS


@dataclass(frozen=True)
class CompiledBracketTree:
    """Pre-compiled topological bracket tree for sub-millisecond DP & MC evaluation."""

    season: int
    n_teams: int
    n_nodes: int
    root_node_id: int
    champion_idx: int
    team_ids: tuple[int, ...]
    pairwise_d: np.ndarray  # (n_teams, n_teams, N_INGREDIENTS)
    left_child: np.ndarray  # (n_nodes,) int64 (-1 if leaf)
    right_child: np.ndarray  # (n_nodes,) int64 (-1 if leaf)
    left_team_idx: np.ndarray  # (n_nodes,) int64 (-1 if internal)
    right_team_idx: np.ndarray  # (n_nodes,) int64 (-1 if internal)
    points: np.ndarray  # (n_nodes,) float64
    actual_winner_idx: np.ndarray  # (n_nodes,) int64
    round_labels: tuple[str, ...]


def compile_bracket_tree(tree_dict: dict[str, Any]) -> CompiledBracketTree:
    """Compile a JSON-serializable season bracket tree into vectorized NumPy arrays."""
    teams_map: dict[str, dict[str, Any]] = tree_dict["teams"]
    sorted_tids = sorted(int(k) for k in teams_map.keys())
    tid_to_idx = {tid: idx for idx, tid in enumerate(sorted_tids)}
    n_teams = len(sorted_tids)

    z_mat = np.zeros((n_teams, N_INGREDIENTS), dtype=np.float64)
    for idx, tid in enumerate(sorted_tids):
        z_vals = teams_map[str(tid)]["z"]
        z_mat[idx, : len(z_vals)] = np.asarray(z_vals, dtype=np.float64)

    # Precompute pairwise clipped diffs: pairwise_d[i, j] = clip(z_i - z_j, -6, 6)
    pairwise_d = np.clip(z_mat[:, None, :] - z_mat[None, :, :], -6.0, 6.0)

    nodes = tree_dict["nodes"]
    n_nodes = len(nodes)
    left_child = np.full(n_nodes, -1, dtype=np.int64)
    right_child = np.full(n_nodes, -1, dtype=np.int64)
    left_team_idx = np.full(n_nodes, -1, dtype=np.int64)
    right_team_idx = np.full(n_nodes, -1, dtype=np.int64)
    points = np.zeros(n_nodes, dtype=np.float64)
    actual_winner_idx = np.full(n_nodes, -1, dtype=np.int64)
    round_labels: list[str] = []

    for m, node in enumerate(nodes):
        lc = node["left_child"]
        rc = node["right_child"]
        left_child[m] = -1 if lc is None else int(lc)
        right_child[m] = -1 if rc is None else int(rc)
        left_team_idx[m] = (
            -1 if node["left_team_id"] is None else tid_to_idx[int(node["left_team_id"])]
        )
        right_team_idx[m] = (
            -1 if node["right_team_id"] is None else tid_to_idx[int(node["right_team_id"])]
        )
        points[m] = float(node["points"])
        actual_winner_idx[m] = tid_to_idx[int(node["actual_winner_id"])]
        round_labels.append(str(node["round_label"]))

    root_id = int(tree_dict["root_node_id"]) if tree_dict["root_node_id"] is not None else 0
    champ_tid = tree_dict["champion_team_id"]
    champ_idx = tid_to_idx[int(champ_tid)] if champ_tid is not None else -1

    return CompiledBracketTree(
        season=int(tree_dict["season"]),
        n_teams=n_teams,
        n_nodes=n_nodes,
        root_node_id=root_id,
        champion_idx=champ_idx,
        team_ids=tuple(sorted_tids),
        pairwise_d=pairwise_d,
        left_child=left_child,
        right_child=right_child,
        left_team_idx=left_team_idx,
        right_team_idx=right_team_idx,
        points=points,
        actual_winner_idx=actual_winner_idx,
        round_labels=tuple(round_labels),
    )


def _compute_prob_matrix(
    tree: CompiledBracketTree,
    weights: np.ndarray,
    logit_scale: float = 1.35,
) -> np.ndarray:
    """Compute `(n_teams, n_teams)` neutral-site win probability matrix `P[i, j] = P(i > j)`."""
    logits = np.clip(logit_scale * (tree.pairwise_d @ weights), -20.0, 20.0)
    p_mat = 1.0 / (1.0 + np.exp(-logits))
    np.fill_diagonal(p_mat, 0.5)
    return p_mat


def evaluate_bracket_exact_dp(
    tree: CompiledBracketTree,
    weights: np.ndarray,
    logit_scale: float = 1.35,
) -> dict[str, Any]:
    """Propagate exact reach probabilities bottom-up through a single tournament tree."""
    if tree.n_nodes == 0 or tree.n_teams == 0:
        return {
            "season": tree.season,
            "n_games": 0,
            "exact_expected_espn_score": 0.0,
            "modal_espn_score": 0.0,
            "champion_prob": 0.0,
            "modal_accuracy": 0.0,
            "round_accuracy": {},
        }

    p_mat = _compute_prob_matrix(tree, weights, logit_scale=logit_scale)
    win_dist = np.zeros((tree.n_nodes, tree.n_teams), dtype=np.float64)
    modal_winner = np.zeros(tree.n_nodes, dtype=np.int64)

    for m in range(tree.n_nodes):
        lc = tree.left_child[m]
        rc = tree.right_child[m]
        if lc < 0:
            p_left = np.zeros(tree.n_teams, dtype=np.float64)
            p_left[tree.left_team_idx[m]] = 1.0
            m_left = int(tree.left_team_idx[m])
        else:
            p_left = win_dist[lc]
            m_left = int(modal_winner[lc])

        if rc < 0:
            p_right = np.zeros(tree.n_teams, dtype=np.float64)
            p_right[tree.right_team_idx[m]] = 1.0
            m_right = int(tree.right_team_idx[m])
        else:
            p_right = win_dist[rc]
            m_right = int(modal_winner[rc])

        win_dist[m] = p_left * (p_mat @ p_right) + p_right * (p_mat @ p_left)
        modal_winner[m] = m_left if p_mat[m_left, m_right] >= 0.5 else m_right

    actual_probs = win_dist[np.arange(tree.n_nodes), tree.actual_winner_idx]
    exact_expected_score = float(np.sum(tree.points * actual_probs))

    modal_correct = modal_winner == tree.actual_winner_idx
    modal_score = float(np.sum(tree.points * modal_correct))
    modal_acc = float(np.mean(modal_correct))
    champ_prob = (
        float(win_dist[tree.root_node_id, tree.champion_idx]) if tree.champion_idx >= 0 else 0.0
    )

    round_correct: dict[str, list[int]] = {}
    for m, r_label in enumerate(tree.round_labels):
        bucket = round_correct.setdefault(r_label, [0, 0])
        bucket[0] += int(modal_correct[m])
        bucket[1] += 1

    round_acc = {k: round(v[0] / v[1], 4) if v[1] > 0 else 0.0 for k, v in round_correct.items()}

    return {
        "season": tree.season,
        "n_games": tree.n_nodes,
        "exact_expected_espn_score": round(exact_expected_score, 2),
        "modal_espn_score": round(modal_score, 2),
        "champion_prob": round(champ_prob, 5),
        "modal_accuracy": round(modal_acc, 4),
        "round_accuracy": round_acc,
    }


def evaluate_all_brackets_exact_dp(
    compiled_trees: list[CompiledBracketTree],
    weights: np.ndarray,
    logit_scale: float = 1.35,
) -> dict[str, Any]:
    """Evaluate a weight vector across all compiled tournaments via Exact Tree DP."""
    per_season = [
        evaluate_bracket_exact_dp(t, weights, logit_scale=logit_scale) for t in compiled_trees
    ]
    non_empty = [r for r in per_season if r["n_games"] > 0]
    n_tournaments = len(non_empty)
    if n_tournaments == 0:
        return {
            "n_tournaments": 0,
            "n_champions": 0,
            "mean_expected_espn_score": 0.0,
            "mean_modal_espn_score": 0.0,
            "mean_champion_prob": 0.0,
            "mean_modal_accuracy": 0.0,
            "round_accuracy": {},
            "per_season": [],
        }

    # Aggregate round-by-round accuracy weighted by games per round
    round_agg: dict[str, list[float]] = {}
    for t, _res in zip(compiled_trees, per_season, strict=True):
        if t.n_nodes == 0:
            continue
        p_mat = _compute_prob_matrix(t, weights, logit_scale=logit_scale)
        modal_winner = np.zeros(t.n_nodes, dtype=np.int64)
        for m in range(t.n_nodes):
            m_l = (
                int(t.left_team_idx[m])
                if t.left_child[m] < 0
                else int(modal_winner[t.left_child[m]])
            )
            m_r = (
                int(t.right_team_idx[m])
                if t.right_child[m] < 0
                else int(modal_winner[t.right_child[m]])
            )
            modal_winner[m] = m_l if p_mat[m_l, m_r] >= 0.5 else m_r
        for m, r_label in enumerate(t.round_labels):
            b = round_agg.setdefault(r_label, [0.0, 0.0])
            b[0] += float(modal_winner[m] == t.actual_winner_idx[m])
            b[1] += 1.0

    return {
        "n_tournaments": n_tournaments,
        "n_champions": n_tournaments,
        "mean_expected_espn_score": round(
            float(np.mean([r["exact_expected_espn_score"] for r in non_empty])), 2
        ),
        "mean_modal_espn_score": round(
            float(np.mean([r["modal_espn_score"] for r in non_empty])), 2
        ),
        "mean_champion_prob": round(float(np.mean([r["champion_prob"] for r in non_empty])), 5),
        "mean_modal_accuracy": round(float(np.mean([r["modal_accuracy"] for r in non_empty])), 4),
        "round_accuracy": {
            k: round(v[0] / v[1], 4) if v[1] > 0 else 0.0 for k, v in round_agg.items()
        },
        "per_season": non_empty,
    }


def simulate_bracket_monte_carlo(
    tree: CompiledBracketTree,
    weights: np.ndarray,
    u_matrix: np.ndarray,
    logit_scale: float = 1.35,
) -> dict[str, Any]:
    """Vectorized NumPy Monte Carlo simulation using common random numbers `(n_sims, n_nodes)`."""
    if tree.n_nodes == 0 or tree.n_teams == 0:
        return {
            "season": tree.season,
            "n_sims": int(u_matrix.shape[0]),
            "mean_espn_score": 0.0,
            "p10_espn_score": 0.0,
            "p50_espn_score": 0.0,
            "p90_espn_score": 0.0,
            "champion_prob": 0.0,
        }

    n_sims = int(u_matrix.shape[0])
    p_mat = _compute_prob_matrix(tree, weights, logit_scale=logit_scale)
    winners = np.empty((n_sims, tree.n_nodes), dtype=np.int64)

    for m in range(tree.n_nodes):
        lc = tree.left_child[m]
        rc = tree.right_child[m]
        left_t = (
            np.full(n_sims, tree.left_team_idx[m], dtype=np.int64) if lc < 0 else winners[:, lc]
        )
        right_t = (
            np.full(n_sims, tree.right_team_idx[m], dtype=np.int64) if rc < 0 else winners[:, rc]
        )
        p_left = p_mat[left_t, right_t]
        winners[:, m] = np.where(u_matrix[:, m] < p_left, left_t, right_t)

    correct_mat = (winners == tree.actual_winner_idx[None, :]).astype(np.float64)
    scores = correct_mat @ tree.points
    champ_prob = (
        float(np.mean(winners[:, tree.root_node_id] == tree.champion_idx))
        if tree.champion_idx >= 0
        else 0.0
    )

    return {
        "season": tree.season,
        "n_sims": n_sims,
        "mean_espn_score": round(float(np.mean(scores)), 2),
        "p10_espn_score": round(float(np.percentile(scores, 10)), 2),
        "p50_espn_score": round(float(np.percentile(scores, 50)), 2),
        "p90_espn_score": round(float(np.percentile(scores, 90)), 2),
        "champion_prob": round(champ_prob, 5),
    }


def _round_weights_dict(weights: np.ndarray, decimals: int = 4) -> dict[str, float]:
    scale = 10**decimals
    clipped = np.clip(weights.astype(np.float64), 0.0, 1.0)
    total = float(np.sum(clipped))
    clipped = (
        np.full(len(weights), 1.0 / len(weights), dtype=np.float64)
        if total <= 0.0 or not math.isfinite(total)
        else clipped / total
    )
    scaled = clipped * scale
    floors = np.floor(scaled).astype(np.int64)
    rem = int(scale - int(np.sum(floors)))
    if rem > 0:
        for idx in np.argsort(-(scaled - floors), kind="mergesort")[:rem]:
            floors[idx] += 1
    elif rem < 0:
        for idx in np.argsort(scaled - floors, kind="mergesort")[:(-rem)]:
            if floors[idx] > 0:
                floors[idx] -= 1
    return {
        INGREDIENT_ORDER[i]: round(float(floors[i]) / scale, decimals)
        for i in range(len(INGREDIENT_ORDER))
    }


def _atomic_write_json(payload: dict[str, Any], path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    text = json.dumps(payload, allow_nan=False, indent=2, sort_keys=True) + "\n"
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def optimize_bracket_objectives(
    compiled_trees: list[CompiledBracketTree],
    logit_scale: float = 1.35,
    n_sims: int = 10000,
    n_iterations: int = 5000,
    seed: int = 42,
    checkpoint_path: str | Path | None = None,
) -> dict[str, Any]:
    """Optimize `best_bracket_score` and `champion_predictor` via Dirichlet + annealed search."""
    if not compiled_trees:
        w_eq = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
        empty_eval = evaluate_all_brackets_exact_dp([], w_eq, logit_scale=logit_scale)
        return {
            "best_bracket_score": {
                "label": "Best Bracket Score (ESPN)",
                "description": "Walk-forward Monte Carlo / Exact DP optimizer for ESPN score.",
                "weights": _round_weights_dict(w_eq),
                "metrics": empty_eval,
                "walkforward_metrics": empty_eval,
            },
            "champion_predictor": {
                "label": "Champion Predictor",
                "description": "Walk-forward optimizer for National Champion probability.",
                "weights": _round_weights_dict(w_eq),
                "metrics": empty_eval,
                "walkforward_metrics": empty_eval,
            },
        }

    rng = np.random.default_rng(seed)
    start_iter = 0
    best_b_w = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
    best_b_score = -1.0
    best_c_w = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
    best_c_score = -1e9

    ckpt = Path(checkpoint_path) if checkpoint_path is not None else None
    if ckpt is not None and ckpt.exists():
        try:
            saved = json.loads(ckpt.read_text(encoding="utf-8"))
            if int(saved.get("seed", -1)) == seed and int(saved.get("completed_iterations", 0)) > 0:
                start_iter = min(int(saved["completed_iterations"]), n_iterations)
                best_b_w = np.asarray(saved["best_bracket_weights"], dtype=np.float64)
                best_b_score = float(saved["best_bracket_score"])
                best_c_w = np.asarray(saved["best_champion_weights"], dtype=np.float64)
                best_c_score = float(saved["best_champion_score"])
        except (OSError, KeyError, ValueError, json.JSONDecodeError):
            start_iter = 0

    # Pre-generate common random numbers `(n_sims, 67)` for MC verification at the end
    max_nodes = max(t.n_nodes for t in compiled_trees)
    u_common = rng.random((n_sims, max(67, max_nodes)))

    # Initial uniform evaluation
    init_dp = evaluate_all_brackets_exact_dp(compiled_trees, best_b_w, logit_scale=logit_scale)
    if best_b_score < 0.0:
        best_b_score = float(init_dp["mean_expected_espn_score"])
    if best_c_score < -1e8:
        best_c_score = float(
            np.mean([math.log(max(r["champion_prob"], 1e-6)) for r in init_dp["per_season"]])
        )

    save_every = max(100, n_iterations // 10)
    for it in range(start_iter, n_iterations):
        progress = it / max(1, n_iterations - 1)
        if it % 3 == 0:
            # Global Dirichlet exploration (sparse & dense mixes)
            alpha = 0.35 if (it % 6 == 0) else 1.2
            cand_b = rng.dirichlet(np.full(N_INGREDIENTS, alpha))
            cand_c = cand_b
        else:
            # Annealed local perturbation around current best
            temp = 0.25 * (1.0 - 0.85 * progress)
            noise_b = rng.normal(0.0, temp, size=N_INGREDIENTS)
            cand_b = np.clip(best_b_w + noise_b, 0.0, None)
            s_b = float(np.sum(cand_b))
            cand_b = cand_b / s_b if s_b > 0 else best_b_w

            noise_c = rng.normal(0.0, temp, size=N_INGREDIENTS)
            cand_c = np.clip(best_c_w + noise_c, 0.0, None)
            s_c = float(np.sum(cand_c))
            cand_c = cand_c / s_c if s_c > 0 else best_c_w

        res_b = evaluate_all_brackets_exact_dp(compiled_trees, cand_b, logit_scale=logit_scale)
        score_b = float(res_b["mean_expected_espn_score"])
        if score_b > best_b_score:
            best_b_score = score_b
            best_b_w = cand_b.copy()

        res_c = (
            res_b
            if cand_c is cand_b
            else evaluate_all_brackets_exact_dp(compiled_trees, cand_c, logit_scale=logit_scale)
        )
        score_c = float(
            np.mean([math.log(max(r["champion_prob"], 1e-6)) for r in res_c["per_season"]])
        )
        if score_c > best_c_score:
            best_c_score = score_c
            best_c_w = cand_c.copy()

        if ckpt is not None and ((it + 1) % save_every == 0 or it + 1 == n_iterations):
            _atomic_write_json(
                {
                    "seed": seed,
                    "n_sims": n_sims,
                    "target_iterations": n_iterations,
                    "completed_iterations": it + 1,
                    "best_bracket_score": best_b_score,
                    "best_bracket_weights": best_b_w.tolist(),
                    "best_champion_score": best_c_score,
                    "best_champion_weights": best_c_w.tolist(),
                },
                ckpt,
            )

    # Walk-forward out-of-sample evaluation across the 8 tournaments
    # For each tournament index k >= 1, optimize quickly on trees[:k] and evaluate on trees[k]
    wf_b_seasons: list[dict[str, Any]] = []
    wf_c_seasons: list[dict[str, Any]] = []
    w_eq = np.full(N_INGREDIENTS, 1.0 / N_INGREDIENTS, dtype=np.float64)
    wf_iters = min(300, max(50, n_iterations // 10))

    for k, target_tree in enumerate(compiled_trees):
        if k == 0:
            w_b_k = w_eq
            w_c_k = w_eq
        else:
            train_trees = compiled_trees[:k]
            w_b_k = w_eq.copy()
            b_k_score = -1.0
            w_c_k = w_eq.copy()
            c_k_score = -1e9
            for j in range(wf_iters):
                if j % 2 == 0:
                    cand_b = rng.dirichlet(np.full(N_INGREDIENTS, 0.5))
                    cand_c = cand_b
                else:
                    cand_b = np.clip(w_b_k + rng.normal(0.0, 0.1, size=N_INGREDIENTS), 0.0, None)
                    sb_sum = float(np.sum(cand_b))
                    cand_b = cand_b / sb_sum if sb_sum > 0 else w_eq

                    cand_c = np.clip(w_c_k + rng.normal(0.0, 0.1, size=N_INGREDIENTS), 0.0, None)
                    sc_sum = float(np.sum(cand_c))
                    cand_c = cand_c / sc_sum if sc_sum > 0 else w_eq

                ev_b = evaluate_all_brackets_exact_dp(train_trees, cand_b, logit_scale=logit_scale)
                sb = float(ev_b["mean_expected_espn_score"])
                if sb > b_k_score:
                    b_k_score = sb
                    w_b_k = cand_b.copy()

                ev_c = (
                    ev_b
                    if cand_c is cand_b
                    else evaluate_all_brackets_exact_dp(
                        train_trees, cand_c, logit_scale=logit_scale
                    )
                )
                sc = float(
                    np.mean([math.log(max(r["champion_prob"], 1e-6)) for r in ev_c["per_season"]])
                )
                if sc > c_k_score:
                    c_k_score = sc
                    w_c_k = cand_c.copy()

        wf_b_seasons.append(evaluate_bracket_exact_dp(target_tree, w_b_k, logit_scale=logit_scale))
        wf_c_seasons.append(evaluate_bracket_exact_dp(target_tree, w_c_k, logit_scale=logit_scale))

    rounded_b_dict = _round_weights_dict(best_b_w)
    rounded_c_dict = _round_weights_dict(best_c_w)
    w_b_eval = np.array([rounded_b_dict[k] for k in INGREDIENT_ORDER], dtype=np.float64)
    w_c_eval = np.array([rounded_c_dict[k] for k in INGREDIENT_ORDER], dtype=np.float64)

    dp_b_full = evaluate_all_brackets_exact_dp(compiled_trees, w_b_eval, logit_scale=logit_scale)
    dp_c_full = evaluate_all_brackets_exact_dp(compiled_trees, w_c_eval, logit_scale=logit_scale)

    # Monte Carlo common-random-numbers summary for best_bracket_score
    mc_b_per_season = [
        simulate_bracket_monte_carlo(t, w_b_eval, u_common[:, : t.n_nodes], logit_scale=logit_scale)
        for t in compiled_trees
    ]
    mc_mean = round(float(np.mean([r["mean_espn_score"] for r in mc_b_per_season])), 2)

    return {
        "best_bracket_score": {
            "label": "Best Bracket Score (ESPN)",
            "description": (
                "Simplex weights optimized via Exact Tree DP & Monte Carlo CRN "
                "to maximize expected ESPN bracket score (out of 1,920)."
            ),
            "weights": rounded_b_dict,
            "metrics": {
                **dp_b_full,
                "mc_mean_espn_score": mc_mean,
                "n_sims": n_sims,
            },
            "walkforward_metrics": {
                "n_tournaments": len(wf_b_seasons),
                "n_champions": len(wf_b_seasons),
                "mean_expected_espn_score": round(
                    float(np.mean([r["exact_expected_espn_score"] for r in wf_b_seasons])), 2
                ),
                "mean_modal_espn_score": round(
                    float(np.mean([r["modal_espn_score"] for r in wf_b_seasons])), 2
                ),
                "mean_champion_prob": round(
                    float(np.mean([r["champion_prob"] for r in wf_b_seasons])), 5
                ),
                "mean_modal_accuracy": round(
                    float(np.mean([r["modal_accuracy"] for r in wf_b_seasons])), 4
                ),
            },
        },
        "champion_predictor": {
            "label": "Champion Predictor",
            "description": (
                "Simplex weights optimized to maximize reach probability assigned "
                "to the actual National Champion across all 8 NCAA Tournaments."
            ),
            "weights": rounded_c_dict,
            "metrics": dp_c_full,
            "walkforward_metrics": {
                "n_tournaments": len(wf_c_seasons),
                "n_champions": len(wf_c_seasons),
                "mean_expected_espn_score": round(
                    float(np.mean([r["exact_expected_espn_score"] for r in wf_c_seasons])), 2
                ),
                "mean_modal_espn_score": round(
                    float(np.mean([r["modal_espn_score"] for r in wf_c_seasons])), 2
                ),
                "mean_champion_prob": round(
                    float(np.mean([r["champion_prob"] for r in wf_c_seasons])), 5
                ),
                "mean_modal_accuracy": round(
                    float(np.mean([r["modal_accuracy"] for r in wf_c_seasons])), 4
                ),
            },
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Run vectorized Monte Carlo bracket optimization & optionally patch ranking_lab.json."
        )
    )
    parser.add_argument("--sims", type=int, default=10000, help="Number of Monte Carlo sims.")
    parser.add_argument("--iterations", type=int, default=5000, help="Optimizer iterations.")
    parser.add_argument(
        "--checkpoint",
        type=str,
        default="data/raw/external/mc_checkpoint.json",
        help="Atomic checkpoint path.",
    )
    parser.add_argument(
        "--ranking-lab",
        type=str,
        default="data/processed/ranking_lab.json",
        help="Path to ranking_lab.json.",
    )
    parser.add_argument(
        "--export",
        action="store_true",
        help="Patch march_madness best_bracket_score & champion_predictor in ranking_lab.json.",
    )
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed.")
    args = parser.parse_args(argv)

    lab_path = Path(args.ranking_lab)
    if not lab_path.exists():
        print(
            f"Missing ranking_lab.json at {lab_path}. Run `python -m src.export` first.",
            file=sys.stderr,
        )
        return 1

    lab_data = json.loads(lab_path.read_text(encoding="utf-8"))
    bracket_trees = lab_data.get("bracket_trees", {}).get("trees", {})
    if not bracket_trees:
        print("No bracket_trees found in ranking_lab.json.", file=sys.stderr)
        return 1

    compiled = [compile_bracket_tree(bracket_trees[s]) for s in sorted(bracket_trees.keys())]
    logit_scale = float(lab_data.get("calibration", {}).get("logit_scale", 1.35))

    result = optimize_bracket_objectives(
        compiled_trees=compiled,
        logit_scale=logit_scale,
        n_sims=args.sims,
        n_iterations=args.iterations,
        seed=args.seed,
        checkpoint_path=args.checkpoint,
    )

    mean_espn = result["best_bracket_score"]["metrics"]["mean_expected_espn_score"]
    mean_champ = result["champion_predictor"]["metrics"]["mean_champion_prob"]
    print(
        f"Optimized across {len(compiled)} tournaments "
        f"(best_bracket_score={mean_espn}, champion_prob={mean_champ})"
    )

    if args.export:
        mm_presets = lab_data.setdefault("presets", {}).setdefault("march_madness", {})
        mm_presets["best_bracket_score"] = result["best_bracket_score"]
        mm_presets["champion_predictor"] = result["champion_predictor"]
        tmp = lab_path.with_name(f"{lab_path.name}.{os.getpid()}.tmp")
        text = json.dumps(lab_data, allow_nan=False, separators=(",", ":"), sort_keys=True) + "\n"
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, lab_path)
        print(f"Patched {lab_path} ({lab_path.stat().st_size:,} bytes)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
