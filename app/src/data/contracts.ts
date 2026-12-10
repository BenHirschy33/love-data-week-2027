import benchmarkRaw from "@data/benchmark_summary.json";
import teamSeasonsRaw from "@data/team_seasons.json";
import mispricingMatchupsRaw from "@data/mispricing_matchups.json";
import purdueSpotlightRaw from "@data/purdue_spotlight.json";
import rankingLabRaw from "@data/ranking_lab.json";
import type {
  BenchmarkSummary,
  MispricingMatchupsContract,
  PurdueSpotlightContract,
  RankingLabContract,
  TeamSeasonRecord,
  TeamSeasonsContract,
} from "../types/data";

export const benchmarkSummary = benchmarkRaw as unknown as BenchmarkSummary;
export const teamSeasonsData = teamSeasonsRaw as unknown as TeamSeasonsContract;
export const mispricingMatchupsData =
  mispricingMatchupsRaw as unknown as MispricingMatchupsContract;
export const purdueSpotlightData =
  purdueSpotlightRaw as unknown as PurdueSpotlightContract;
export const rankingLabData = rankingLabRaw as unknown as RankingLabContract;

/**
 * Combines 2024–2026 national team-season records with 2017–2023 Big Ten
 * spotlight records so the Matchup Simulator supports 2017–2026 while
 * preserving full national metadata for 2024–2026.
 */
export function buildSimulatorTeamPool(): TeamSeasonRecord[] {
  const byKey = new Map<string, TeamSeasonRecord>();

  for (const team of teamSeasonsData.teams) {
    const key = `${team.season}-${team.team_id}`;
    byKey.set(key, { ...team, source: "team_seasons" });
  }

  for (const seasonBlock of purdueSpotlightData.seasons) {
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
        ap_rank: null,
        avg_d1_experience: 1.5,
        bench_points_share: isPurdue ? p.bench_points_share : 0.24,
        bt_adj_em_snapshot: null,
        bt_rank_snapshot: null,
        conference: "Big Ten",
        human_rank_equiv: isPurdue ? p.adj_em_rank : idx + 1,
        ingredient_percentiles: {
          ap_seed_prior: 50,
          win_pct: 50,
          off_eff: 50,
          def_eff: 50,
          sos: 50,
          consistency: 50,
          bench_depth: 50,
          star_power: 50,
          homegrown_returning: 50,
          transfer_experience: 50,
        },
        logo: null,
        losses: b10.losses,
        mispricing_gap: 0,
        ncaa_seed: b10.made_ncaa_tournament ? idx + 1 : null,
        net_eff_std: isPurdue ? p.net_eff_std : 20.0,
        newcomer_pts_share: 0.2,
        returning_pts_share: 0.7,
        scoring_hhi: isPurdue ? p.scoring_hhi : 0.145,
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
