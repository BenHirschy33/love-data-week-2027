import type {
  EvalGameContextCode,
  EvalGameRow,
  IngredientGroup,
  IngredientId,
  RankingContextId,
  TeamSeasonRecord,
  ValuationLabel,
  WeightMap,
} from "../types/data";

/**
 * Canonical ordered list of the 20 ranking ingredients, matching the
 * column order of `EvalGameRow.d` in `ranking_lab.json` and `BracketTreeTeam.z`.
 */
export const INGREDIENT_ORDER: readonly IngredientId[] = [
  // Group A: Official Rankings (4)
  "ap_seed_prior",
  "net_wab",
  "ncaa_rpi",
  "elo_rating",
  // Group B: On-Court Stats (6)
  "win_pct",
  "off_eff",
  "def_eff",
  "efg_margin",
  "turnover_margin",
  "reb_ftr_edge",
  // Group C: Context & Intangibles (10)
  "sos",
  "road_neutral_win_pct",
  "clutch_win_pct",
  "march_pedigree",
  "momentum_last10",
  "consistency",
  "bench_depth",
  "star_reliance",
  "homegrown_returning",
  "transfer_experience",
] as const;

export const GROUP_INGREDIENT_IDS: Record<IngredientGroup, readonly IngredientId[]> = {
  official: ["ap_seed_prior", "net_wab", "ncaa_rpi", "elo_rating"],
  stats: [
    "win_pct",
    "off_eff",
    "def_eff",
    "efg_margin",
    "turnover_margin",
    "reb_ftr_edge",
  ],
  intangibles: [
    "sos",
    "road_neutral_win_pct",
    "clutch_win_pct",
    "march_pedigree",
    "momentum_last10",
    "consistency",
    "bench_depth",
    "star_reliance",
    "homegrown_returning",
    "transfer_experience",
  ],
};

export const CONTEXT_CODE_MAP: Record<
  Exclude<RankingContextId, "full_season">,
  EvalGameContextCode
> = {
  regular_season: "rs",
  conference_tournaments: "ct",
  march_madness: "mm",
};

export type RankingMode = "ap_top25" | "ncaa_tournament" | "all_d1";

export interface CustomEvaluationResult {
  nGames: number;
  accuracy: number | null;
  confidenceError: number | null;
  disagreementRate: number | null;
  disagreementWinRate: number | null;
  nDisagreements: number;
}

export interface RankedTeamEntry {
  team: TeamSeasonRecord;
  compositeScore: number;
  customRank: number;
  baselineRank: number;
  mispricingGap: number;
  valuation: ValuationLabel;
}

export interface GroupTotals {
  official: number;
  stats: number;
  intangibles: number;
}

/**
 * Computes percentage totals for each of the 3 ingredient groups (`official`,
 * `stats`, `intangibles`), rounded to 1 decimal place.
 */
export function computeGroupTotals(weights: WeightMap): GroupTotals {
  const sumGroup = (ids: readonly IngredientId[]) =>
    Math.round(ids.reduce((acc, id) => acc + (weights[id] ?? 0), 0) * 10) / 10;

  return {
    official: sumGroup(GROUP_INGREDIENT_IDS.official),
    stats: sumGroup(GROUP_INGREDIENT_IDS.stats),
    intangibles: sumGroup(GROUP_INGREDIENT_IDS.intangibles),
  };
}

/**
 * Creates a `WeightMap` initialized to `0` for all 20 ingredients, with any
 * overrides applied (useful for tests or partial recipes).
 */
export function createZeroWeightMap(
  overrides: Partial<WeightMap> = {}
): WeightMap {
  const result = {} as WeightMap;
  for (const id of INGREDIENT_ORDER) {
    result[id] = overrides[id] ?? 0;
  }
  return result;
}

/**
 * Rebalances a 20-ingredient percentage `WeightMap` so that setting `targetId`
 * to `nextPct` keeps all locked weights fixed and scales all unlocked
 * non-target weights proportionally to maintain an exact `100.0` total.
 *
 * Arithmetic is performed in integer tenths of a percent (`0..1000`) using
 * largest-remainder allocation so the returned weights always sum to `100.0`.
 */
export function rebalanceWeightsTo100(
  current: WeightMap,
  targetId: IngredientId,
  nextPct: number,
  locked: ReadonlySet<IngredientId>
): WeightMap {
  const lockedOthers = INGREDIENT_ORDER.filter(
    (id) => id !== targetId && locked.has(id)
  );
  const unlockedOthers = INGREDIENT_ORDER.filter(
    (id) => id !== targetId && !locked.has(id)
  );

  const tenthsMap = {} as Record<IngredientId, number>;
  let lockedTenthsSum = 0;

  for (const id of lockedOthers) {
    const raw = Number.isFinite(current[id]) ? current[id] : 0;
    const t = Math.max(0, Math.min(1000 - lockedTenthsSum, Math.round(raw * 10)));
    tenthsMap[id] = t;
    lockedTenthsSum += t;
  }

  const maxAllowedTenths = Math.max(0, 1000 - lockedTenthsSum);
  const safeNextPct = Number.isFinite(nextPct) ? nextPct : 0;
  const clampedNextTenths = Math.max(
    0,
    Math.min(maxAllowedTenths, Math.round(safeNextPct * 10))
  );

  const targetTenths =
    unlockedOthers.length === 0 ? maxAllowedTenths : clampedNextTenths;
  tenthsMap[targetId] = targetTenths;

  const remainingTenths = Math.max(0, 1000 - lockedTenthsSum - targetTenths);

  if (unlockedOthers.length > 0) {
    const safeUnlocked = unlockedOthers.map((id) =>
      Number.isFinite(current[id]) ? Math.max(0, current[id]) : 0
    );
    const unlockedCurrentSum = safeUnlocked.reduce((acc, v) => acc + v, 0);

    const ideals = safeUnlocked.map((val) =>
      unlockedCurrentSum > 0
        ? (val / unlockedCurrentSum) * remainingTenths
        : remainingTenths / unlockedOthers.length
    );

    const floors = ideals.map((v) => Math.floor(v));
    let deficit = remainingTenths - floors.reduce((a, b) => a + b, 0);

    const orderByRemainder = unlockedOthers
      .map((id, idx) => ({
        id,
        idx,
        remainder: ideals[idx] - floors[idx],
      }))
      .sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);

    for (const item of orderByRemainder) {
      if (deficit <= 0) break;
      floors[item.idx] += 1;
      deficit -= 1;
    }

    unlockedOthers.forEach((id, idx) => {
      tenthsMap[id] = floors[idx];
    });
  }

  const result = {} as WeightMap;
  for (const id of INGREDIENT_ORDER) {
    result[id] = tenthsMap[id] / 10;
  }
  return result;
}

/**
 * Returns a `WeightMap` with `100` assigned to `targetId` and `0` to all
 * other ingredients.
 */
export function soloWeightMap(targetId: IngredientId): WeightMap {
  const result = {} as WeightMap;
  for (const id of INGREDIENT_ORDER) {
    result[id] = id === targetId ? 100 : 0;
  }
  return result;
}

/**
 * Converts a `0..1` fraction `WeightMap` (or any unnormalized `WeightMap`)
 * into `0..100` slider percentages summing to exact `100.0` via
 * integer-tenths largest-remainder allocation.
 */
export function presetWeightsToPercent(
  weights: Partial<Record<IngredientId, number>>
): WeightMap {
  const safeFractions = INGREDIENT_ORDER.map((id) => {
    const val = weights[id];
    return val !== undefined && Number.isFinite(val) ? Math.max(0, val) : 0;
  });
  const total = safeFractions.reduce((acc, v) => acc + v, 0);

  const ideals = safeFractions.map((val) =>
    total > 0 ? (val / total) * 1000 : 1000 / INGREDIENT_ORDER.length
  );
  const floors = ideals.map((v) => Math.floor(v));
  let deficit = 1000 - floors.reduce((a, b) => a + b, 0);

  const orderByRemainder = INGREDIENT_ORDER.map((_, idx) => ({
    idx,
    remainder: ideals[idx] - floors[idx],
  })).sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);

  for (const item of orderByRemainder) {
    if (deficit <= 0) break;
    floors[item.idx] += 1;
    deficit -= 1;
  }

  const result = {} as WeightMap;
  INGREDIENT_ORDER.forEach((id, idx) => {
    result[id] = floors[idx] / 10;
  });
  return result;
}

/**
 * Evaluates a percentage `WeightMap` (`0..100`) against pre-game standardized
 * differential rows (`EvalGameRow[]`), returning accuracy, Probability Error
 * (Brier score), and disagreement statistics relative to the AP / seed prior.
 */
export function evaluateCustomWeights(
  games: EvalGameRow[],
  weights: WeightMap,
  logitScale = 1.35,
  hcaLogit = 0.55,
  filterFn?: (g: EvalGameRow) => boolean
): CustomEvaluationResult {
  const filtered = filterFn ? games.filter(filterFn) : games;
  const nGames = filtered.length;

  if (nGames === 0) {
    return {
      nGames: 0,
      accuracy: null,
      confidenceError: null,
      disagreementRate: null,
      disagreementWinRate: null,
      nDisagreements: 0,
    };
  }

  const wFrac = INGREDIENT_ORDER.map((id) => (weights[id] ?? 0) / 100);

  let correct = 0;
  let brierSum = 0;
  let nDisagreements = 0;
  let disagreementWins = 0;

  for (const g of filtered) {
    let dot = 0;
    for (let i = 0; i < INGREDIENT_ORDER.length; i += 1) {
      dot += (g.d[i] ?? 0) * wFrac[i];
    }
    const logit = logitScale * dot + hcaLogit * g.h;
    const rawProb = 1 / (1 + Math.exp(-logit));
    const predProb = Math.min(1 - 1e-15, Math.max(1e-15, rawProb));

    const predHome = predProb >= 0.5 ? 1 : 0;
    if (predHome === g.y) {
      correct += 1;
    }
    brierSum += (predProb - g.y) ** 2;

    const apPick = g.ap >= 0.5 ? 1 : 0;
    if (predHome !== apPick) {
      nDisagreements += 1;
      if (predHome === g.y) {
        disagreementWins += 1;
      }
    }
  }

  return {
    nGames,
    accuracy: correct / nGames,
    confidenceError: brierSum / nGames,
    disagreementRate: nDisagreements / nGames,
    disagreementWinRate:
      nDisagreements > 0 ? disagreementWins / nDisagreements : null,
    nDisagreements,
  };
}

/**
 * Evaluates a `WeightMap` for a specific `RankingContextId` against `eval_games`.
 */
export function evaluateContextWeights(
  games: EvalGameRow[],
  weights: WeightMap,
  contextId: RankingContextId,
  logitScale = 1.35,
  hcaLogit = 0.55
): CustomEvaluationResult {
  if (contextId === "full_season") {
    return evaluateCustomWeights(
      games,
      weights,
      logitScale,
      hcaLogit,
      (g) => g.s >= 2024 && g.s <= 2026
    );
  }
  const code = CONTEXT_CODE_MAP[contextId];
  return evaluateCustomWeights(
    games,
    weights,
    logitScale,
    hcaLogit,
    (g) => g.c === code
  );
}

/**
 * Ranks teams within each season using their 20 ingredient percentiles (0–100)
 * weighted by `weights` (0–100), and compares the resulting `customRank`
 * against the mode-appropriate `baselineRank` to classify mispricing.
 */
export function rankTeamsWithWeights(
  teams: TeamSeasonRecord[],
  weights: WeightMap,
  mode: RankingMode
): RankedTeamEntry[] {
  const filtered = teams.filter((team) => {
    const apRank = team.ap_seed_rank ?? team.ap_rank ?? null;
    if (mode === "ap_top25") return apRank !== null && apRank <= 25;
    if (mode === "ncaa_tournament") {
      return Boolean(team.made_ncaa_tournament) || team.ncaa_seed != null;
    }
    return true;
  });

  const bySeason = new Map<number, TeamSeasonRecord[]>();
  for (const team of filtered) {
    const list = bySeason.get(team.season);
    if (list) {
      list.push(team);
    } else {
      bySeason.set(team.season, [team]);
    }
  }

  const ranked: RankedTeamEntry[] = [];
  const seasons = Array.from(bySeason.keys()).sort((a, b) => b - a);

  for (const season of seasons) {
    const seasonTeams = bySeason.get(season) ?? [];
    const scored = seasonTeams.map((team) => {
      let compositeScore = 0;
      for (let i = 0; i < INGREDIENT_ORDER.length; i += 1) {
        const id = INGREDIENT_ORDER[i];
        const pct =
          team.pcts?.[i] ?? team.ingredient_percentiles?.[id] ?? 50;
        const w = (weights[id] ?? 0) / 100;
        compositeScore += pct * w;
      }
      return { team, compositeScore };
    });

    scored.sort((a, b) => {
      const scoreDiff = b.compositeScore - a.compositeScore;
      if (Math.abs(scoreDiff) > 1e-9) {
        return scoreDiff;
      }
      return (
        b.team.adj_em - a.team.adj_em ||
        a.team.team_name.localeCompare(b.team.team_name)
      );
    });

    scored.forEach(({ team, compositeScore }, idx) => {
      const customRank = idx + 1;
      const apRank = team.ap_seed_rank ?? team.ap_rank ?? null;
      let baselineRank: number;
      if (mode === "ap_top25") {
        baselineRank = apRank ?? customRank;
      } else if (mode === "ncaa_tournament") {
        baselineRank =
          team.ncaa_seed != null ? (team.ncaa_seed - 1) * 4 + 2 : customRank;
      } else {
        baselineRank = team.win_pct_rank ?? customRank;
      }

      const mispricingGap = baselineRank - customRank;
      let valuation: ValuationLabel = "fairly_valued";
      if (mispricingGap >= 5) {
        valuation = "undervalued";
      } else if (mispricingGap <= -5) {
        valuation = "overvalued";
      }

      ranked.push({
        team,
        compositeScore,
        customRank,
        baselineRank,
        mispricingGap,
        valuation,
      });
    });
  }

  return ranked;
}
