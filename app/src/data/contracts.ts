import rankingLabRaw from "@data/ranking_lab.json";
import summaryDiagnosticsRaw from "@data/summary_and_diagnostics.json";
import type {
  IngredientId,
  NotableGamesContract,
  PurdueSpotlightContract,
  RankingLabContract,
  SummaryAndDiagnostics,
  TeamSeasonRecord,
  TeamSeasonsContract,
} from "../types/data";

export const summaryDiagnosticsData =
  summaryDiagnosticsRaw as unknown as SummaryAndDiagnostics;

/** Compatibility alias for legacy components. */
export const benchmarkSummary = summaryDiagnosticsData;

export const rankingLabData = rankingLabRaw as unknown as RankingLabContract;

let teamSeasonsPromise: Promise<TeamSeasonsContract> | null = null;
let notableGamesPromise: Promise<NotableGamesContract> | null = null;
let purdueSpotlightPromise: Promise<PurdueSpotlightContract> | null = null;

function hydrateTeamSeasonRecord(
  team: TeamSeasonRecord,
  order: IngredientId[]
): TeamSeasonRecord {
  const pctMap = {} as Record<IngredientId, number>;
  for (let i = 0; i < order.length; i += 1) {
    pctMap[order[i]] = team.pcts?.[i] ?? 50;
  }
  const apSeedRank = team.ap_seed_rank ?? null;
  return {
    ...team,
    ap_seed_rank: apSeedRank,
    ap_rank: apSeedRank,
    ncaa_seed: team.ncaa_seed ?? null,
    net_wab_rank: team.net_wab_rank ?? null,
    rpi_rank: team.rpi_rank ?? null,
    elo_rank: team.elo_rank ?? null,
    win_pct_rank: team.win_pct_rank ?? null,
    bench_points_share: team.bench_points_share ?? null,
    net_eff_std: team.net_eff_std ?? null,
    returning_pts_share: team.returning_pts_share ?? null,
    transfer_pts_share: team.transfer_pts_share ?? null,
    top1_scoring_share: team.top1_scoring_share ?? null,
    ingredient_percentiles: pctMap,
    source: "team_seasons",
  };
}

const GHOST_TEAM_RE = /^Team\s+\d+$/i;

/**
 * Lazy-loads `team_seasons.json` via dynamic Vite import and caches the result.
 */
export function loadTeamSeasons(): Promise<TeamSeasonsContract> {
  if (!teamSeasonsPromise) {
    teamSeasonsPromise = import("@data/team_seasons.json")
      .then((mod) => {
        const raw = (mod.default ?? mod) as unknown as TeamSeasonsContract;
        return {
          ...raw,
          teams: raw.teams
            .filter((t) => !GHOST_TEAM_RE.test(t.team_name.trim()))
            .map((t) => hydrateTeamSeasonRecord(t, raw.ingredient_order)),
        };
      })
      .catch((err) => {
        teamSeasonsPromise = null;
        throw err;
      });
  }
  return teamSeasonsPromise;
}

/**
 * Lazy-loads `notable_games.json` via dynamic Vite import and caches the result.
 */
export function loadNotableGames(): Promise<NotableGamesContract> {
  if (!notableGamesPromise) {
    notableGamesPromise = import("@data/notable_games.json")
      .then((mod) => {
        return (mod.default ?? mod) as unknown as NotableGamesContract;
      })
      .catch((err) => {
        notableGamesPromise = null;
        throw err;
      });
  }
  return notableGamesPromise;
}

/**
 * Lazy-loads `purdue_spotlight.json` via dynamic Vite import and caches the result.
 */
export function loadPurdueSpotlight(): Promise<PurdueSpotlightContract> {
  if (!purdueSpotlightPromise) {
    purdueSpotlightPromise = import("@data/purdue_spotlight.json")
      .then((mod) => {
        return (mod.default ?? mod) as unknown as PurdueSpotlightContract;
      })
      .catch((err) => {
        purdueSpotlightPromise = null;
        throw err;
      });
  }
  return purdueSpotlightPromise;
}

/**
 * Helper to build a combined 2017–2026 simulator team pool from loaded
 * `team_seasons.json` and `purdue_spotlight.json`.
 */
export function buildSimulatorTeamPoolFromContracts(
  teamSeasons: TeamSeasonsContract,
  purdueSpotlight: PurdueSpotlightContract
): TeamSeasonRecord[] {
  const byKey = new Map<string, TeamSeasonRecord>();

  for (const team of teamSeasons.teams) {
    const key = `${team.season}-${team.team_id}`;
    byKey.set(key, { ...team, source: "team_seasons" });
  }

  const defaultPcts = Array.from({ length: 20 }, () => 50);

  for (const seasonBlock of purdueSpotlight.seasons) {
    const sorted = [...seasonBlock.big_ten_teams].sort(
      (a, b) => b.adj_em - a.adj_em
    );
    sorted.forEach((b10, idx) => {
      const key = `${seasonBlock.season}-${b10.team_id}`;
      if (byKey.has(key)) return;

      const isPurdue = b10.team_id === seasonBlock.purdue.team_id;
      const p = seasonBlock.purdue;
      const totalGames = Math.max(1, b10.wins + b10.losses);

      byKey.set(key, {
        abbreviation: b10.team_name
          .split(" ")
          .map((w) => w[0])
          .join("")
          .slice(0, 4)
          .toUpperCase(),
        adj_d: b10.adj_d,
        adj_em: b10.adj_em,
        adj_em_rank: isPurdue ? p.adj_em_rank : idx + 1,
        adj_o: b10.adj_o,
        ap_seed_rank: null,
        ap_rank: null,
        bench_points_share: isPurdue ? p.bench_points_share : 0.24,
        conference: "Big Ten",
        elo_rank: null,
        final_losses: b10.losses,
        final_wins: b10.wins,
        human_rank_equiv: isPurdue ? p.adj_em_rank : idx + 1,
        losses: b10.losses,
        made_ncaa_tournament: b10.made_ncaa_tournament,
        mispricing_gap: 0,
        ncaa_seed: b10.made_ncaa_tournament ? idx + 1 : null,
        net_eff_std: isPurdue ? p.net_eff_std : 20.0,
        net_wab_rank: null,
        pcts: defaultPcts,
        returning_pts_share: 0.7,
        rpi_rank: null,
        season: seasonBlock.season,
        sos: b10.sos,
        team_id: b10.team_id,
        team_name: b10.team_name,
        top1_scoring_share: isPurdue ? p.top1_scoring_share : 0.23,
        transfer_pts_share: 0.1,
        valuation: "fairly_valued",
        win_pct: Number((b10.wins / totalGames).toFixed(4)),
        win_pct_rank: idx + 1,
        wins: b10.wins,
        source: "purdue_spotlight",
      });
    });
  }

  return Array.from(byKey.values()).sort(
    (a, b) => b.season - a.season || b.adj_em - a.adj_em
  );
}
