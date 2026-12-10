import { describe, expect, it } from "vitest";
import { rankingLabData, teamSeasonsData } from "../../src/data/contracts";
import type { IngredientId, WeightMap } from "../../src/types/data";
import {
  INGREDIENT_ORDER,
  evaluateCustomWeights,
  presetWeightsToPercent,
  rankTeamsWithWeights,
  rebalanceWeightsTo100,
  soloWeightMap,
} from "../../src/utils/rankingEngine";

function equalWeights(): WeightMap {
  return {
    ap_seed_prior: 10,
    win_pct: 10,
    off_eff: 10,
    def_eff: 10,
    sos: 10,
    consistency: 10,
    bench_depth: 10,
    star_power: 10,
    homegrown_returning: 10,
    transfer_experience: 10,
  };
}

function sumWeights(w: WeightMap): number {
  return Object.values(w).reduce((acc, v) => acc + v, 0);
}

function toPctWeights(fractionWeights: WeightMap): WeightMap {
  const out = {} as WeightMap;
  for (const id of INGREDIENT_ORDER) {
    out[id] = fractionWeights[id] * 100;
  }
  return out;
}

describe("rebalanceWeightsTo100", () => {
  it("proportionally scales unlocked sliders and preserves exact 100.0 sum", () => {
    const start = equalWeights();
    const updated = rebalanceWeightsTo100(
      start,
      "off_eff",
      55,
      new Set<IngredientId>()
    );

    expect(updated.off_eff).toBe(55);
    expect(updated.def_eff).toBe(5);
    expect(updated.sos).toBe(5);
    expect(sumWeights(updated)).toBeCloseTo(100, 6);
  });

  it("keeps locked sliders fixed and clamps nextPct to remaining unlocked budget", () => {
    const start = equalWeights();
    const locked = new Set<IngredientId>(["ap_seed_prior", "win_pct"]);

    // Locked sum is 20, so max allowed for off_eff is 80
    const clamped = rebalanceWeightsTo100(start, "off_eff", 95, locked);
    expect(clamped.ap_seed_prior).toBe(10);
    expect(clamped.win_pct).toBe(10);
    expect(clamped.off_eff).toBe(80);
    expect(clamped.def_eff).toBe(0);
    expect(sumWeights(clamped)).toBeCloseTo(100, 6);

    // Negative value clamps to 0
    const zeroed = rebalanceWeightsTo100(start, "off_eff", -15, locked);
    expect(zeroed.off_eff).toBe(0);
    expect(zeroed.ap_seed_prior).toBe(10);
    expect(zeroed.win_pct).toBe(10);
    expect(sumWeights(zeroed)).toBeCloseTo(100, 6);
  });

  it("distributes remaining budget evenly when all other unlocked sliders are 0", () => {
    const start = soloWeightMap("off_eff");
    const updated = rebalanceWeightsTo100(
      start,
      "off_eff",
      55,
      new Set<IngredientId>()
    );

    expect(updated.off_eff).toBe(55);
    expect(sumWeights(updated)).toBeCloseTo(100, 6);
    for (const id of INGREDIENT_ORDER) {
      if (id !== "off_eff") {
        expect(updated[id]).toBe(5);
      }
    }
  });

  it("handles NaN/non-finite inputs and over-budget locked weights safely", () => {
    const badWeights: WeightMap = {
      ...equalWeights(),
      ap_seed_prior: 70,
      win_pct: 60,
      off_eff: Number.NaN,
    };
    const locked = new Set<IngredientId>(["ap_seed_prior", "win_pct"]);

    const result = rebalanceWeightsTo100(
      badWeights,
      "def_eff",
      Number.NaN,
      locked
    );
    expect(result.def_eff).toBe(0);
    expect(result.ap_seed_prior).toBe(70);
    expect(result.win_pct).toBe(30);
    expect(sumWeights(result)).toBeCloseTo(100, 6);
  });
});

describe("soloWeightMap", () => {
  it("assigns 100 to the target ingredient and 0 to all others", () => {
    const solo = soloWeightMap("sos");
    expect(solo.sos).toBe(100);
    expect(sumWeights(solo)).toBe(100);
    for (const id of INGREDIENT_ORDER) {
      if (id !== "sos") {
        expect(solo[id]).toBe(0);
      }
    }
  });
});

describe("presetWeightsToPercent", () => {
  it("converts 0..1 preset fractions into 0..100 percentages summing to exact 100.0", () => {
    for (const preset of Object.values(rankingLabData.presets)) {
      const pct = presetWeightsToPercent(preset.weights);
      expect(sumWeights(pct)).toBeCloseTo(100, 6);
      for (const id of INGREDIENT_ORDER) {
        expect(pct[id]).toBeGreaterThanOrEqual(0);
        expect(pct[id]).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("evaluateCustomWeights", () => {
  it("evaluates ap_seed_only and ranked_and_tourney presets against real eval_games", () => {
    const { logit_scale, hca_coef } = rankingLabData.calibration;

    const apOnly = evaluateCustomWeights(
      rankingLabData.eval_games,
      toPctWeights(rankingLabData.presets.ap_seed_only.weights),
      logit_scale,
      hca_coef
    );
    expect(apOnly.nGames).toBe(rankingLabData.eval_games.length);
    expect(apOnly.accuracy).not.toBeNull();
    expect(apOnly.accuracy!).toBeGreaterThan(0.6);
    expect(apOnly.accuracy!).toBeLessThanOrEqual(1);
    expect(apOnly.confidenceError).not.toBeNull();
    expect(apOnly.confidenceError!).toBeGreaterThan(0);
    expect(apOnly.confidenceError!).toBeLessThan(0.3);

    const rankedOptimal = evaluateCustomWeights(
      rankingLabData.eval_games,
      toPctWeights(rankingLabData.presets.ranked_and_tourney.weights),
      logit_scale,
      hca_coef
    );
    expect(rankedOptimal.nGames).toBe(rankingLabData.eval_games.length);
    expect(rankedOptimal.accuracy).not.toBeNull();
    expect(rankedOptimal.accuracy!).toBeGreaterThan(0.7);
    expect(rankedOptimal.confidenceError).not.toBeNull();
    expect(rankedOptimal.confidenceError!).toBeLessThan(apOnly.confidenceError!);
  });

  it("supports filtering and returns null metrics when no games match", () => {
    const empty = evaluateCustomWeights(
      rankingLabData.eval_games,
      equalWeights(),
      1.35,
      0.55,
      (g) => g.season === 1900
    );
    expect(empty.nGames).toBe(0);
    expect(empty.accuracy).toBeNull();
    expect(empty.confidenceError).toBeNull();
    expect(empty.disagreementRate).toBeNull();
    expect(empty.disagreementWinRate).toBeNull();
    expect(empty.nDisagreements).toBe(0);
  });
});

describe("rankTeamsWithWeights", () => {
  const optimalPct = toPctWeights(
    rankingLabData.presets.ranked_and_tourney.weights
  );

  it("ranks teams in ap_top25 and ncaa_tournament modes with ordinal per-season ranks", () => {
    const apRanked = rankTeamsWithWeights(
      teamSeasonsData.teams,
      optimalPct,
      "ap_top25"
    );
    expect(apRanked.length).toBeGreaterThan(0);
    for (const entry of apRanked) {
      expect(entry.team.ap_rank).not.toBeNull();
      expect(entry.baselineRank).toBe(entry.team.ap_rank);
      expect(entry.mispricingGap).toBe(entry.baselineRank - entry.customRank);
    }

    const tourneyRanked = rankTeamsWithWeights(
      teamSeasonsData.teams,
      optimalPct,
      "ncaa_tournament"
    );
    expect(tourneyRanked.length).toBeGreaterThan(0);
    for (const entry of tourneyRanked) {
      expect(entry.team.ncaa_seed).not.toBeNull();
      expect(entry.baselineRank).toBe((entry.team.ncaa_seed! - 1) * 4 + 2);
    }
  });

  it("includes Purdue 2026 in all_d1 mode with valid ranks and valuation", () => {
    const allD1 = rankTeamsWithWeights(
      teamSeasonsData.teams,
      optimalPct,
      "all_d1"
    );
    const purdue2026 = allD1.find(
      (entry) =>
        entry.team.season === 2026 &&
        entry.team.team_name === "Purdue Boilermakers"
    );
    expect(purdue2026).toBeDefined();
    expect(purdue2026!.customRank).toBeGreaterThanOrEqual(1);
    expect(purdue2026!.baselineRank).toBe(purdue2026!.team.win_pct_rank);
    expect(purdue2026!.mispricingGap).toBe(
      purdue2026!.baselineRank - purdue2026!.customRank
    );
    expect(["undervalued", "fairly_valued", "overvalued"]).toContain(
      purdue2026!.valuation
    );
  });

  it("assigns unique baselineRank values per season in all_d1 mode", () => {
    const allD1 = rankTeamsWithWeights(
      teamSeasonsData.teams,
      optimalPct,
      "all_d1"
    );
    const season2026 = allD1.filter((entry) => entry.team.season === 2026);
    const baselineRanks = season2026.map((entry) => entry.baselineRank);
    expect(new Set(baselineRanks).size).toBe(season2026.length);
  });
});
