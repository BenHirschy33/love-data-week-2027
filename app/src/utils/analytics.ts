import type {
  MispricingMatchup,
  TeamSeasonRecord,
} from "../types/data";

export type ExplorerMode = "ap_top25" | "ncaa_tournament";
export type CourtSetting = "home" | "away" | "neutral";

export interface MispricingFilter {
  season: number | "all";
  mode: ExplorerMode;
  conference: string;
  search: string;
}

export interface MatchupSimulationResult {
  teamAWinProb: number;
  teamBWinProb: number;
  projectedMarginA: number;
  adjEmDiff: number;
  sosDiff: number;
  hcaPoints: number;
  rosterStabilityEdgeA: number;
}

const HOME_COURT_ADVANTAGE_PTS = 3.2;
const MARGIN_TO_LOGIT_SLOPE = 0.145;

/**
 * Filters 2024–2026 ranked / tournament team-season records for the
 * Mispricing Explorer scatter plot and team inspection panel.
 */
export function filterMispricingTeams(
  teams: TeamSeasonRecord[],
  filter: MispricingFilter
): TeamSeasonRecord[] {
  const query = filter.search.trim().toLowerCase();

  return teams.filter((team) => {
    if (filter.season !== "all" && team.season !== filter.season) {
      return false;
    }

    if (filter.mode === "ap_top25" && team.ap_rank === null) {
      return false;
    }

    if (filter.mode === "ncaa_tournament" && team.ncaa_seed === null) {
      return false;
    }

    if (
      filter.conference !== "ALL" &&
      team.conference !== filter.conference
    ) {
      return false;
    }

    if (
      query.length > 0 &&
      !team.team_name.toLowerCase().includes(query) &&
      !team.abbreviation.toLowerCase().includes(query) &&
      !team.conference.toLowerCase().includes(query)
    ) {
      return false;
    }

    return true;
  });
}

/**
 * Filters historical notable matchups to match the explorer's season,
 * mode, and optional search/team selection.
 */
export function filterMatchups(
  matchups: MispricingMatchup[],
  filter: Pick<MispricingFilter, "season" | "mode" | "search">
): MispricingMatchup[] {
  const query = filter.search.trim().toLowerCase();

  return matchups.filter((m) => {
    if (filter.season !== "all" && m.season !== filter.season) {
      return false;
    }
    if (filter.mode === "ncaa_tournament" && !m.is_ncaa_tournament) {
      return false;
    }
    if (filter.mode === "ap_top25" && m.is_ncaa_tournament) {
      return false;
    }
    if (
      query.length > 0 &&
      !m.home_team.toLowerCase().includes(query) &&
      !m.away_team.toLowerCase().includes(query)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Computes a calibrated pre-game win probability and projected scoring margin
 * between Team A and Team B using SOS-adjusted efficiency margin (AdjEM),
 * bench depth / roster stability adjustment, and court location.
 */
export function simulateMatchup(
  teamA: TeamSeasonRecord,
  teamB: TeamSeasonRecord,
  courtForA: CourtSetting
): MatchupSimulationResult {
  const hcaPoints =
    courtForA === "home"
      ? HOME_COURT_ADVANTAGE_PTS
      : courtForA === "away"
        ? -HOME_COURT_ADVANTAGE_PTS
        : 0;

  const adjEmDiff = teamA.adj_em - teamB.adj_em;
  const sosDiff = teamA.sos - teamB.sos;

  // Small roster depth & volatility edge consistent with the hybrid model's
  // pre-game bench depth and net efficiency stability terms.
  const benchEdge = (teamA.bench_points_share - teamB.bench_points_share) * 4.5;
  const stdEdge = (teamB.net_eff_std - teamA.net_eff_std) * 0.05;
  const rosterStabilityEdgeA = benchEdge + stdEdge;

  // Scale AdjEM differential to expected ~68-possession game margin + HCA
  const projectedMarginA =
    adjEmDiff * 0.68 + hcaPoints + rosterStabilityEdgeA;

  const logit = Math.max(
    -12,
    Math.min(12, projectedMarginA * MARGIN_TO_LOGIT_SLOPE)
  );
  const teamAWinProb = 1 / (1 + Math.exp(-logit));

  return {
    teamAWinProb,
    teamBWinProb: 1 - teamAWinProb,
    projectedMarginA,
    adjEmDiff,
    sosDiff,
    hcaPoints,
    rosterStabilityEdgeA,
  };
}

export function formatPct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatSigned(value: number, digits = 1): string {
  const formatted = value.toFixed(digits);
  return value > 0 ? `+${formatted}` : formatted;
}
