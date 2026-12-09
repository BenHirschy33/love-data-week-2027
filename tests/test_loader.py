"""Unit tests for src/loader.py and src/barttorvik.py."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import polars as pl
import pytest

from src.barttorvik import (
    SNAPSHOT_TYPE,
    build_barttorvik_crosswalk,
    normalize_team_name,
    parse_barttorvik_csv,
)
from src.config import LeagueConfig
from src.loader import compute_box_metrics, load_game_box, load_games, load_team_box


def test_compute_box_metrics_averages_possessions_and_falls_back() -> None:
    df = pl.DataFrame(
        {
            "game_id": [1, 1, 2],
            "season": [2024, 2024, 2024],
            "game_date": [date(2024, 1, 10), date(2024, 1, 10), date(2024, 1, 11)],
            "team_id": [10, 20, 10],
            "opponent_team_id": [20, 10, 30],
            "team_score": [80, 70, 75],
            "opponent_team_score": [70, 80, 65],
            "field_goals_made": [30, 25, 28],
            "field_goals_attempted": [60, 58, 60],
            "three_point_field_goals_made": [6, 4, 5],
            "offensive_rebounds": [10, 8, 10],
            "defensive_rebounds": [24, 20, 22],
            "free_throws_attempted": [20, 16, 10],
            "turnovers": [12, 14, 10],
            "total_turnovers": [12, 14, 10],
        }
    )
    out = compute_box_metrics(df, LeagueConfig())
    # Game 1: team 10 poss_raw = 60 - 10 + 12 + 0.475*20 = 71.5
    #         team 20 poss_raw = 58 - 8 + 14 + 0.475*16 = 71.6
    #         avg = 71.55
    g1_poss = out.filter(pl.col("game_id") == 1)["possessions"].to_list()
    assert g1_poss[0] == pytest.approx(71.55, abs=1e-9)
    assert g1_poss[1] == pytest.approx(71.55, abs=1e-9)

    # Game 2: only one team row present -> falls back to own poss_raw = 60 - 10 + 10 + 4.75 = 64.75
    g2 = out.filter(pl.col("game_id") == 2)
    assert g2["possessions"][0] == pytest.approx(64.75, abs=1e-9)
    # eFG% = (28 + 0.5*5) / 60 = 30.5 / 60
    assert g2["efg_off"][0] == pytest.approx(30.5 / 60.0, abs=1e-9)


def test_load_game_box_filters_did_not_play_false(tmp_path: Path) -> None:
    game_box = pl.DataFrame(
        {
            "game_id": [1, 1, 1],
            "season": [2024, 2024, 2024],
            "season_type": [2, 2, 2],
            "game_date": [date(2024, 1, 15), date(2024, 1, 15), date(2024, 1, 15)],
            "athlete_id": [101, 102, 103],
            "athlete_display_name": ["A", "B", "C"],
            "team_id": [1, 1, 1],
            "minutes": [30.0, 0.0, 15.0],
            "points": [18, 0, 6],
            "field_goals_made": [7, 0, 2],
            "field_goals_attempted": [12, 0, 5],
            "three_point_field_goals_made": [2, 0, 0],
            "three_point_field_goals_attempted": [4, 0, 1],
            "free_throws_made": [2, 0, 2],
            "free_throws_attempted": [2, 0, 2],
            "offensive_rebounds": [1, 0, 1],
            "defensive_rebounds": [3, 0, 2],
            "rebounds": [4, 0, 3],
            "assists": [3, 0, 1],
            "steals": [1, 0, 0],
            "blocks": [0, 0, 1],
            "turnovers": [2, 0, 1],
            "fouls": [2, 0, 3],
            "starter": [True, True, False],
            "did_not_play": [False, True, False],
            "home_away": ["home", "home", "home"],
            "team_score": [70, 70, 70],
            "opponent_team_id": [2, 2, 2],
            "opponent_team_score": [60, 60, 60],
        }
    )
    game_box.write_parquet(tmp_path / "game_box.parquet")

    loaded = load_game_box(tmp_path)
    assert loaded.height == 2
    assert set(loaded["athlete_id"].to_list()) == {101, 103}


def test_load_games_and_team_box_chronological_and_neutral_join(tmp_path: Path) -> None:
    games = pl.DataFrame(
        {
            "game_id": [2, 1],
            "season": [2024, 2024],
            "season_type": [2, 2],
            "game_date": ["2024-01-20", "2024-01-10"],
            "neutral_site": [True, False],
            "conference_competition": [False, True],
            "tournament_id": [None, None],
            "status_type_completed": [True, True],
            "home_id": [1, 2],
            "home_location": ["A", "B"],
            "home_display_name": ["A", "B"],
            "home_abbreviation": ["A", "B"],
            "home_conference_id": [1, 1],
            "home_score": [70, 65],
            "home_winner": [True, False],
            "home_current_rank": [None, 5.0],
            "away_id": [2, 1],
            "away_location": ["B", "A"],
            "away_display_name": ["B", "A"],
            "away_abbreviation": ["B", "A"],
            "away_conference_id": [1, 1],
            "away_score": [60, 72],
            "away_winner": [False, True],
            "away_current_rank": [10.0, None],
        }
    )
    games.write_parquet(tmp_path / "games.parquet")

    team_box = pl.DataFrame(
        {
            "game_id": [2, 2, 1, 1],
            "season": [2024, 2024, 2024, 2024],
            "season_type": [2, 2, 2, 2],
            "game_date": [
                date(2024, 1, 20),
                date(2024, 1, 20),
                date(2024, 1, 10),
                date(2024, 1, 10),
            ],
            "team_id": [1, 2, 2, 1],
            "team_display_name": ["A", "B", "B", "A"],
            "team_home_away": ["home", "away", "home", "away"],
            "team_score": [70, 60, 65, 72],
            "team_winner": [True, False, False, True],
            "field_goals_made": [25, 22, 24, 27],
            "field_goals_attempted": [55, 56, 58, 54],
            "three_point_field_goals_made": [5, 4, 3, 6],
            "three_point_field_goals_attempted": [15, 14, 12, 16],
            "free_throws_made": [15, 12, 14, 12],
            "free_throws_attempted": [20, 16, 18, 16],
            "offensive_rebounds": [8, 9, 10, 7],
            "defensive_rebounds": [22, 20, 19, 23],
            "total_rebounds": [30, 29, 29, 30],
            "turnovers": [12, 14, 13, 11],
            "total_turnovers": [12, 14, 13, 11],
            "assists": [14, 11, 12, 16],
            "steals": [6, 5, 4, 7],
            "blocks": [3, 2, 2, 4],
            "fouls": [15, 18, 16, 14],
            "opponent_team_id": [2, 1, 1, 2],
            "opponent_team_score": [60, 70, 72, 65],
        }
    )
    team_box.write_parquet(tmp_path / "team_box.parquet")

    g = load_games(tmp_path)
    assert g["game_id"].to_list() == [1, 2]
    assert g["home_current_rank"][1] == 99.0

    tb = load_team_box(tmp_path, games_df=g)
    assert tb["game_date"].to_list()[:2] == [date(2024, 1, 10), date(2024, 1, 10)]
    assert tb.filter(pl.col("game_id") == 2)["neutral_site"].to_list() == [True, True]


def test_barttorvik_parser_and_crosswalk_offline() -> None:
    csv_text = (
        "rank,team,conf,record,adjoe,oe Rank,adjde,de Rank,barthag,rank,sos,WAB,adjt\n"
        "1,UConn,BE,33-6,120.0,4,75.0,2,0.995,1,0.81,9.3,70.3\n"
        "2,Iowa,B10,34-5,128.0,1,85.0,44,0.991,2,0.82,10.5,74.7\n"
    )
    bt = parse_barttorvik_csv(csv_text, season=2024)
    assert bt.height == 2
    assert bt["snapshot_type"].to_list() == [SNAPSHOT_TYPE, SNAPSHOT_TYPE]
    assert bt["bt_adj_em"][0] == pytest.approx(45.0)
    assert normalize_team_name("UConn") == "connecticut"

    teams = pl.DataFrame(
        {
            "team_id": [41, 2294],
            "team": ["Connecticut", "Iowa"],
            "short_name": ["UConn", "Iowa"],
            "display_name": ["UConn Huskies", "Iowa Hawkeyes"],
            "nickname": ["Huskies", "Hawkeyes"],
        }
    )
    joined = build_barttorvik_crosswalk(bt, teams)
    assert joined["team_id"].to_list() == [41, 2294]
    assert joined["snapshot_type"].to_list() == [SNAPSHOT_TYPE, SNAPSHOT_TYPE]
