"""Unit tests for src/ingest.py and supplemental seed helpers in src/loader.py."""

from __future__ import annotations

import json
from pathlib import Path

import polars as pl
import pytest

from src import ingest
from src.loader import apply_supplemental_seeds, load_games, load_supplemental_seeds


def test_verify_missing_core_parquets_prints_both_urls_and_exits_nonzero(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    rc = ingest.main(["--data-dir", str(tmp_path), "--verify"])
    assert rc == 1
    captured = capsys.readouterr()
    assert ingest.UOFI_BOX_URL in captured.err
    assert ingest.SDV_RELEASES_URL in captured.err
    assert "espn_womens_college_basketball_schedules" in captured.err


def test_verify_succeeds_when_all_core_parquets_exist(tmp_path: Path) -> None:
    for name in ingest.REQUIRED_CORE_PARQUETS:
        (tmp_path / name).write_bytes(b"PAR1")
    rc = ingest.main(["--data-dir", str(tmp_path), "--verify"])
    assert rc == 0


def test_parse_scoreboard_seeds_and_verify_counts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def _mock_payload(season: int, count: int) -> dict[str, object]:
        events = []
        for idx in range(0, count, 2):
            seed_a = (idx // 2) % 16 + 1
            seed_b = 17 - seed_a
            events.append(
                {
                    "competitions": [
                        {
                            "notes": [
                                {
                                    "headline": (
                                        "NCAA Women's Championship - "
                                        "Greenville Regional 1 - 1st Round"
                                    )
                                }
                            ],
                            "competitors": [
                                {
                                    "team": {
                                        "id": str(season * 1000 + idx),
                                        "displayName": f"T{idx}",
                                    },
                                    "curatedRank": {"current": seed_a},
                                },
                                {
                                    "team": {
                                        "id": str(season * 1000 + idx + 1),
                                        "displayName": f"T{idx + 1}",
                                    },
                                    "curatedRank": {"current": seed_b},
                                },
                            ],
                        }
                    ]
                }
            )
        return {"events": events}

    def _fake_get_json(url: str, timeout: float = 20.0) -> dict[str, object]:
        for season, dates in ingest.NCAAW_TOURNAMENT_SEED_DATES.items():
            if dates[0] in url:
                return _mock_payload(season, ingest.EXPECTED_SEED_COUNTS[season])
        return {"events": []}

    monkeypatch.setattr(ingest, "_http_get_json", _fake_get_json)

    out_path, records = ingest.fetch_ncaaw_seeds(tmp_path)
    assert out_path.exists()
    counts = ingest.verify_seed_counts(records)
    assert counts == ingest.EXPECTED_SEED_COUNTS
    assert json.loads(out_path.read_text(encoding="utf-8")) == records


def test_verify_seed_counts_raises_on_incomplete_season() -> None:
    incomplete = [{"season": 2017, "team_id": 1, "seed": 1, "region": "R1", "team_name": "UConn"}]
    with pytest.raises(ValueError, match="Seed verification failed"):
        ingest.verify_seed_counts(incomplete)


def test_load_and_apply_supplemental_seeds(tmp_path: Path) -> None:
    # Missing file returns empty DataFrame with expected schema.
    empty_seeds = load_supplemental_seeds(tmp_path)
    assert empty_seeds.is_empty()
    assert set(empty_seeds.columns) == {"season", "team_id", "seed", "region", "team_name"}

    ext_dir = tmp_path / "external"
    ext_dir.mkdir(parents=True)
    (ext_dir / "ncaaw_seeds_2017_2023.json").write_text(
        json.dumps(
            [
                {
                    "season": 2022,
                    "team_id": 10,
                    "seed": 1,
                    "region": "Bridgeport Regional",
                    "team_name": "Team 10",
                },
                {
                    "season": 2022,
                    "team_id": 20,
                    "seed": 16,
                    "region": "Bridgeport Regional",
                    "team_name": "Team 20",
                },
            ]
        ),
        encoding="utf-8",
    )

    seeds = load_supplemental_seeds(tmp_path)
    assert seeds.height == 2

    games = pl.DataFrame(
        {
            "game_id": [1, 2, 3],
            "season": [2022, 2022, 2024],
            "season_type": [3, 2, 3],
            "tournament_id": [22.0, None, 22.0],
            "home_id": [10, 10, 10],
            "away_id": [20, 20, 20],
            "home_current_rank": [99.0, 4.0, 2.0],
            "away_current_rank": [99.0, 99.0, 15.0],
        }
    )
    applied = apply_supplemental_seeds(games, seeds)
    # Row 0 (2022 NCAA Tourney): populated with seeds 1.0 and 16.0
    assert applied["home_current_rank"][0] == pytest.approx(1.0)
    assert applied["away_current_rank"][0] == pytest.approx(16.0)
    # Row 1 (2022 Regular Season): untouched
    assert applied["home_current_rank"][1] == pytest.approx(4.0)
    assert applied["away_current_rank"][1] == pytest.approx(99.0)
    # Row 2 (2024 NCAA Tourney): untouched
    assert applied["home_current_rank"][2] == pytest.approx(2.0)
    assert applied["away_current_rank"][2] == pytest.approx(15.0)


def test_load_games_projects_notes_headline_when_present(tmp_path: Path) -> None:
    games = pl.DataFrame(
        {
            "game_id": [1],
            "season": [2024],
            "season_type": [3],
            "game_date": ["2024-03-22"],
            "neutral_site": [True],
            "conference_competition": [False],
            "tournament_id": [22.0],
            "notes_headline": ["NCAA Women's Championship - Albany Regional 1 - 1st Round"],
            "status_type_completed": [True],
            "home_id": [1],
            "home_location": ["A"],
            "home_display_name": ["A"],
            "home_abbreviation": ["A"],
            "home_conference_id": [1],
            "home_score": [80],
            "home_winner": [True],
            "home_current_rank": [1.0],
            "away_id": [2],
            "away_location": ["B"],
            "away_display_name": ["B"],
            "away_abbreviation": ["B"],
            "away_conference_id": [2],
            "away_score": [60],
            "away_winner": [False],
            "away_current_rank": [16.0],
        }
    )
    games.write_parquet(tmp_path / "games.parquet")
    loaded = load_games(tmp_path)
    assert "notes_headline" in loaded.columns
    assert (
        loaded["notes_headline"][0] == "NCAA Women's Championship - Albany Regional 1 - 1st Round"
    )
