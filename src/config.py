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

INGREDIENT_SPECS: tuple[dict[str, str], ...] = (
    # Group A: Official & Classic Rankings (4)
    {
        "key": "ap_seed_prior",
        "label": "AP Poll / Seed",
        "group": "official",
        "description": (
            "Pre-game AP rank prior (26 - rank) or NCAA Tournament seed prior (17 - seed)."
        ),
    },
    {
        "key": "net_wab",
        "label": "NET / Wins Above Bubble",
        "group": "official",
        "description": "Walk-forward Wins Above Bubble relative to the #45 D1 team.",
    },
    {
        "key": "ncaa_rpi",
        "label": "NCAA RPI (25/50/25)",
        "group": "official",
        "description": "Location-adjusted 25% WP + 50% OWP + 25% OOWP Rating Percentage Index.",
    },
    {
        "key": "elo_rating",
        "label": "Walk-Forward Elo",
        "group": "official",
        "description": "Margin-adjusted Elo (1500 init, 0.75 offseason retention, +65 HCA).",
    },
    # Group B: Team Efficiency & Four Factors (6)
    {
        "key": "win_pct",
        "label": "Win Percentage",
        "group": "stats",
        "description": "Strictly pre-game season win percentage.",
    },
    {
        "key": "off_eff",
        "label": "Offensive Efficiency (AdjO)",
        "group": "stats",
        "description": "Walk-forward Ridge SOS-adjusted points per 100 possessions.",
    },
    {
        "key": "def_eff",
        "label": "Defensive Efficiency (AdjD)",
        "group": "stats",
        "description": "Inverted Ridge SOS-adjusted points allowed per 100 possessions (-AdjD).",
    },
    {
        "key": "efg_margin",
        "label": "Shooting Efficiency (eFG%)",
        "group": "stats",
        "description": "Pre-game offensive eFG% minus defensive eFG% allowed.",
    },
    {
        "key": "turnover_margin",
        "label": "Ball Security (TOV Margin)",
        "group": "stats",
        "description": "Pre-game opponent turnover rate forced minus own turnover rate.",
    },
    {
        "key": "reb_ftr_edge",
        "label": "Glass & Free-Throw Pressure",
        "group": "stats",
        "description": (
            "Composite of pre-game offensive/defensive rebound rates and free-throw rate."
        ),
    },
    # Group C: Intangibles, Schedule, Momentum & Roster Structure (10)
    {
        "key": "sos",
        "label": "Schedule Strength (SOS)",
        "group": "intangibles",
        "description": "Walk-forward opponent-adjusted schedule strength.",
    },
    {
        "key": "road_neutral_win_pct",
        "label": "Road & Neutral Poise",
        "group": "intangibles",
        "description": (
            "Bayesian-shrunk (+2 at 0.50) pre-game road and neutral-site win percentage."
        ),
    },
    {
        "key": "clutch_win_pct",
        "label": "Close-Game Composure",
        "group": "intangibles",
        "description": (
            "Bayesian-shrunk (+3 at 0.50) pre-game win% in games decided by <= 6 points."
        ),
    },
    {
        "key": "march_pedigree",
        "label": "3-Yr March Pedigree",
        "group": "intangibles",
        "description": "Prior 3 seasons NCAA Tournament wins (strictly prior seasons).",
    },
    {
        "key": "momentum_last10",
        "label": "Last-10 Surge Momentum",
        "group": "intangibles",
        "description": "Last-10-game net efficiency minus full-season net efficiency.",
    },
    {
        "key": "consistency",
        "label": "Game-to-Game Consistency",
        "group": "intangibles",
        "description": (
            "Inverted rolling pre-game net efficiency standard deviation (-net_eff_std)."
        ),
    },
    {
        "key": "bench_depth",
        "label": "Bench Scoring Depth",
        "group": "intangibles",
        "description": "Pre-game share of team points scored by non-starters.",
    },
    {
        "key": "star_reliance",
        "label": "Star Scorer Share",
        "group": "intangibles",
        "description": "Pre-game share of team points scored by the top scorer.",
    },
    {
        "key": "homegrown_returning",
        "label": "Homegrown Returning Core",
        "group": "intangibles",
        "description": "Pre-game share of team points from returning players on the same team.",
    },
    {
        "key": "transfer_experience",
        "label": "Transfer Portal Share",
        "group": "intangibles",
        "description": "Pre-game share of team points from D1 transfers.",
    },
)

INGREDIENT_ORDER: tuple[str, ...] = tuple(spec["key"] for spec in INGREDIENT_SPECS)
N_INGREDIENTS: int = len(INGREDIENT_ORDER)

OFFICIAL_INDICES: tuple[int, ...] = tuple(
    i for i, spec in enumerate(INGREDIENT_SPECS) if spec["group"] == "official"
)
STATS_INDICES: tuple[int, ...] = tuple(
    i for i, spec in enumerate(INGREDIENT_SPECS) if spec["group"] == "stats"
)
INTANGIBLES_INDICES: tuple[int, ...] = tuple(
    i for i, spec in enumerate(INGREDIENT_SPECS) if spec["group"] == "intangibles"
)


def resolve_data_dir(data_dir: str | Path | None = None) -> Path:
    """Resolve the raw data directory from argument, DATA_DIR env var, or default."""
    raw = data_dir if data_dir is not None else os.environ.get("DATA_DIR", "data/raw")
    path = Path(raw).expanduser().resolve()
    if not path.exists():
        raise FileNotFoundError(f"Data directory does not exist: {path}")
    return path
