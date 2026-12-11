import { describe, expect, it } from "vitest";
import {
  loadNotableGames,
  loadTeamSeasons,
  rankingLabData,
} from "../../src/data/contracts";
import {
  buildIngredientAttribution,
  computeFourSystemProbabilities,
  computeWeightedWinProbability,
  didHomeWinNotableGame,
  filterNotableGamesList,
  isBigTenOrPurdueGame,
  normalizeWeightsToPct,
  resolveNotableGameTeams,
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
    expect(rows.filter((r) => r.group === "official")).toHaveLength(4);
    expect(rows.filter((r) => r.group === "stats")).toHaveLength(6);
    expect(rows.filter((r) => r.group === "intangibles")).toHaveLength(10);
    const totalWeight = rows.reduce((s, r) => s + r.activeWeightPct, 0);
    expect(totalWeight).toBeCloseTo(100, 6);
  });

  it("filters notable games by category, season, and round and resolves winner", async () => {
    const ng = await loadNotableGames();
    const upsets = filterNotableGamesList(ng.games, {
      category: "upsets",
      season: "all",
    });
    expect(upsets.length).toBeGreaterThan(0);
    expect(upsets.every((g) => g.upset)).toBe(true);

    const mmRound64 = filterNotableGamesList(ng.games, {
      category: "march_madness",
      season: 2024,
      round: "Round of 64",
    });
    expect(mmRound64.length).toBeGreaterThan(0);
    expect(
      mmRound64.every(
        (g) =>
          g.season === 2024 &&
          g.is_ncaa_tournament &&
          g.round_label === "Round of 64"
      )
    ).toBe(true);

    const first = ng.games[0];
    expect(typeof didHomeWinNotableGame(first)).toBe("boolean");
  });

  it("matches exact Big Ten teams and resolves renamed D1 programs", async () => {
    const [ng, ts] = await Promise.all([loadNotableGames(), loadTeamSeasons()]);

    const b10Games = filterNotableGamesList(ng.games, {
      category: "big_ten_purdue",
      season: "all",
    });
    expect(b10Games.length).toBeGreaterThan(200);
    expect(b10Games.every((g) => isBigTenOrPurdueGame(g))).toBe(true);

    // Ensure non-Big Ten lookalikes are excluded
    const sampleLookalike = {
      ...ng.games[0],
      home_team: "Iowa State Cyclones",
      away_team: "Purdue Fort Wayne Mastodons",
    };
    expect(isBigTenOrPurdueGame(sampleLookalike)).toBe(false);

    // Renamed 2022 March Madness teams resolve cleanly
    const albanyGame = ng.games.find(
      (g) => g.season === 2022 && g.away_team === "Albany Great Danes"
    );
    expect(albanyGame).toBeDefined();
    const pool2022 = ts.teams.filter((t) => t.season === 2022);
    const resolved = resolveNotableGameTeams(albanyGame!, pool2022);
    expect(resolved.home?.team_name).toBe("Louisville Cardinals");
    expect(resolved.away?.team_name).toBe("UAlbany Great Danes");
  });

  it("never renders Seed #undefined when ncaa_seed is omitted or null", async () => {
    const ts = await loadTeamSeasons();
    const purdue2026 = ts.teams.find(
      (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
    )!;
    const omittedSeedTeam = {
      ...purdue2026,
      ncaa_seed: undefined as unknown as null,
    };

    const rows = buildIngredientAttribution(
      omittedSeedTeam,
      purdue2026,
      rankingLabData.presets.regular_season.overall_all_in.weights
    );
    for (const row of rows) {
      expect(row.teamAValue).not.toContain("undefined");
      expect(row.teamBValue).not.toContain("undefined");
    }
    expect(rows[0].teamAValue).toBe(`AP #${purdue2026.ap_seed_rank}`);

    // When both ap_seed_rank and ncaa_seed are absent/undefined, Human Prior falls back to Win-Loss %
    const unrankedA = {
      ...omittedSeedTeam,
      ap_seed_rank: null,
      ap_rank: null,
    };
    const unrankedB = {
      ...omittedSeedTeam,
      ap_seed_rank: null,
      ap_rank: null,
      pcts: omittedSeedTeam.pcts.map((v, i) => (i === 4 ? 10 : v)),
    };
    const systems = computeFourSystemProbabilities(
      unrankedA,
      unrankedB,
      rankingLabData.presets.regular_season.overall_all_in.weights,
      rankingLabData.presets.regular_season.overall_all_in.weights,
      "neutral"
    );
    const humanPrior = systems.find((s) => s.id === "human_prior")!;
    expect(humanPrior.teamAWinProb).toBeGreaterThan(0.5);
  });
});
