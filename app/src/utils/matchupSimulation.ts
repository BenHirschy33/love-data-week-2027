import type {
  IngredientGroup,
  IngredientId,
  NotableGame,
  TeamSeasonRecord,
  WeightMap,
} from "../types/data";
import { formatPct, formatSigned, type CourtSetting } from "./analytics";
import {
  GROUP_INGREDIENT_IDS,
  INGREDIENT_ORDER,
  createZeroWeightMap,
  presetWeightsToPercent,
} from "./rankingEngine";

export interface SystemWinProb {
  id: "active_recipe" | "ml_optimal" | "efficiency_only" | "human_prior";
  label: string;
  subtitle: string;
  teamAWinProb: number;
  teamBWinProb: number;
  favored: "A" | "B" | "even";
}

export interface IngredientAttributionRow {
  id: IngredientId;
  group: IngredientGroup;
  label: string;
  teamAValue: string;
  teamBValue: string;
  teamAPercentile: number;
  teamBPercentile: number;
  activeWeightPct: number;
  percentileDiffA: number;
  weightedEdgeA: number;
  edgeHolder: "A" | "B" | "even";
}

const PERCENTILE_DIFF_SCALE = 25;

/**
 * Normalizes a `WeightMap` (accepting either `0..1` fractions or `0..100`
 * percentages, and guarding non-finite/negative values) into `0..100`
 * percentage weights summing to `100`.
 */
export function normalizeWeightsToPct(weights: WeightMap): WeightMap {
  return presetWeightsToPercent(weights);
}

/**
 * Computes a calibrated pre-game win probability for Team A vs. Team B
 * using their 20 `ingredient_percentiles`, a `WeightMap`, and court location.
 */
export function computeWeightedWinProbability(
  teamA: TeamSeasonRecord,
  teamB: TeamSeasonRecord,
  weights: WeightMap,
  courtForA: CourtSetting,
  logitScale = 1.35,
  hcaCoef = 0.55
): { teamAWinProb: number; teamBWinProb: number } {
  const pctWeights = normalizeWeightsToPct(weights);
  let weightedDiff = 0;

  for (let i = 0; i < INGREDIENT_ORDER.length; i += 1) {
    const id = INGREDIENT_ORDER[i];
    const pctA = teamA.pcts?.[i] ?? teamA.ingredient_percentiles?.[id] ?? 50;
    const pctB = teamB.pcts?.[i] ?? teamB.ingredient_percentiles?.[id] ?? 50;
    weightedDiff += ((pctA - pctB) / PERCENTILE_DIFF_SCALE) * (pctWeights[id] / 100);
  }

  const hca = courtForA === "home" ? 1 : courtForA === "away" ? -1 : 0;
  const logit = Math.max(-12, Math.min(12, logitScale * weightedDiff + hcaCoef * hca));
  const teamAWinProb = 1 / (1 + Math.exp(-logit));

  return {
    teamAWinProb,
    teamBWinProb: 1 - teamAWinProb,
  };
}

/**
 * Builds the 4-system side-by-side win probability comparison:
 * 1. Your Active 100% Recipe (`activeWeights`)
 * 2. ML Optimal (Ranked & Tourney)
 * 3. Efficiency Only (`50% Offense AdjO + 50% Defense AdjD`)
 * 4. Human Prior (`AP/Seed or Win-Loss %`)
 */
export function computeFourSystemProbabilities(
  teamA: TeamSeasonRecord,
  teamB: TeamSeasonRecord,
  activeWeights: WeightMap,
  mlOptimalWeights: WeightMap,
  courtForA: CourtSetting,
  logitScale = 1.35,
  hcaCoef = 0.55
): SystemWinProb[] {
  const efficiencyOnlyWeights = createZeroWeightMap({
    off_eff: 50,
    def_eff: 50,
  });

  const apA = teamA.ap_seed_rank ?? teamA.ap_rank ?? null;
  const apB = teamB.ap_seed_rank ?? teamB.ap_rank ?? null;
  const hasApOrSeed =
    apA !== null ||
    apB !== null ||
    teamA.ncaa_seed !== null ||
    teamB.ncaa_seed !== null;

  const humanPriorWeights = createZeroWeightMap({
    ap_seed_prior: hasApOrSeed ? 70 : 0,
    win_pct: hasApOrSeed ? 30 : 100,
  });

  const systems: Array<{
    id: SystemWinProb["id"];
    label: string;
    subtitle: string;
    weights: WeightMap;
  }> = [
    {
      id: "active_recipe",
      label: "Your Active 100% Recipe",
      subtitle: "Custom 20-signal weights + HCA",
      weights: activeWeights,
    },
    {
      id: "ml_optimal",
      label: "ML Optimal (Ranked & Tourney)",
      subtitle: "Out-of-sample Ridge optimal",
      weights: mlOptimalWeights,
    },
    {
      id: "efficiency_only",
      label: "Efficiency Only",
      subtitle: "50% Offense AdjO + 50% Defense AdjD",
      weights: efficiencyOnlyWeights,
    },
    {
      id: "human_prior",
      label: "Human Prior",
      subtitle: "AP/Seed or Win-Loss %",
      weights: humanPriorWeights,
    },
  ];

  return systems.map((sys) => {
    const { teamAWinProb, teamBWinProb } = computeWeightedWinProbability(
      teamA,
      teamB,
      sys.weights,
      courtForA,
      logitScale,
      hcaCoef
    );
    const favored: SystemWinProb["favored"] =
      Math.abs(teamAWinProb - 0.5) < 0.005
        ? "even"
        : teamAWinProb > 0.5
          ? "A"
          : "B";

    return {
      id: sys.id,
      label: sys.label,
      subtitle: sys.subtitle,
      teamAWinProb,
      teamBWinProb,
      favored,
    };
  });
}

const ATTRIBUTION_LABELS: Record<IngredientId, string> = {
  ap_seed_prior: "AP / Seed",
  net_wab: "NET / WAB",
  ncaa_rpi: "NCAA RPI",
  elo_rating: "Walk-Forward Elo",
  win_pct: "Win %",
  off_eff: "Offense AdjO",
  def_eff: "Defense AdjD",
  efg_margin: "Shooting eFG%",
  turnover_margin: "Ball Security",
  reb_ftr_edge: "Glass & FT Rate",
  sos: "Schedule SOS",
  road_neutral_win_pct: "Road & Neutral",
  clutch_win_pct: "Close-Game Composure",
  march_pedigree: "3-Yr March Pedigree",
  momentum_last10: "Last-10 Momentum",
  consistency: "Consistency",
  bench_depth: "Bench Depth",
  star_reliance: "Star Share",
  homegrown_returning: "Homegrown Returning",
  transfer_experience: "Transfer Share",
};

function formatApOrSeed(team: TeamSeasonRecord): string {
  const parts: string[] = [];
  const apRank = team.ap_seed_rank ?? team.ap_rank ?? null;
  if (apRank !== null) parts.push(`AP #${apRank}`);
  if (team.ncaa_seed !== null) parts.push(`Seed #${team.ncaa_seed}`);
  return parts.length > 0 ? parts.join(" · ") : "Unranked";
}

function formatNullablePct(value: number | null): string {
  return value !== null && Number.isFinite(value) ? formatPct(value) : "N/A";
}

function formatIngredientRawValue(
  team: TeamSeasonRecord,
  id: IngredientId
): string {
  switch (id) {
    case "ap_seed_prior":
      return formatApOrSeed(team);
    case "net_wab":
      return team.net_wab_rank !== null ? `#${team.net_wab_rank}` : "N/A";
    case "ncaa_rpi":
      return team.rpi_rank !== null ? `#${team.rpi_rank}` : "N/A";
    case "elo_rating":
      return team.elo_rank !== null ? `#${team.elo_rank}` : "N/A";
    case "win_pct":
      return team.win_pct !== null && Number.isFinite(team.win_pct)
        ? `${formatPct(team.win_pct)} (${team.wins}-${team.losses})`
        : `${team.wins}-${team.losses}`;
    case "off_eff":
      return team.adj_o.toFixed(1);
    case "def_eff":
      return team.adj_d.toFixed(1);
    case "sos":
      return formatSigned(team.sos);
    case "consistency":
      return team.net_eff_std !== null && Number.isFinite(team.net_eff_std)
        ? `${team.net_eff_std.toFixed(1)} σ`
        : "N/A";
    case "bench_depth":
      return formatNullablePct(team.bench_points_share);
    case "star_reliance":
      return formatNullablePct(team.top1_scoring_share);
    case "homegrown_returning":
      return formatNullablePct(team.returning_pts_share);
    case "transfer_experience":
      return formatNullablePct(team.transfer_pts_share);
    default:
      return "—";
  }
}

function getIngredientGroup(id: IngredientId): IngredientGroup {
  if (GROUP_INGREDIENT_IDS.official.includes(id)) return "official";
  if (GROUP_INGREDIENT_IDS.stats.includes(id)) return "stats";
  return "intangibles";
}

export type NotableGameCategory =
  | "all"
  | "upsets"
  | "march_madness"
  | "big_ten_purdue";

export interface NotableGameFilterOptions {
  category: NotableGameCategory;
  season: number | "all";
  round?: string;
}

const BIG_TEN_TEAM_NAMES = new Set([
  "Illinois Fighting Illini",
  "Indiana Hoosiers",
  "Iowa Hawkeyes",
  "Maryland Terrapins",
  "Michigan State Spartans",
  "Michigan Wolverines",
  "Minnesota Golden Gophers",
  "Nebraska Cornhuskers",
  "Northwestern Wildcats",
  "Ohio State Buckeyes",
  "Oregon Ducks",
  "Penn State Lady Lions",
  "Purdue Boilermakers",
  "Rutgers Scarlet Knights",
  "UCLA Bruins",
  "USC Trojans",
  "Washington Huskies",
  "Wisconsin Badgers",
]);

const TEAM_NAME_ALIASES: Record<string, string> = {
  "George Washington Colonials": "George Washington Revolutionaries",
  "Albany Great Danes": "UAlbany Great Danes",
  "IUPUI Jaguars": "IU Indianapolis Jaguars",
  "UMass Minutewomen": "Massachusetts Minutewomen",
  "New Orleans Privateers": "LSU New Orleans Privateers",
  "Appalachian State Mountaineers": "App State Mountaineers",
};

/**
 * Resolves a notable historical game's home and away team records within a
 * season pool, accounting for program renames across seasons.
 */
export function resolveNotableGameTeams(
  game: NotableGame,
  poolForSeason: TeamSeasonRecord[]
): { home: TeamSeasonRecord | undefined; away: TeamSeasonRecord | undefined } {
  const findTeam = (rawName: string): TeamSeasonRecord | undefined => {
    const exact = poolForSeason.find((t) => t.team_name === rawName);
    if (exact) return exact;
    const alias = TEAM_NAME_ALIASES[rawName];
    return alias ? poolForSeason.find((t) => t.team_name === alias) : undefined;
  };
  return {
    home: findTeam(game.home_team),
    away: findTeam(game.away_team),
  };
}

export function isBigTenOrPurdueGame(game: NotableGame): boolean {
  return (
    BIG_TEN_TEAM_NAMES.has(game.home_team) ||
    BIG_TEN_TEAM_NAMES.has(game.away_team)
  );
}

export function didHomeWinNotableGame(game: NotableGame): boolean {
  if (game.winner === "home") return true;
  if (game.winner === "away") return false;
  if (game.winner === game.home_team) return true;
  if (game.winner === game.away_team) return false;
  return game.home_score > game.away_score;
}

export function filterNotableGamesList(
  games: NotableGame[],
  opts: NotableGameFilterOptions
): NotableGame[] {
  return games.filter((g) => {
    if (opts.season !== "all" && g.season !== opts.season) return false;
    if (opts.category === "upsets" && !g.upset) return false;
    if (opts.category === "march_madness") {
      if (!g.is_ncaa_tournament) return false;
      if (opts.round && opts.round !== "ALL" && g.round_label !== opts.round) {
        return false;
      }
    }
    if (opts.category === "big_ten_purdue" && !isBigTenOrPurdueGame(g)) {
      return false;
    }
    return true;
  });
}

/**
 * Builds the 20-ingredient attribution breakdown comparing Team A vs. Team B,
 * showing group, raw values, active weights (%), and which team holds the edge.
 */
export function buildIngredientAttribution(
  teamA: TeamSeasonRecord,
  teamB: TeamSeasonRecord,
  activeWeights: WeightMap
): IngredientAttributionRow[] {
  const pctWeights = normalizeWeightsToPct(activeWeights);

  return INGREDIENT_ORDER.map((id, i) => {
    const pctA = teamA.pcts?.[i] ?? teamA.ingredient_percentiles?.[id] ?? 50;
    const pctB = teamB.pcts?.[i] ?? teamB.ingredient_percentiles?.[id] ?? 50;
    const diff = pctA - pctB;
    const activeWeightPct = pctWeights[id] ?? 0;
    const weightedEdgeA = (diff * activeWeightPct) / 100;

    const edgeHolder: IngredientAttributionRow["edgeHolder"] =
      Math.abs(diff) < 0.5 ? "even" : diff > 0 ? "A" : "B";

    return {
      id,
      group: getIngredientGroup(id),
      label: ATTRIBUTION_LABELS[id],
      teamAValue: formatIngredientRawValue(teamA, id),
      teamBValue: formatIngredientRawValue(teamB, id),
      teamAPercentile: pctA,
      teamBPercentile: pctB,
      activeWeightPct,
      percentileDiffA: diff,
      weightedEdgeA,
      edgeHolder,
    };
  });
}
