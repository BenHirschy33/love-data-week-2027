"""Strictly walk-forward (pre-game only) Ridge SOS efficiency engine & Four Factors."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date

import numpy as np
import polars as pl
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from src.config import DEFAULT_CONFIG, LeagueConfig

FOUR_FACTOR_COLS: tuple[str, ...] = (
    "efg_off",
    "tov_off",
    "orb_off",
    "ftr_off",
    "efg_def",
    "tov_def",
)


@dataclass(frozen=True)
class EfficiencyConfig:
    """Hyperparameters for walk-forward Ridge SOS efficiency estimation."""

    ridge_alpha: float = 25.0
    hca_alpha: float = 10.0
    prior_shrink: float = 0.5
    default_league_mean: float = 95.0
    checkpoint_days: int = 1


def compute_rolling_four_factors(team_box: pl.DataFrame) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) season-to-date Four Factors.

    Returns one row per `(season, team_id, game_date)` with columns:
    `season`, `team_id`, `game_date`, `games_played_prior`, and the six
    Four Factors (`efg_off`, `tov_off`, `orb_off`, `ftr_off`, `efg_def`, `tov_def`).
    """
    if team_box.is_empty():
        schema: dict[str, pl.DataType] = {
            "season": pl.Int64,
            "team_id": pl.Int64,
            "game_date": pl.Date,
            "games_played_prior": pl.Int64,
        }
        for col in FOUR_FACTOR_COLS:
            schema[col] = pl.Float64
        return pl.DataFrame(schema=schema)

    # Aggregate to unique (season, team_id, game_date) first so same-day games
    # cannot leak into one another.
    daily = (
        team_box.group_by(["season", "team_id", "game_date"])
        .agg(
            [pl.len().alias("_n_games")]
            + [pl.col(c).sum().alias(f"_sum_{c}") for c in FOUR_FACTOR_COLS]
            + [pl.col(c).is_not_null().sum().alias(f"_cnt_{c}") for c in FOUR_FACTOR_COLS]
        )
        .sort(["season", "team_id", "game_date"])
    )

    cum_exprs: list[pl.Expr] = [
        (pl.col("_n_games").cum_sum().over(["season", "team_id"]) - pl.col("_n_games"))
        .cast(pl.Int64)
        .alias("games_played_prior")
    ]
    for c in FOUR_FACTOR_COLS:
        prior_sum = pl.col(f"_sum_{c}").cum_sum().over(["season", "team_id"]) - pl.col(f"_sum_{c}")
        prior_cnt = pl.col(f"_cnt_{c}").cum_sum().over(["season", "team_id"]) - pl.col(f"_cnt_{c}")
        cum_exprs.append(
            pl.when(prior_cnt > 0).then(prior_sum / prior_cnt).otherwise(None).alias(c)
        )

    return daily.with_columns(cum_exprs).select(
        ["season", "team_id", "game_date", "games_played_prior", *FOUR_FACTOR_COLS]
    )


def _solve_ridge_checkpoint(
    xtx: sp.csc_matrix,
    xty: np.ndarray,
    prior_vec: np.ndarray,
    n_teams: int,
    ridge_alpha: float,
    hca_alpha: float,
) -> tuple[np.ndarray, np.ndarray, float]:
    """Solve `(X^T X + Lambda) delta = X^T y_resid` for team O/D & HCA."""
    p = 2 * n_teams + 1
    if xtx.nnz == 0:
        o_prior = prior_vec[:n_teams].copy()
        d_prior = prior_vec[n_teams : 2 * n_teams].copy()
        return o_prior, d_prior, 0.0

    diag_reg = np.empty(p, dtype=np.float64)
    diag_reg[: 2 * n_teams] = ridge_alpha
    diag_reg[2 * n_teams] = hca_alpha
    reg_mat = sp.diags(diag_reg, format="csc")

    # y_resid = y_centered - X[:, :2*n_teams] @ prior_vec
    # => X^T y_resid = xty - (X^T X)[:, :2*n_teams] @ prior_vec
    rhs = xty - xtx[:, : 2 * n_teams].dot(prior_vec)
    sol = spla.spsolve(xtx + reg_mat, rhs)
    o = prior_vec[:n_teams] + sol[:n_teams]
    d = prior_vec[n_teams : 2 * n_teams] + sol[n_teams : 2 * n_teams]
    hca = float(sol[2 * n_teams])
    return o, d, hca


def compute_walkforward_efficiency(
    team_box: pl.DataFrame,
    league_config: LeagueConfig = DEFAULT_CONFIG,
    eff_config: EfficiencyConfig = EfficiencyConfig(),
) -> pl.DataFrame:
    """Compute strictly pre-game (`game_date < t`) Ridge SOS efficiency ratings.

    For every `(season, team_id, game_date)` in `team_box`, returns ratings
    computed using ONLY games strictly prior to `game_date` in that season,
    anchored to a shrunk prior-season rating (or league mean in the first season).

    Columns returned:
        `season`, `team_id`, `game_date`, `adj_o`, `adj_d`, `adj_em`,
        `sos`, `hca`, `league_mean_eff`, `games_played_prior`,
        `efg_off`, `tov_off`, `orb_off`, `ftr_off`, `efg_def`, `tov_def`.
    """
    if team_box.is_empty():
        return pl.DataFrame(
            schema={
                "season": pl.Int64,
                "team_id": pl.Int64,
                "game_date": pl.Date,
                "adj_o": pl.Float64,
                "adj_d": pl.Float64,
                "adj_em": pl.Float64,
                "sos": pl.Float64,
                "hca": pl.Float64,
                "league_mean_eff": pl.Float64,
                "games_played_prior": pl.Int64,
                **{c: pl.Float64 for c in FOUR_FACTOR_COLS},
            }
        )

    valid = team_box.filter(
        pl.col("off_eff").is_not_null()
        & pl.col("off_eff").is_finite()
        & pl.col("opponent_team_id").is_not_null()
    ).sort(["season", "game_date", "game_id", "team_id"])

    four_factors = compute_rolling_four_factors(valid)

    seasons = sorted(valid["season"].unique().to_list())
    prior_o_map: dict[int, float] = {}
    prior_d_map: dict[int, float] = {}
    prev_league_mean = eff_config.default_league_mean

    records: list[dict[str, object]] = []

    for season in seasons:
        sdf = valid.filter(pl.col("season") == season)
        team_ids = sorted(set(sdf["team_id"].to_list()) | set(sdf["opponent_team_id"].to_list()))
        team_to_idx = {tid: idx for idx, tid in enumerate(team_ids)}
        n_teams = len(team_ids)
        p = 2 * n_teams + 1

        prior_vec = np.zeros(2 * n_teams, dtype=np.float64)
        for tid, idx in team_to_idx.items():
            prior_vec[idx] = eff_config.prior_shrink * prior_o_map.get(tid, 0.0)
            prior_vec[n_teams + idx] = eff_config.prior_shrink * prior_d_map.get(tid, 0.0)

        # Extract numpy arrays for fast incremental accumulation by date.
        dates_arr = sdf["game_date"].to_list()
        t_idx_arr = np.array([team_to_idx[t] for t in sdf["team_id"].to_list()], dtype=np.int64)
        o_idx_arr = np.array(
            [team_to_idx[t] for t in sdf["opponent_team_id"].to_list()], dtype=np.int64
        )
        y_arr = sdf["off_eff"].to_numpy().astype(np.float64)
        home_away_arr = sdf["team_home_away"].fill_null("").to_list()
        neutral_arr = sdf["neutral_site"].fill_null(False).to_numpy()
        home_sign_arr = np.array(
            [
                0.0 if neut else (1.0 if ha == "home" else (-1.0 if ha == "away" else 0.0))
                for ha, neut in zip(home_away_arr, neutral_arr, strict=True)
            ],
            dtype=np.float64,
        )

        # Group row indices by unique game_date in chronological order.
        unique_dates: list[date] = []
        date_slices: list[tuple[int, int]] = []
        n_rows = len(dates_arr)
        start = 0
        while start < n_rows:
            cur_date = dates_arr[start]
            end = start + 1
            while end < n_rows and dates_arr[end] == cur_date:
                end += 1
            unique_dates.append(cur_date)
            date_slices.append((start, end))
            start = end

        # Incremental sufficient statistics: X^T X, X^T y, and sum(y), count(y).
        xtx = sp.csc_matrix((p, p), dtype=np.float64)
        xty_raw = np.zeros(p, dtype=np.float64)
        xt1 = np.zeros(p, dtype=np.float64)
        sum_y = 0.0
        cnt_y = 0

        # Track opponents faced strictly prior to current date for SOS.
        opponents_faced: list[list[int]] = [[] for _ in range(n_teams)]

        last_solve_date: date | None = None
        cur_o = prior_vec[:n_teams].copy()
        cur_d = prior_vec[n_teams : 2 * n_teams].copy()
        cur_hca = 0.0
        cur_mu = prev_league_mean

        for cur_date, (s_idx, e_idx) in zip(unique_dates, date_slices, strict=True):
            # 1. Solve using ONLY games strictly before cur_date.
            should_solve = (
                last_solve_date is None
                or (cur_date - last_solve_date).days >= eff_config.checkpoint_days
            )
            if should_solve:
                cur_mu = (sum_y / cnt_y) if cnt_y > 0 else prev_league_mean
                # X^T (y - mu) = xty_raw - mu * xt1
                xty_centered = xty_raw - cur_mu * xt1
                cur_o, cur_d, cur_hca = _solve_ridge_checkpoint(
                    xtx=xtx,
                    xty=xty_centered,
                    prior_vec=prior_vec,
                    n_teams=n_teams,
                    ridge_alpha=eff_config.ridge_alpha,
                    hca_alpha=eff_config.hca_alpha,
                )
                last_solve_date = cur_date

            cur_em = cur_o + cur_d
            # Record pre-game ratings for every unique team playing on cur_date.
            teams_today = np.unique(t_idx_arr[s_idx:e_idx])
            for tidx in teams_today:
                opp_list = opponents_faced[tidx]
                sos_val = float(np.mean(cur_em[opp_list])) if opp_list else 0.0
                adj_o_val = float(cur_mu + cur_o[tidx])
                adj_d_val = float(cur_mu - cur_d[tidx])
                records.append(
                    {
                        "season": int(season),
                        "team_id": int(team_ids[tidx]),
                        "game_date": cur_date,
                        "adj_o": adj_o_val,
                        "adj_d": adj_d_val,
                        "adj_em": adj_o_val - adj_d_val,
                        "sos": sos_val,
                        "hca": cur_hca,
                        "league_mean_eff": float(cur_mu),
                    }
                )

            # 2. Update sufficient statistics with games from cur_date AFTER recording.
            m = e_idx - s_idx
            rows = np.repeat(np.arange(m, dtype=np.int64), 3)
            cols = np.empty(3 * m, dtype=np.int64)
            vals = np.empty(3 * m, dtype=np.float64)
            cols[0::3] = t_idx_arr[s_idx:e_idx]
            cols[1::3] = n_teams + o_idx_arr[s_idx:e_idx]
            cols[2::3] = 2 * n_teams
            vals[0::3] = 1.0
            vals[1::3] = -1.0
            vals[2::3] = home_sign_arr[s_idx:e_idx]

            x_batch = sp.csc_matrix((vals, (rows, cols)), shape=(m, p))
            y_batch = y_arr[s_idx:e_idx]

            xtx = xtx + (x_batch.T @ x_batch).tocsc()
            xty_raw += x_batch.T.dot(y_batch)
            xt1 += np.asarray(x_batch.sum(axis=0)).ravel()
            sum_y += float(np.sum(y_batch))
            cnt_y += m

            for ti, oi in zip(t_idx_arr[s_idx:e_idx], o_idx_arr[s_idx:e_idx], strict=True):
                opponents_faced[int(ti)].append(int(oi))

        # End-of-season full solve becomes prior for next season.
        end_mu = (sum_y / cnt_y) if cnt_y > 0 else prev_league_mean
        end_o, end_d, _ = _solve_ridge_checkpoint(
            xtx=xtx,
            xty=xty_raw - end_mu * xt1,
            prior_vec=prior_vec,
            n_teams=n_teams,
            ridge_alpha=eff_config.ridge_alpha,
            hca_alpha=eff_config.hca_alpha,
        )
        prior_o_map = {tid: float(end_o[idx]) for tid, idx in team_to_idx.items()}
        prior_d_map = {tid: float(end_d[idx]) for tid, idx in team_to_idx.items()}
        prev_league_mean = end_mu

    ratings_df = pl.DataFrame(records).sort(["season", "team_id", "game_date"])
    return ratings_df.join(four_factors, on=["season", "team_id", "game_date"], how="left")
