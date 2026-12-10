import type {
  IngredientId,
  TeamSeasonRecord,
  WeightMap,
} from "../types/data";
import { formatPct, formatSigned, type CourtSetting } from "./analytics";
import { INGREDIENT_ORDER, presetWeightsToPercent } from "./rankingEngine";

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
 * using their 10 `ingredient_percentiles`, a `WeightMap`, and court location.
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

  for (const id of INGREDIENT_ORDER) {
    const pctA = teamA.ingredient_percentiles?.[id] ?? 50;
    const pctB = teamB.ingredient_percentiles?.[id] ?? 50;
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
  const efficiencyOnlyWeights: WeightMap = {
    ap_seed_prior: 0,
    win_pct: 0,
    off_eff: 50,
    def_eff: 50,
    sos: 0,
    consistency: 0,
    bench_depth: 0,
    star_power: 0,
    homegrown_returning: 0,
    transfer_experience: 0,
  };

  const hasApOrSeed =
    teamA.ap_rank !== null ||
    teamB.ap_rank !== null ||
    teamA.ncaa_seed !== null ||
    teamB.ncaa_seed !== null;

  const humanPriorWeights: WeightMap = {
    ap_seed_prior: hasApOrSeed ? 70 : 0,
    win_pct: hasApOrSeed ? 30 : 100,
    off_eff: 0,
    def_eff: 0,
    sos: 0,
    consistency: 0,
    bench_depth: 0,
    star_power: 0,
    homegrown_returning: 0,
    transfer_experience: 0,
  };

  const systems: Array<{
    id: SystemWinProb["id"];
    label: string;
    subtitle: string;
    weights: WeightMap;
  }> = [
    {
      id: "active_recipe",
      label: "Your Active 100% Recipe",
      subtitle: "Custom 10-factor weights + HCA",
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
  win_pct: "Win %",
  off_eff: "Offense AdjO",
  def_eff: "Defense AdjD",
  sos: "Schedule SOS",
  consistency: "Consistency",
  bench_depth: "Bench Depth",
  star_power: "Star Share",
  homegrown_returning: "Homegrown Returning",
  transfer_experience: "Transfer Share",
};

function formatApOrSeed(team: TeamSeasonRecord): string {
  const parts: string[] = [];
  if (team.ap_rank !== null) parts.push(`AP #${team.ap_rank}`);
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
    case "star_power":
      return formatNullablePct(team.top1_scoring_share);
    case "homegrown_returning":
      return formatNullablePct(team.returning_pts_share);
    case "transfer_experience":
      return formatNullablePct(team.transfer_pts_share);
  }
}

/**
 * Builds the 10-ingredient attribution breakdown comparing Team A vs. Team B,
 * showing raw values, active weights (%), and which team holds the edge.
 */
export function buildIngredientAttribution(
  teamA: TeamSeasonRecord,
  teamB: TeamSeasonRecord,
  activeWeights: WeightMap
): IngredientAttributionRow[] {
  const pctWeights = normalizeWeightsToPct(activeWeights);

  return INGREDIENT_ORDER.map((id) => {
    const pctA = teamA.ingredient_percentiles?.[id] ?? 50;
    const pctB = teamB.ingredient_percentiles?.[id] ?? 50;
    const diff = pctA - pctB;
    const activeWeightPct = pctWeights[id] ?? 0;
    const weightedEdgeA = (diff * activeWeightPct) / 100;

    const edgeHolder: IngredientAttributionRow["edgeHolder"] =
      Math.abs(diff) < 0.5 ? "even" : diff > 0 ? "A" : "B";

    return {
      id,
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
