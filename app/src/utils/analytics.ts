import type {
  MispricingMatchup,
  PurdueSeasonEntry,
  TeamSeasonRecord,
  ValuationLabel,
} from "../types/data";
import type { RankedTeamEntry, RankingMode } from "./rankingEngine";

export type ExplorerMode = "all_d1" | "ap_top25" | "ncaa_tournament";
export type BaselineSystemId =
  | "ap_seed"
  | "net_wab"
  | "ncaa_rpi"
  | "elo"
  | "win_pct";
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

    const apRank = team.ap_seed_rank ?? team.ap_rank ?? null;
    if (filter.mode === "ap_top25" && (apRank === null || apRank > 25)) {
      return false;
    }

    if (
      filter.mode === "ncaa_tournament" &&
      !team.made_ncaa_tournament &&
      team.ncaa_seed == null
    ) {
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
      !(team.abbreviation ?? "").toLowerCase().includes(query) &&
      !(team.conference ?? "").toLowerCase().includes(query)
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
  const benchEdge =
    ((teamA.bench_points_share ?? 0) - (teamB.bench_points_share ?? 0)) * 4.5;
  const stdEdge =
    ((teamB.net_eff_std ?? 0) - (teamA.net_eff_std ?? 0)) * 0.05;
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

/**
 * Escapes HTML special characters for safe interpolation inside ECharts HTML
 * tooltip formatters.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const TEAM_NAME_ALIASES: Record<string, string> = {
  "George Washington Colonials": "George Washington Revolutionaries",
  "Albany Great Danes": "UAlbany Great Danes",
  "IUPUI Jaguars": "IU Indianapolis Jaguars",
  "UMass Minutewomen": "Massachusetts Minutewomen",
  "New Orleans Privateers": "LSU New Orleans Privateers",
  "Appalachian State Mountaineers": "App State Mountaineers",
};

/**
 * Resolves historical program names to canonical `team_seasons.json` names.
 */
export function resolveCanonicalTeamName(rawName: string): string {
  return TEAM_NAME_ALIASES[rawName] ?? rawName;
}

/**
 * Returns a team's rank under the selected comparison baseline system.
 */
export function getBaselineRank(
  team: TeamSeasonRecord,
  baseline: BaselineSystemId,
  mode: ExplorerMode,
  fallbackRank: number
): number {
  switch (baseline) {
    case "ap_seed": {
      if (mode === "ncaa_tournament" && team.ncaa_seed != null) {
        return (team.ncaa_seed - 1) * 4 + 2;
      }
      return team.ap_seed_rank ?? team.ap_rank ?? fallbackRank;
    }
    case "net_wab":
      return team.net_wab_rank ?? fallbackRank;
    case "ncaa_rpi":
      return team.rpi_rank ?? fallbackRank;
    case "elo":
      return team.elo_rank ?? fallbackRank;
    case "win_pct":
      return team.win_pct_rank ?? fallbackRank;
  }
}

/**
 * Classifies mispricing (`baselineRank - customRank`) into a valuation bucket.
 */
export function classifyMispricing(mispricingGap: number): ValuationLabel {
  if (mispricingGap >= 5) return "undervalued";
  if (mispricingGap <= -5) return "overvalued";
  return "fairly_valued";
}

/**
 * Applies the selected comparison baseline to ranked pool entries so that
 * `baselineRank` and `customRank` share the exact `[1..N_pool]` scale per season.
 */
export function applyBaselineToRankedPool(
  entries: RankedTeamEntry[],
  baseline: BaselineSystemId,
  pool: RankingMode
): RankedTeamEntry[] {
  if (pool === "all_d1" || baseline === "ap_seed") {
    return entries.map((entry) => {
      const bRank = getBaselineRank(
        entry.team,
        baseline,
        pool,
        entry.customRank
      );
      const gap = bRank - entry.customRank;
      return {
        ...entry,
        baselineRank: bRank,
        mispricingGap: gap,
        valuation: classifyMispricing(gap),
      };
    });
  }

  // Group by season and re-rank within the pool so 1..N_pool matches customRank
  const bySeason = new Map<number, RankedTeamEntry[]>();
  for (const entry of entries) {
    const list = bySeason.get(entry.team.season);
    if (list) list.push(entry);
    else bySeason.set(entry.team.season, [entry]);
  }

  const poolBaselineRank = new Map<RankedTeamEntry, number>();
  for (const seasonEntries of bySeason.values()) {
    const sorted = [...seasonEntries].sort((a, b) => {
      const ra = getBaselineRank(a.team, baseline, pool, a.customRank);
      const rb = getBaselineRank(b.team, baseline, pool, b.customRank);
      return ra - rb || a.customRank - b.customRank;
    });
    sorted.forEach((entry, idx) => {
      poolBaselineRank.set(entry, idx + 1);
    });
  }

  return entries.map((entry) => {
    const bRank = poolBaselineRank.get(entry) ?? entry.customRank;
    const gap = bRank - entry.customRank;
    return {
      ...entry,
      baselineRank: bRank,
      mispricingGap: gap,
      valuation: classifyMispricing(gap),
    };
  });
}

export function formatPct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatSigned(value: number, digits = 1): string {
  const formatted = value.toFixed(digits);
  return value > 0 ? `+${formatted}` : formatted;
}

export interface FourFactorLever {
  metricId: "efg_off" | "tov_off" | "orb_off" | "ftr_off";
  label: string;
  purdueLatestPct: number;
  tourneyBenchmarkPct: number;
  lowerIsBetter: boolean;
  deltaPctPts: number;
}

export interface PurdueSpotlightSummary {
  latest: PurdueSeasonEntry;
  previous: PurdueSeasonEntry | null;
  sosBigTenRank: number;
  tourneyGapAdjEm: number | null;
  b10Tourney2026AvgAdjO: number;
  b10Tourney2026AvgAdjD: number;
  fourFactorLevers: FourFactorLever[];
}

/**
 * Computes Purdue's strength-of-schedule rank within the Big Ten for a given
 * spotlight season entry (1 = toughest schedule).
 */
export function computeBigTenSosRank(seasonEntry: PurdueSeasonEntry): number {
  const sorted = [...seasonEntry.big_ten_teams].sort((a, b) => b.sos - a.sos);
  const idx = sorted.findIndex(
    (t) => t.team_id === seasonEntry.purdue.team_id
  );
  return idx >= 0 ? idx + 1 : seasonEntry.big_ten_teams.length;
}

/**
 * Summarizes Purdue's latest season (2026) against Big Ten NCAA Tournament
 * thresholds and Purdue's own NCAA Tournament seasons (2017 & 2023).
 */
export function computePurdueFourFactorsSummary(
  seasons: PurdueSeasonEntry[]
): PurdueSpotlightSummary {
  const ordered = [...seasons].sort((a, b) => a.season - b.season);
  const latest = ordered[ordered.length - 1];
  const previous = ordered.length >= 2 ? ordered[ordered.length - 2] : null;
  const tourneySeasons = ordered.filter((s) => s.purdue.made_ncaa_tournament);
  const benchmarkPool = tourneySeasons.length > 0 ? tourneySeasons : ordered;

  const avgField = (
    field: "efg_off" | "tov_off" | "orb_off" | "ftr_off"
  ): number => {
    const sum = benchmarkPool.reduce((acc, s) => acc + s.purdue[field], 0);
    return sum / benchmarkPool.length;
  };

  const b10TourneyTeams = latest.big_ten_teams.filter(
    (t) => t.made_ncaa_tournament
  );
  const b10Tourney2026AvgAdjO =
    b10TourneyTeams.length > 0
      ? b10TourneyTeams.reduce((acc, t) => acc + t.adj_o, 0) /
        b10TourneyTeams.length
      : latest.big_ten_benchmarks.b10_median_adj_o;
  const b10Tourney2026AvgAdjD =
    b10TourneyTeams.length > 0
      ? b10TourneyTeams.reduce((acc, t) => acc + t.adj_d, 0) /
        b10TourneyTeams.length
      : latest.big_ten_benchmarks.b10_median_adj_d;

  const cutoff = latest.big_ten_benchmarks.b10_ncaa_tourney_min_adj_em;
  const tourneyGapAdjEm =
    cutoff !== null ? Number((cutoff - latest.purdue.adj_em).toFixed(2)) : null;

  const factorSpecs: Array<{
    metricId: FourFactorLever["metricId"];
    label: string;
    lowerIsBetter: boolean;
  }> = [
    { metricId: "efg_off", label: "eFG% (Offense)", lowerIsBetter: false },
    {
      metricId: "tov_off",
      label: "TOV% (Lower Better)",
      lowerIsBetter: true,
    },
    { metricId: "orb_off", label: "ORB% (Offense)", lowerIsBetter: false },
    { metricId: "ftr_off", label: "FT Rate (FTA/FGA)", lowerIsBetter: false },
  ];

  const fourFactorLevers: FourFactorLever[] = factorSpecs.map((spec) => {
    const latestPct = Number((latest.purdue[spec.metricId] * 100).toFixed(1));
    const benchPct = Number((avgField(spec.metricId) * 100).toFixed(1));
    return {
      metricId: spec.metricId,
      label: spec.label,
      purdueLatestPct: latestPct,
      tourneyBenchmarkPct: benchPct,
      lowerIsBetter: spec.lowerIsBetter,
      deltaPctPts: Number((latestPct - benchPct).toFixed(1)),
    };
  });

  return {
    latest,
    previous,
    sosBigTenRank: computeBigTenSosRank(latest),
    tourneyGapAdjEm,
    b10Tourney2026AvgAdjO: Number(b10Tourney2026AvgAdjO.toFixed(1)),
    b10Tourney2026AvgAdjD: Number(b10Tourney2026AvgAdjD.toFixed(1)),
    fourFactorLevers,
  };
}
