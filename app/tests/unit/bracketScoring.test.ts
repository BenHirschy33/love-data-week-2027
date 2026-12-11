import { describe, expect, it } from "vitest";
import { rankingLabData } from "../../src/data/contracts";
import { evaluateBracketTrees } from "../../src/utils/bracketScoring";
import { presetWeightsToPercent } from "../../src/utils/rankingEngine";

describe("evaluateBracketTrees", () => {
  it("evaluates all 8 NCAA tournament trees accurately and quickly", () => {
    const bestWeights = presetWeightsToPercent(
      rankingLabData.presets.march_madness.best_bracket_score.weights
    );
    const equalWeights = presetWeightsToPercent(
      rankingLabData.presets.march_madness.equal_weights.weights
    );

    // Warm up JIT before timing to avoid cold-start variance on CI runners.
    evaluateBracketTrees(
      rankingLabData.bracket_trees,
      bestWeights,
      rankingLabData.calibration.logit_scale
    );

    const t0 = performance.now();
    const bestRes = evaluateBracketTrees(
      rankingLabData.bracket_trees,
      bestWeights,
      rankingLabData.calibration.logit_scale
    );
    const elapsedMs = performance.now() - t0;

    const eqRes = evaluateBracketTrees(
      rankingLabData.bracket_trees,
      equalWeights,
      rankingLabData.calibration.logit_scale
    );

    expect(bestRes.nTournaments).toBe(8);
    expect(bestRes.perSeason).toHaveLength(8);
    expect(bestRes.avgBracketScore).toBeCloseTo(
      rankingLabData.presets.march_madness.best_bracket_score.metrics
        .mean_modal_espn_score ?? 1167.5,
      1
    );
    expect(bestRes.avgBracketScore).toBeLessThanOrEqual(1920);
    expect(bestRes.expectedBracketPoints).toBeGreaterThan(900);
    expect(bestRes.expectedBracketPoints).toBeGreaterThan(
      eqRes.expectedBracketPoints
    );
    expect(bestRes.meanChampionProb).toBeGreaterThan(0.15);
    expect(bestRes.championsPredicted).toBeGreaterThanOrEqual(1);
    expect(bestRes.roundAccuracy["Round of 64"]).toBeGreaterThan(0.7);
    expect(bestRes.roundAccuracy["Championship"]).toBeGreaterThanOrEqual(0);
    expect(elapsedMs).toBeLessThan(250);
  });
});
