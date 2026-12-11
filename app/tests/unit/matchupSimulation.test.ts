import { describe, expect, it } from "vitest";
import { loadTeamSeasons, rankingLabData } from "../../src/data/contracts";
import {
  buildIngredientAttribution,
  computeFourSystemProbabilities,
  computeWeightedWinProbability,
  normalizeWeightsToPct,
} from "../../src/utils/matchupSimulation";
import { createZeroWeightMap } from "../../src/utils/rankingEngine";

describe("matchupSimulation utilities", () => {
  it("normalizes both fractional (0..1) and percentage (0..100) weight maps to sum to 100", () => {
    const fromFractional = normalizeWeightsToPct(
      rankingLabData.presets.regular_season.overall_all_in.weights
    );
    const sumFrac = Object.values(fromFractional).reduce((a, b) => a + b, 0);
    expect(sumFrac).toBeCloseTo(100, 6);

    const customPct = createZeroWeightMap({
      ap_seed_prior: 10,
      win_pct: 10,
      off_eff: 30,
      def_eff: 30,
      sos: 10,
      consistency: 2,
      bench_depth: 2,
      star_reliance: 2,
      homegrown_returning: 2,
      transfer_experience: 2,
    });
    const fromPct = normalizeWeightsToPct(customPct);
    expect(fromPct.off_eff).toBeCloseTo(30, 6);
  });

  it("computes symmetric and HCA-monotonic win probabilities", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const teams = teamSeasonsData.teams;
    const uconn2026 =
      teams.find((t) => t.season === 2026 && t.team_name === "UConn Huskies") ??
      teams[0];
    const purdue2026 =
      teams.find(
        (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
      ) ?? teams[1];

    const weights = rankingLabData.presets.regular_season.overall_all_in.weights;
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

  it("returns 4 distinct systems in computeFourSystemProbabilities", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const teams = teamSeasonsData.teams;
    const uconn2026 =
      teams.find((t) => t.season === 2026 && t.team_name === "UConn Huskies") ??
      teams[0];
    const purdue2026 =
      teams.find(
        (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
      ) ?? teams[1];

    const mlWeights = rankingLabData.presets.regular_season.overall_all_in.weights;
    const customWeights = createZeroWeightMap({
      bench_depth: 50,
      star_reliance: 50,
    });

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

  it("builds all 20 ingredient attribution rows with valid weights and edge holders", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const teams = teamSeasonsData.teams;
    const uconn2026 =
      teams.find((t) => t.season === 2026 && t.team_name === "UConn Huskies") ??
      teams[0];
    const purdue2026 =
      teams.find(
        (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
      ) ?? teams[1];

    const rows = buildIngredientAttribution(
      uconn2026,
      purdue2026,
      rankingLabData.presets.regular_season.overall_all_in.weights
    );
    expect(rows).toHaveLength(20);
    const totalWeight = rows.reduce((s, r) => s + r.activeWeightPct, 0);
    expect(totalWeight).toBeCloseTo(100, 6);
  });
});
