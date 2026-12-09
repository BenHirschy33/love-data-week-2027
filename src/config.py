"""League-level configuration isolating sport/league constants from modeling math."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class LeagueConfig:
    """Configuration isolating league-specific constants for portability.

    Swapping to Men's CBB (`hoopR`) or NBA only requires instantiating a
    different `LeagueConfig` without modifying efficiency or roster math.
    """

    league_name: str = "ncaaw"
    regulation_minutes: int = 40
    ncaa_tournament_id: float = 22.0
    regular_season_type: int = 2
    postseason_type: int = 3
    unranked_sentinel: float = 99.0
    min_box_season: int = 2017
    eval_seasons: tuple[int, ...] = (2024, 2025, 2026)
    possession_ft_weight: float = 0.475


DEFAULT_CONFIG = LeagueConfig()


def resolve_data_dir(data_dir: str | Path | None = None) -> Path:
    """Resolve the raw data directory from argument, DATA_DIR env var, or default."""
    raw = data_dir if data_dir is not None else os.environ.get("DATA_DIR", "data/raw")
    path = Path(raw).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Data directory does not exist: {path}")
    return path
