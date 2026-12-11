import { describe, expect, it } from "vitest";
import {
  loadNotableGames,
  loadPurdueSpotlight,
  loadTeamSeasons,
  rankingLabData,
  summaryDiagnosticsData,
  buildSimulatorTeamPoolFromContracts,
} from "../../src/data/contracts";
import {
  applyBaselineToRankedPool,
  classifyMispricing,
  computeBigTenSosRank,
  computePurdueFourFactorsSummary,
  escapeHtml,
  filterMatchups,
  filterMispricingTeams,
  getBaselineRank,
  resolveCanonicalTeamName,
  simulateMatchup,
} from "../../src/utils/analytics";
import {
  presetWeightsToPercent,
  rankTeamsWithWeights,
} from "../../src/utils/rankingEngine";

describe("Processed JSON contracts", () => {
  it("loads all 4 committed JSON contracts with expected shapes", async () => {
    const [teamSeasonsData, notableGamesData, purdueSpotlightData] =
      await Promise.all([
        loadTeamSeasons(),
        loadNotableGames(),
        loadPurdueSpotlight(),
      ]);

    expect(summaryDiagnosticsData.cohorts.all_games_24_26.n_games).toBe(17553);
    expect(
      summaryDiagnosticsData.cohorts.combined_ranked_and_tourney_24_26.n_games
    ).toBe(2253);
    expect(
      summaryDiagnosticsData.barttorvik_reference.is_season_end_snapshot
    ).toBe(true);

    expect(teamSeasonsData.teams.length).toBeGreaterThan(200);
    expect(notableGamesData.games.length).toBeGreaterThan(100);
    expect(purdueSpotlightData.seasons.length).toBe(10);
  });

  it("builds a simulator team pool covering 2017–2026", async () => {
    const [teamSeasonsData, purdueSpotlightData] = await Promise.all([
      loadTeamSeasons(),
      loadPurdueSpotlight(),
    ]);
    const pool = buildSimulatorTeamPoolFromContracts(
      teamSeasonsData,
      purdueSpotlightData
    );
    const seasons = new Set(pool.map((t) => t.season));
    expect(seasons.has(2017)).toBe(true);
    expect(seasons.has(2026)).toBe(true);
  });
});

describe("Mispricing filter logic", () => {
  it("filters by season, mode, conference, and team search", async () => {
    const teamSeasonsData = await loadTeamSeasons();

    const ap2026 = filterMispricingTeams(teamSeasonsData.teams, {
      season: 2026,
      mode: "ap_top25",
      conference: "ALL",
      search: "",
    });
    expect(ap2026.length).toBeGreaterThan(0);
    expect(ap2026.length).toBeLessThanOrEqual(25);
    expect(
      ap2026.every(
        (t) =>
          t.season === 2026 &&
          (t.ap_seed_rank ?? t.ap_rank ?? 999) <= 25
      )
    ).toBe(true);

    const bigTen2026 = filterMispricingTeams(teamSeasonsData.teams, {
      season: 2026,
      mode: "ncaa_tournament",
      conference: "Big Ten",
      search: "",
    });
    expect(bigTen2026.length).toBeGreaterThan(0);
    expect(
      bigTen2026.every(
        (t) =>
          t.season === 2026 &&
          t.ncaa_seed !== null &&
          t.conference === "Big Ten"
      )
    ).toBe(true);
  });

  it("filters matchups by tournament mode and season", async () => {
    const notableGamesData = await loadNotableGames();
    const tourney2024 = filterMatchups(notableGamesData.games, {
      season: 2024,
      mode: "ncaa_tournament",
      search: "",
    });
    expect(tourney2024.length).toBeGreaterThan(0);
    expect(
      tourney2024.every((m) => m.season === 2024 && m.is_ncaa_tournament)
    ).toBe(true);
  });
});

describe("Matchup simulator math", () => {
  it("produces calibrated probabilities summing to 1 and respects home-court advantage", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const teams2026 = teamSeasonsData.teams.filter((t) => t.season === 2026);
    const stronger = teams2026[0];
    const weaker = teams2026[teams2026.length - 1];

    const neutral = simulateMatchup(stronger, weaker, "neutral");
    const home = simulateMatchup(stronger, weaker, "home");
    const away = simulateMatchup(stronger, weaker, "away");

    expect(neutral.teamAWinProb + neutral.teamBWinProb).toBeCloseTo(1, 6);
    expect(neutral.teamAWinProb).toBeGreaterThan(0.5);
    expect(home.teamAWinProb).toBeGreaterThan(neutral.teamAWinProb);
    expect(away.teamAWinProb).toBeLessThan(neutral.teamAWinProb);
    expect(home.projectedMarginA - neutral.projectedMarginA).toBeCloseTo(
      3.2,
      4
    );
  });
});

describe("Purdue Spotlight analytics", () => {
  it("computes 2026 Big Ten SOS rank and Four Factors levers accurately", async () => {
    const purdueSpotlightData = await loadPurdueSpotlight();
    const summary = computePurdueFourFactorsSummary(purdueSpotlightData.seasons);

    expect(summary.latest.season).toBe(2026);
    expect(summary.latest.purdue.wins).toBe(13);
    expect(summary.latest.purdue.losses).toBe(17);
    expect(summary.sosBigTenRank).toBe(10);
    expect(computeBigTenSosRank(summary.latest)).toBe(10);
    expect(summary.tourneyGapAdjEm).toBeCloseTo(13.19, 2);
    expect(summary.fourFactorLevers).toHaveLength(4);
    expect(summary.fourFactorLevers.map((l) => l.metricId)).toEqual([
      "efg_off",
      "tov_off",
      "orb_off",
      "ftr_off",
    ]);
  });

  it("computes baseline ranks across all 5 comparison systems and classifies mispricing", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const purdue = teamSeasonsData.teams.find(
      (t) => t.season === 2026 && t.team_name === "Purdue Boilermakers"
    )!;
    expect(getBaselineRank(purdue, "ap_seed", "all_d1", 99)).toBe(
      purdue.ap_seed_rank
    );
    expect(getBaselineRank(purdue, "net_wab", "all_d1", 99)).toBe(
      purdue.net_wab_rank
    );
    expect(getBaselineRank(purdue, "ncaa_rpi", "all_d1", 99)).toBe(
      purdue.rpi_rank
    );
    expect(getBaselineRank(purdue, "elo", "all_d1", 99)).toBe(purdue.elo_rank);
    expect(getBaselineRank(purdue, "win_pct", "all_d1", 99)).toBe(
      purdue.win_pct_rank
    );

    expect(classifyMispricing(5)).toBe("undervalued");
    expect(classifyMispricing(-5)).toBe("overvalued");
    expect(classifyMispricing(0)).toBe("fairly_valued");
  });

  it("re-ranks pool baselines to 1..N_pool for ncaa_tournament and ap_top25", async () => {
    const teamSeasonsData = await loadTeamSeasons();
    const weights = presetWeightsToPercent(
      rankingLabData.presets.regular_season.overall_all_in.weights
    );
    const teams2026 = teamSeasonsData.teams.filter((t) => t.season === 2026);

    const tourneyRanked = rankTeamsWithWeights(
      teams2026,
      weights,
      "ncaa_tournament"
    );
    const ncaaRpiPool = applyBaselineToRankedPool(
      tourneyRanked,
      "ncaa_rpi",
      "ncaa_tournament"
    );
    expect(ncaaRpiPool).toHaveLength(tourneyRanked.length);
    for (const entry of ncaaRpiPool) {
      expect(entry.baselineRank).toBeGreaterThanOrEqual(1);
      expect(entry.baselineRank).toBeLessThanOrEqual(tourneyRanked.length);
    }

    const apRanked = rankTeamsWithWeights(teams2026, weights, "ap_top25");
    const winPctPool = applyBaselineToRankedPool(
      apRanked,
      "win_pct",
      "ap_top25"
    );
    expect(winPctPool).toHaveLength(apRanked.length);
    for (const entry of winPctPool) {
      expect(entry.baselineRank).toBeGreaterThanOrEqual(1);
      expect(entry.baselineRank).toBeLessThanOrEqual(apRanked.length);
    }

    expect(resolveCanonicalTeamName("Albany Great Danes")).toBe(
      "UAlbany Great Danes"
    );
    expect(escapeHtml(`A&M <"1">`)).toBe("A&amp;M &lt;&quot;1&quot;&gt;");
  });
});
