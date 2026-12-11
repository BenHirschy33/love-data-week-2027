"""Strictly walk-forward (pre-game only) Group A Official & Classic Rankings."""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from datetime import date

import polars as pl

from src.config import DEFAULT_CONFIG, LeagueConfig
from src.efficiency import compute_walkforward_efficiency
from src.loader import apply_supplemental_seeds


@dataclass(frozen=True)
class OfficialRankingsConfig:
    """Hyperparameters for Group A Official & Classic Rankings."""

    elo_init: float = 1500.0
    elo_offseason_retention: float = 0.75
    elo_hca: float = 65.0
    elo_k: float = 20.0
    bubble_rank: int = 45
    wab_win_scale: float = 6.5


def _empty_official_rankings_df() -> pl.DataFrame:
    return pl.DataFrame(
        schema={
            "season": pl.Int64,
            "team_id": pl.Int64,
            "game_date": pl.Date,
            "ap_seed_prior": pl.Float64,
            "net_wab": pl.Float64,
            "ncaa_rpi": pl.Float64,
            "elo_rating": pl.Float64,
        }
    )


def _sigmoid(x: float) -> float:
    if x >= 35.0:
        return 1.0
    if x <= -35.0:
        return 0.0
    return 1.0 / (1.0 + math.exp(-x))


def compute_ap_seed_prior(
    games_df: pl.DataFrame,
    seeds_df: pl.DataFrame | None = None,
    config: LeagueConfig = DEFAULT_CONFIG,
) -> pl.DataFrame:
    """Compute pre-game AP rank prior (`26 - rank`) or March Madness seed prior (`17 - seed`)."""
    if games_df.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "ap_seed_prior": pl.Float64,
            }
        )

    enriched = (
        apply_supplemental_seeds(games_df, seeds_df, config=config)
        if seeds_df is not None and not seeds_df.is_empty()
        else games_df
    )

    is_mm = (pl.col("season_type") == config.postseason_type) & (
        pl.col("tournament_id") == config.ncaa_tournament_id
    )

    def _prior_expr(rank_col: str) -> pl.Expr:
        r = pl.col(rank_col).cast(pl.Float64)
        return (
            pl.when(is_mm)
            .then(pl.when(r.is_not_null() & (r >= 1.0) & (r <= 16.0)).then(17.0 - r).otherwise(0.0))
            .otherwise(
                pl.when(r.is_not_null() & (r >= 1.0) & (r <= 25.0)).then(26.0 - r).otherwise(0.0)
            )
            .cast(pl.Float64)
            .alias("ap_seed_prior")
        )

    home_rows = enriched.select(
        pl.col("season").cast(pl.Int64),
        pl.col("home_id").cast(pl.Int64).alias("team_id"),
        pl.col("game_date").cast(pl.Date),
        _prior_expr("home_current_rank"),
    )
    away_rows = enriched.select(
        pl.col("season").cast(pl.Int64),
        pl.col("away_id").cast(pl.Int64).alias("team_id"),
        pl.col("game_date").cast(pl.Date),
        _prior_expr("away_current_rank"),
    )

    return (
        pl.concat([home_rows, away_rows], how="vertical")
        .group_by(["season", "team_id", "game_date"])
        .agg(pl.col("ap_seed_prior").max().alias("ap_seed_prior"))
        .sort(["season", "team_id", "game_date"])
    )


def compute_walkforward_elo(
    games_df: pl.DataFrame,
    rankings_config: OfficialRankingsConfig = OfficialRankingsConfig(),
) -> pl.DataFrame:
    """Compute strictly pre-game margin-adjusted Elo (`1500` init, `0.75` retention, `+65` HCA)."""
    if games_df.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "elo_rating": pl.Float64,
            }
        )

    ordered = games_df.sort(["season", "game_date", "game_id"])
    seasons = sorted(ordered["season"].unique().to_list())

    elo: dict[int, float] = {}
    records: list[dict[str, object]] = []
    init = rankings_config.elo_init
    keep = rankings_config.elo_offseason_retention
    hca_val = rankings_config.elo_hca
    k_val = rankings_config.elo_k

    for s_idx, season in enumerate(seasons):
        if s_idx > 0:
            for tid in list(elo.keys()):
                elo[tid] = keep * elo[tid] + (1.0 - keep) * init

        sdf = ordered.filter(pl.col("season") == season)
        rows_by_date: dict[date, list[dict[str, object]]] = defaultdict(list)
        for row in sdf.iter_rows(named=True):
            rows_by_date[row["game_date"]].append(row)

        for cur_date in sorted(rows_by_date.keys()):
            day_games = rows_by_date[cur_date]
            # 1. Record strictly pre-game Elo for all teams playing on cur_date.
            teams_today: set[int] = set()
            for g in day_games:
                teams_today.add(int(g["home_id"]))
                teams_today.add(int(g["away_id"]))

            for tid in sorted(teams_today):
                records.append(
                    {
                        "season": int(season),
                        "team_id": tid,
                        "game_date": cur_date,
                        "elo_rating": float(elo.get(tid, init)),
                    }
                )

            # 2. Compute updates from pre-date-t Elo and apply AFTER recording.
            deltas: dict[int, float] = defaultdict(float)
            for g in day_games:
                h_id = int(g["home_id"])
                a_id = int(g["away_id"])
                h_score = g.get("home_score")
                a_score = g.get("away_score")
                if h_score is None or a_score is None:
                    continue

                h_elo = elo.get(h_id, init)
                a_elo = elo.get(a_id, init)
                neutral = bool(g.get("neutral_site") or False)
                elo_diff_home = h_elo + (0.0 if neutral else hca_val) - a_elo
                exp_home = 1.0 / (1.0 + 10.0 ** (-elo_diff_home / 400.0))

                h_pts = float(h_score)
                a_pts = float(a_score)
                if h_pts > a_pts:
                    actual_home = 1.0
                elif a_pts > h_pts:
                    actual_home = 0.0
                else:
                    actual_home = 0.5

                mov = abs(h_pts - a_pts)
                elo_diff_winner = elo_diff_home if actual_home >= 0.5 else -elo_diff_home
                denom = max(7.5 + 0.006 * elo_diff_winner, 1.0)
                mov_mult = ((mov + 3.0) ** 0.8) / denom
                delta = k_val * mov_mult * (actual_home - exp_home)
                deltas[h_id] += delta
                deltas[a_id] -= delta

            for tid, d in deltas.items():
                elo[tid] = elo.get(tid, init) + d

    return pl.DataFrame(records).sort(["season", "team_id", "game_date"])


def compute_walkforward_rpi(
    games_df: pl.DataFrame,
    d1_team_ids: set[int] | None = None,
) -> pl.DataFrame:
    """Compute strictly pre-game NCAA RPI (`0.25*WP + 0.50*OWP + 0.25*OOWP`) on D1 graph."""
    if games_df.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "ncaa_rpi": pl.Float64,
            }
        )

    ordered = games_df.sort(["season", "game_date", "game_id"])
    seasons = sorted(ordered["season"].unique().to_list())
    records: list[dict[str, object]] = []

    for season in seasons:
        sdf = ordered.filter(pl.col("season") == season)
        rows_by_date: dict[date, list[dict[str, object]]] = defaultdict(list)
        for row in sdf.iter_rows(named=True):
            rows_by_date[row["game_date"]].append(row)

        # Strictly pre-date-t D1 graph accumulators within the season.
        adj_wins: dict[int, float] = defaultdict(float)
        adj_losses: dict[int, float] = defaultdict(float)
        raw_wins: dict[int, int] = defaultdict(int)
        raw_games: dict[int, int] = defaultdict(int)
        # pair_wins[u][v] = wins by u against v; pair_games[u][v] = games played between u and v
        pair_wins: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
        pair_games: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))
        opponents: dict[int, list[int]] = defaultdict(list)

        def _wp(
            tid: int,
            aw: dict[int, float] = adj_wins,
            al: dict[int, float] = adj_losses,
        ) -> float:
            denom = aw[tid] + al[tid]
            return (aw[tid] / denom) if denom > 0 else 0.5

        def _owp(
            tid: int,
            cache: dict[int, float],
            opps: dict[int, list[int]] = opponents,
            rg: dict[int, int] = raw_games,
            rw: dict[int, int] = raw_wins,
            pg: dict[int, dict[int, int]] = pair_games,
            pw: dict[int, dict[int, int]] = pair_wins,
        ) -> float:
            if tid in cache:
                return cache[tid]
            opp_list = opps.get(tid)
            if not opp_list:
                cache[tid] = 0.5
                return 0.5
            total = 0.0
            for opp in opp_list:
                g_excl = rg[opp] - pg[opp][tid]
                if g_excl > 0:
                    w_excl = rw[opp] - pw[opp][tid]
                    total += w_excl / g_excl
                else:
                    total += 0.5
            val = total / len(opp_list)
            cache[tid] = val
            return val

        for cur_date in sorted(rows_by_date.keys()):
            day_games = rows_by_date[cur_date]
            teams_today: set[int] = set()
            for g in day_games:
                teams_today.add(int(g["home_id"]))
                teams_today.add(int(g["away_id"]))

            owp_cache: dict[int, float] = {}
            for tid in sorted(teams_today):
                wp_val = _wp(tid)
                owp_val = _owp(tid, owp_cache)
                opp_list = opponents.get(tid)
                if opp_list:
                    oowp_val = sum(_owp(opp, owp_cache) for opp in opp_list) / len(opp_list)
                else:
                    oowp_val = 0.5
                rpi_val = 0.25 * wp_val + 0.50 * owp_val + 0.25 * oowp_val
                records.append(
                    {
                        "season": int(season),
                        "team_id": tid,
                        "game_date": cur_date,
                        "ncaa_rpi": float(rpi_val),
                    }
                )

            # Update D1 graph accumulators AFTER recording cur_date.
            for g in day_games:
                h_id = int(g["home_id"])
                a_id = int(g["away_id"])
                if d1_team_ids is not None and (h_id not in d1_team_ids or a_id not in d1_team_ids):
                    continue
                h_score = g.get("home_score")
                a_score = g.get("away_score")
                if h_score is None or a_score is None or h_score == a_score:
                    continue

                neutral = bool(g.get("neutral_site") or False)
                h_won = float(h_score) > float(a_score)
                if neutral:
                    h_w_wt, a_w_wt = 1.0, 1.0
                    h_l_wt, a_l_wt = 1.0, 1.0
                else:
                    h_w_wt, a_w_wt = 0.6, 1.4
                    h_l_wt, a_l_wt = 1.4, 0.6

                raw_games[h_id] += 1
                raw_games[a_id] += 1
                pair_games[h_id][a_id] += 1
                pair_games[a_id][h_id] += 1
                opponents[h_id].append(a_id)
                opponents[a_id].append(h_id)

                if h_won:
                    adj_wins[h_id] += h_w_wt
                    adj_losses[a_id] += a_l_wt
                    raw_wins[h_id] += 1
                    pair_wins[h_id][a_id] += 1
                else:
                    adj_wins[a_id] += a_w_wt
                    adj_losses[h_id] += h_l_wt
                    raw_wins[a_id] += 1
                    pair_wins[a_id][h_id] += 1

    return pl.DataFrame(records).sort(["season", "team_id", "game_date"])


def compute_walkforward_wab(
    games_df: pl.DataFrame,
    eff_df: pl.DataFrame | None = None,
    d1_team_ids: set[int] | None = None,
    rankings_config: OfficialRankingsConfig = OfficialRankingsConfig(),
) -> pl.DataFrame:
    """Compute strictly pre-game Wins Above Bubble vs pre-game #45 D1 AdjEM + HCA."""
    if games_df.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "net_wab": pl.Float64,
            }
        )

    ordered = games_df.sort(["season", "game_date", "game_id"])
    seasons = sorted(ordered["season"].unique().to_list())
    eff_by_season_date: dict[tuple[int, date], list[tuple[int, float, float]]] = defaultdict(list)
    if eff_df is not None and not eff_df.is_empty():
        for row in eff_df.select(["season", "game_date", "team_id", "adj_em", "hca"]).iter_rows(
            named=True
        ):
            eff_by_season_date[(int(row["season"]), row["game_date"])].append(
                (int(row["team_id"]), float(row["adj_em"]), float(row["hca"]))
            )

    records: list[dict[str, object]] = []
    scale = rankings_config.wab_win_scale
    b_rank = rankings_config.bubble_rank

    for season in seasons:
        sdf = ordered.filter(pl.col("season") == season)
        rows_by_date: dict[date, list[dict[str, object]]] = defaultdict(list)
        for row in sdf.iter_rows(named=True):
            rows_by_date[row["game_date"]].append(row)

        latest_em: dict[int, float] = {}
        latest_hca = 0.0
        # history[tid] = list of (opp_id, loc_sign, actual_win) for games < cur_date
        history: dict[int, list[tuple[int, float, float]]] = defaultdict(list)

        for cur_date in sorted(rows_by_date.keys()):
            # Refresh pre-game AdjEM & HCA for cur_date (eff_df at cur_date is strictly < cur_date).
            for tid, adj_em_val, hca_val in eff_by_season_date.get((int(season), cur_date), ()):
                latest_em[tid] = adj_em_val
                latest_hca = hca_val

            d1_ems = [
                em for tid, em in latest_em.items() if d1_team_ids is None or tid in d1_team_ids
            ]
            if d1_ems:
                d1_ems.sort(reverse=True)
                bubble_em = d1_ems[min(b_rank - 1, len(d1_ems) - 1)]
            else:
                bubble_em = 0.0

            day_games = rows_by_date[cur_date]
            teams_today: set[int] = set()
            for g in day_games:
                teams_today.add(int(g["home_id"]))
                teams_today.add(int(g["away_id"]))

            for tid in sorted(teams_today):
                wab_val = 0.0
                for opp_id, loc_sign, actual_win in history.get(tid, ()):
                    opp_em = latest_em.get(opp_id, 0.0)
                    diff = bubble_em - opp_em + loc_sign * latest_hca
                    p_bubble = _sigmoid(diff / scale)
                    wab_val += actual_win - p_bubble

                records.append(
                    {
                        "season": int(season),
                        "team_id": tid,
                        "game_date": cur_date,
                        "net_wab": float(wab_val),
                    }
                )

            # Append cur_date D1 games AFTER recording.
            for g in day_games:
                h_id = int(g["home_id"])
                a_id = int(g["away_id"])
                if d1_team_ids is not None and (h_id not in d1_team_ids or a_id not in d1_team_ids):
                    continue
                h_score = g.get("home_score")
                a_score = g.get("away_score")
                if h_score is None or a_score is None or h_score == a_score:
                    continue
                neutral = bool(g.get("neutral_site") or False)
                h_loc = 0.0 if neutral else 1.0
                a_loc = 0.0 if neutral else -1.0
                h_win = 1.0 if float(h_score) > float(a_score) else 0.0
                history[h_id].append((a_id, h_loc, h_win))
                history[a_id].append((h_id, a_loc, 1.0 - h_win))

    return pl.DataFrame(records).sort(["season", "team_id", "game_date"])


def compute_official_rankings(
    games_df: pl.DataFrame,
    team_box_df: pl.DataFrame | None = None,
    eff_df: pl.DataFrame | None = None,
    seeds_df: pl.DataFrame | None = None,
    teams_df: pl.DataFrame | None = None,
    league_config: LeagueConfig = DEFAULT_CONFIG,
    rankings_config: OfficialRankingsConfig = OfficialRankingsConfig(),
) -> pl.DataFrame:
    """Compute strictly pre-game Group A Official & Classic Rankings for every team-date."""
    if games_df.is_empty():
        return _empty_official_rankings_df()

    if eff_df is None and team_box_df is not None and not team_box_df.is_empty():
        eff_df = compute_walkforward_efficiency(team_box_df, league_config=league_config)

    d1_team_ids: set[int] | None = None
    if teams_df is not None and not teams_df.is_empty() and "team_id" in teams_df.columns:
        d1_team_ids = {int(t) for t in teams_df["team_id"].to_list() if t is not None}

    ap_df = compute_ap_seed_prior(games_df, seeds_df=seeds_df, config=league_config)
    wab_df = compute_walkforward_wab(
        games_df, eff_df=eff_df, d1_team_ids=d1_team_ids, rankings_config=rankings_config
    )
    rpi_df = compute_walkforward_rpi(games_df, d1_team_ids=d1_team_ids)
    elo_df = compute_walkforward_elo(games_df, rankings_config=rankings_config)

    keys = ["season", "team_id", "game_date"]
    return (
        ap_df.join(wab_df, on=keys, how="left")
        .join(rpi_df, on=keys, how="left")
        .join(elo_df, on=keys, how="left")
        .with_columns(
            pl.col("ap_seed_prior").fill_null(0.0),
            pl.col("net_wab").fill_null(0.0),
            pl.col("ncaa_rpi").fill_null(0.5),
            pl.col("elo_rating").fill_null(rankings_config.elo_init),
        )
        .select(
            [
                "season",
                "team_id",
                "game_date",
                "ap_seed_prior",
                "net_wab",
                "ncaa_rpi",
                "elo_rating",
            ]
        )
        .sort(keys)
    )
