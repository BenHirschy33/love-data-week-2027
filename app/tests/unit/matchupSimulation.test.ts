import { describe, expect, it } from "vitest";
import { rankingLabData, teamSeasonsData } from "../../src/data/contracts";
import type { WeightMap } from "../../src/types/data";
import {
  buildIngredientAttribution,
  computeFourSystemProbabilities,
  computeWeightedWinProbability,
  normalizeWeightsToPct,
} from "../../src/utils/matchupSimulation";

describe("matchupSimulation utilities", () => {
  const teams = teamSeasonsData.teams;
  const uconn2026 =
    teams.find((t) => t.season === 2026 && t.team_name === "UConn Huskies") ??
    teams[0];
  const purdue2026 =
    teams.find(
      (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
    ) ?? teams[1];

  it("normalizes both fractional (0..1) and percentage (0..100) weight maps to sum to 100", () => {
    const fromFractional = normalizeWeightsToPct(
      rankingLabData.presets.ranked_and_tourney.weights
    );
    const sumFrac = Object.values(fromFractional).reduce((a, b) => a + b, 0);
    expect(sumFrac).toBeCloseTo(100, 6);
    expect(fromFractional.off_eff).toBeCloseTo(52.4, 1);

    const customPct: WeightMap = {
      ap_seed_prior: 10,
      win_pct: 10,
      off_eff: 30,
      def_eff: 30,
      sos: 10,
      consistency: 2,
      bench_depth: 2,
      star_power: 2,
      homegrown_returning: 2,
      transfer_experience: 2,
    };
    const fromPct = normalizeWeightsToPct(customPct);
    expect(fromPct.off_eff).toBeCloseTo(30, 6);
  });

  it("computes symmetric and HCA-monotonic win probabilities", () => {
    const weights = rankingLabData.presets.ranked_and_tourney.weights;
    const neutral = computeWeightedWinProbability(
      uconn2026,
      purdue2026,
      weights,
      "neutral"
    );
    const home = computeWeightedWinProbability(
      uconn2026,
      purdue2026,
      weights,
      "home"
    );
    const away = computeWeightedWinProbability(
      uconn2026,
      purdue2026,
      weights,
      "away"
    );

    expect(neutral.teamAWinProb + neutral.teamBWinProb).toBeCloseTo(1, 10);
    expect(home.teamAWinProb).toBeGreaterThan(neutral.teamAWinProb);
    expect(neutral.teamAWinProb).toBeGreaterThan(away.teamAWinProb);

    const mirror = computeWeightedWinProbability(
      uconn2026,
      uconn2026,
      weights,
      "neutral"
    );
    expect(mirror.teamAWinProb).toBeCloseTo(0.5, 10);
  });

  it("returns 4 distinct systems in computeFourSystemProbabilities", () => {
    const mlWeights = rankingLabData.presets.ranked_and_tourney.weights;
    const customWeights: WeightMap = {
      ap_seed_prior: 0,
      win_pct: 0,
      off_eff: 0,
      def_eff: 0,
      sos: 0,
      consistency: 0,
      bench_depth: 50,
      star_power: 50,
      homegrown_returning: 0,
      transfer_experience: 0,
    };

    const systems = computeFourSystemProbabilities(
      uconn2026,
      purdue2026,
      customWeights,
      mlWeights,
      "neutral"
    );

    expect(systems).toHaveLength(4);
    expect(systems.map((s) => s.id)).toEqual([
      "active_recipe",
      "ml_optimal",
      "efficiency_only",
      "human_prior",
    ]);
    for (const sys of systems) {
      expect(sys.teamAWinProb).toBeGreaterThan(0);
      expect(sys.teamAWinProb).toBeLessThan(1);
      expect(sys.teamAWinProb + sys.teamBWinProb).toBeCloseTo(1, 10);
    }
  });

  it("builds all 10 ingredient attribution rows with valid weights and edge holders", () => {
    const rows = buildIngredientAttribution(
      uconn2026,
      purdue2026,
      rankingLabData.presets.ranked_and_tourney.weights
    );
    expect(rows).toHaveLength(10);
    const totalWeight = rows.reduce((acc, r) => acc + r.activeWeightPct, 0);
    expect(totalWeight).toBeCloseTo(100, 5);
    expect(rows.map((r) => r.label)).toEqual([
      "AP / Seed",
      "Win %",
      "Offense AdjO",
      "Defense AdjD",
      "Schedule SOS",
      "Consistency",
      "Bench Depth",
      "Star Share",
      "Homegrown Returning",
      "Transfer Share",
    ]);
  });

  it("handles null raw metrics and missing ingredient_percentiles gracefully", () => {
    const sparseA = {
      ...uconn2026,
      abbreviation: null,
      net_eff_std: null,
      bench_points_share: null,
      top1_scoring_share: null,
      returning_pts_share: null,
      transfer_pts_share: null,
      win_pct: null,
      ingredient_percentiles: undefined as unknown as typeof uconn2026.ingredient_percentiles,
    };
    const sparseB = {
      ...purdue2026,
      abbreviation: null,
      net_eff_std: null,
      bench_points_share: null,
      top1_scoring_share: null,
      returning_pts_share: null,
      transfer_pts_share: null,
      win_pct: null,
      ingredient_percentiles: undefined as unknown as typeof purdue2026.ingredient_percentiles,
    };

    const rows = buildIngredientAttribution(
      sparseA,
      sparseB,
      rankingLabData.presets.ranked_and_tourney.weights
    );
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId.consistency.teamAValue).toBe("N/A");
    expect(byId.bench_depth.teamAValue).toBe("N/A");
    expect(byId.star_power.teamAValue).toBe("N/A");
    expect(byId.homegrown_returning.teamAValue).toBe("N/A");
    expect(byId.transfer_experience.teamAValue).toBe("N/A");
    expect(byId.win_pct.teamAValue).toBe(`${sparseA.wins}-${sparseA.losses}`);
    expect(byId.off_eff.teamAPercentile).toBe(50);
    expect(byId.off_eff.edgeHolder).toBe("even");
  });

  it("falls back to 100% win_pct in human_prior when both teams are unranked", () => {
    const unrankedHighWin = {
      ...uconn2026,
      ap_rank: null,
      ncaa_seed: null,
      ingredient_percentiles: {
        ...uconn2026.ingredient_percentiles,
        ap_seed_prior: 50,
        win_pct: 95,
      },
    };
    const unrankedLowWin = {
      ...purdue2026,
      ap_rank: null,
      ncaa_seed: null,
      ingredient_percentiles: {
        ...purdue2026.ingredient_percentiles,
        ap_seed_prior: 50,
        win_pct: 30,
      },
    };

    const systems = computeFourSystemProbabilities(
      unrankedHighWin,
      unrankedLowWin,
      rankingLabData.presets.ranked_and_tourney.weights,
      rankingLabData.presets.ranked_and_tourney.weights,
      "neutral"
    );
    const humanPrior = systems.find((s) => s.id === "human_prior")!;
    expect(humanPrior.teamAWinProb).toBeGreaterThan(0.8);
    expect(humanPrior.favored).toBe("A");
  });

  it("guards non-finite weights in normalizeWeightsToPct", () => {
    const dirtyWeights: WeightMap = {
      ap_seed_prior: Number.NaN,
      win_pct: Number.POSITIVE_INFINITY,
      off_eff: -10,
      def_eff: 20,
      sos: 20,
      consistency: 0,
      bench_depth: 0,
      star_power: 0,
      homegrown_returning: 0,
      transfer_experience: 0,
    };
    const normalized = normalizeWeightsToPct(dirtyWeights);
    const total = Object.values(normalized).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(100, 6);
    expect(normalized.def_eff).toBeCloseTo(50, 5);
    expect(normalized.sos).toBeCloseTo(50, 5);
    expect(normalized.ap_seed_prior).toBe(0);
    expect(normalized.win_pct).toBe(0);
    expect(normalized.off_eff).toBe(0);
  });
});
