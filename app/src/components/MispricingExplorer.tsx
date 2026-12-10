import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { mispricingMatchupsData, teamSeasonsData } from "../data/contracts";
import type { TeamSeasonRecord, ValuationLabel } from "../types/data";
import {
  filterMatchups,
  filterMispricingTeams,
  formatPct,
  formatSigned,
  type ExplorerMode,
} from "../utils/analytics";
import { EChart } from "./EChart";

const VALUATION_COLORS: Record<ValuationLabel, string> = {
  undervalued: "#009E73",
  fairly_valued: "#0072B2",
  overvalued: "#D55E00",
  unranked: "#64748B",
};

const VALUATION_LABELS: Record<ValuationLabel, string> = {
  undervalued: "Undervalued by Polls/Seeds",
  fairly_valued: "Fairly Valued",
  overvalued: "Overvalued by Polls/Seeds",
  unranked: "Unranked",
};

export function MispricingExplorer() {
  const [season, setSeason] = useState<number | "all">(2026);
  const [mode, setMode] = useState<ExplorerMode>("ap_top25");
  const [conference, setConference] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [selectedTeamKey, setSelectedTeamKey] = useState<string | null>(null);

  const conferences = useMemo(() => {
    const set = new Set<string>();
    for (const t of teamSeasonsData.teams) {
      if (t.conference) set.add(t.conference);
    }
    return ["ALL", ...Array.from(set).sort()];
  }, []);

  const filteredTeams = useMemo(
    () =>
      filterMispricingTeams(teamSeasonsData.teams, {
        season,
        mode,
        conference,
        search,
      }),
    [season, mode, conference, search]
  );

  const filteredMatchups = useMemo(
    () =>
      filterMatchups(mispricingMatchupsData.matchups, {
        season,
        mode,
        search,
      }).slice(0, 12),
    [season, mode, search]
  );

  const selectedTeam: TeamSeasonRecord | null = useMemo(() => {
    if (selectedTeamKey) {
      const found = filteredTeams.find(
        (t) => `${t.season}-${t.team_id}` === selectedTeamKey
      );
      if (found) return found;
    }
    return (
      filteredTeams.find((t) => t.valuation !== "fairly_valued") ??
      filteredTeams[0] ??
      null
    );
  }, [filteredTeams, selectedTeamKey]);

  const teamMatchups = useMemo(() => {
    if (!selectedTeam) return [];
    return mispricingMatchupsData.matchups.filter(
      (m) =>
        m.season === selectedTeam.season &&
        (m.home_team === selectedTeam.team_name ||
          m.away_team === selectedTeam.team_name)
    );
  }, [selectedTeam]);

  const scatterOption: EChartsOption = useMemo(() => {
    const seriesByValuation: ValuationLabel[] = [
      "undervalued",
      "fairly_valued",
      "overvalued",
    ];

    return {
      grid: { top: 44, right: 24, bottom: 56, left: 64 },
      tooltip: {
        trigger: "item",
        backgroundColor: "#FFFFFF",
        borderColor: "#CBD5E1",
        textStyle: { color: "#0F172A", fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as {
            data?: { team?: TeamSeasonRecord };
          };
          const t = p.data?.team;
          if (!t) return "";
          return [
            `<strong>${t.team_name} (${t.season})</strong>`,
            `Conference: ${t.conference} (${t.wins}-${t.losses})`,
            `Human Rank/Seed Equiv: #${t.human_rank_equiv}`,
            `Pre-Game AdjEM Rank: #${t.adj_em_rank} (${formatSigned(t.adj_em)} pts/100)`,
            `Mispricing Gap: ${formatSigned(t.mispricing_gap ?? 0, 0)} spots`,
          ].join("<br/>");
        },
      },
      legend: {
        top: 6,
        left: "center",
        textStyle: { color: "#334155", fontSize: 12 },
      },
      xAxis: {
        type: "value",
        name: "Human Rank / Seed Expectation (1 = Highest Ranked)",
        nameLocation: "middle",
        nameGap: 34,
        inverse: true,
        min: 1,
        axisLabel: { color: "#475569" },
        nameTextStyle: { color: "#334155", fontWeight: 600, fontSize: 12 },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "value",
        name: "Pre-Game AdjEM (Pts / 100 Possessions)",
        nameLocation: "middle",
        nameGap: 46,
        axisLabel: { color: "#475569" },
        nameTextStyle: { color: "#334155", fontWeight: 600, fontSize: 12 },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      series: seriesByValuation.map((val) => ({
        name: VALUATION_LABELS[val],
        type: "scatter",
        symbolSize: 11,
        itemStyle: {
          color: VALUATION_COLORS[val],
          opacity: 0.88,
          borderColor: "#FFFFFF",
          borderWidth: 1,
        },
        data: filteredTeams
          .filter((t) => t.valuation === val)
          .map((t) => ({
            value: [t.human_rank_equiv, t.adj_em],
            team: t,
          })),
      })),
    };
  }, [filteredTeams]);

  const handleScatterClick = (params: unknown) => {
    const p = params as { data?: { team?: TeamSeasonRecord } };
    if (p.data?.team) {
      setSelectedTeamKey(`${p.data.team.season}-${p.data.team.team_id}`);
    }
  };

  return (
    <section
      id="mispricing-explorer"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            1. Mispricing Explorer (2024–2026)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Compare human poll/seed expectations against strictly pre-game
            SOS-adjusted net efficiency (AdjEM). Sample shown:{" "}
            <span className="font-semibold text-slate-900 tabular-nums">
              n = {filteredTeams.length}
            </span>{" "}
            team-seasons.
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="mt-5 grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label
            htmlFor="explorer-season"
            className="block text-xs font-semibold text-slate-600 uppercase"
          >
            Season
          </label>
          <select
            id="explorer-season"
            value={String(season)}
            onChange={(e) =>
              setSeason(
                e.target.value === "all" ? "all" : Number(e.target.value)
              )
            }
            className="mt-1 w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
          >
            <option value="2026">2026</option>
            <option value="2025">2025</option>
            <option value="2024">2024</option>
            <option value="all">All (2024–2026)</option>
          </select>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-600 uppercase">
            Expectation Mode
          </span>
          <div className="mt-1 grid grid-cols-2 gap-1 rounded-md border border-slate-300 bg-[#FAFAF7] p-1">
            <button
              type="button"
              onClick={() => setMode("ap_top25")}
              className={`rounded px-2 py-1.5 text-xs font-semibold transition ${
                mode === "ap_top25"
                  ? "bg-[#0072B2] text-white"
                  : "text-slate-700 hover:bg-slate-200"
              }`}
            >
              AP Top-25
            </button>
            <button
              type="button"
              onClick={() => setMode("ncaa_tournament")}
              className={`rounded px-2 py-1.5 text-xs font-semibold transition ${
                mode === "ncaa_tournament"
                  ? "bg-[#0072B2] text-white"
                  : "text-slate-700 hover:bg-slate-200"
              }`}
            >
              NCAA Tourney
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="explorer-conference"
            className="block text-xs font-semibold text-slate-600 uppercase"
          >
            Conference
          </label>
          <select
            id="explorer-conference"
            value={conference}
            onChange={(e) => setConference(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
          >
            {conferences.map((conf) => (
              <option key={conf} value={conf}>
                {conf === "ALL" ? "All Conferences" : conf}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="explorer-search"
            className="block text-xs font-semibold text-slate-600 uppercase"
          >
            Team Search
          </label>
          <input
            id="explorer-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="e.g., Purdue, UConn, Big Ten"
            className="mt-1 w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400"
          />
        </div>
      </div>

      {/* Main Chart + Team Profile Inspector */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              Human Expectation vs. Pre-Game SOS Efficiency
            </h3>
            <span className="text-xs text-slate-500">
              Click any point to inspect roster &amp; outcomes
            </span>
          </div>
          <EChart
            option={scatterOption}
            heightClass="h-80 sm:h-96"
            ariaLabel="Scatter plot of Human Rank Expectation versus Pre-Game Adjusted Efficiency Margin"
            onPointClick={handleScatterClick}
          />
        </div>

        {/* Team Inspector */}
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-800">
            Team Mispricing Profile
          </h3>
          {selectedTeam ? (
            <div className="mt-3 space-y-3">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <p className="text-lg font-bold text-slate-900">
                    {selectedTeam.team_name}
                  </p>
                  <p className="text-xs text-slate-600">
                    {selectedTeam.season} · {selectedTeam.conference} ·{" "}
                    <span className="tabular-nums">
                      {selectedTeam.wins}-{selectedTeam.losses}
                    </span>
                  </p>
                </div>
                <span
                  className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white"
                  style={{
                    backgroundColor: VALUATION_COLORS[selectedTeam.valuation],
                  }}
                >
                  {selectedTeam.valuation.replace("_", " ")}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Pre-Game AdjEM</dt>
                  <dd className="mt-0.5 text-sm font-bold text-slate-900">
                    {formatSigned(selectedTeam.adj_em)} (#
                    {selectedTeam.adj_em_rank})
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Human Rank Equiv</dt>
                  <dd className="mt-0.5 text-sm font-bold text-slate-900">
                    #{selectedTeam.human_rank_equiv ?? "—"} (Gap{" "}
                    {formatSigned(selectedTeam.mispricing_gap ?? 0, 0)})
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">AdjO / AdjD</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {selectedTeam.adj_o.toFixed(1)} /{" "}
                    {selectedTeam.adj_d.toFixed(1)}
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Schedule SOS</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {formatSigned(selectedTeam.sos)} pts
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Bench Points Share</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {formatPct(selectedTeam.bench_points_share ?? 0)}
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Top-1 Scorer Share</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {formatPct(selectedTeam.top1_scoring_share ?? 0)}
                  </dd>
                </div>
              </dl>

              {teamMatchups.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-700 uppercase">
                    Notable Logged Matchups ({teamMatchups.length})
                  </p>
                  <ul className="mt-1.5 max-h-36 space-y-1.5 overflow-y-auto text-xs">
                    {teamMatchups.slice(0, 5).map((m) => (
                      <li
                        key={m.game_id}
                        className="rounded border border-slate-100 bg-[#FAFAF7] px-2.5 py-1.5"
                      >
                        <div className="flex items-center justify-between font-medium text-slate-800">
                          <span>
                            {m.away_team} @ {m.home_team}
                          </span>
                          <span className="tabular-nums">
                            {m.away_score}-{m.home_score}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {m.game_date} ·{" "}
                          {m.upset ? "Upset" : "Favorite held"} ·{" "}
                          {m.disagreement
                            ? "Model disagreed w/ AP/Seed"
                            : "Consensus"}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              No teams match the current filters.
            </p>
          )}
        </div>
      </div>

      {/* Notable Upsets & Disagreements Table */}
      <div className="mt-5 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-800">
            Notable Model-vs-Poll Disagreements &amp; Upsets (n ={" "}
            {filteredMatchups.length})
          </h3>
          <span className="text-xs text-slate-500">
            Click a row to focus the team profile in the inspector
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3 font-semibold">Date</th>
                <th className="py-2 pr-3 font-semibold">Matchup (Away @ Home)</th>
                <th className="py-2 pr-3 font-semibold tabular-nums">Score</th>
                <th className="py-2 pr-3 font-semibold tabular-nums">
                  AP/Seed Home Prob
                </th>
                <th className="py-2 pr-3 font-semibold tabular-nums">
                  Hybrid Home Prob
                </th>
                <th className="py-2 font-semibold">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredMatchups.map((m) => (
                <tr
                  key={m.game_id}
                  onClick={() => {
                    const match = filteredTeams.find(
                      (t) =>
                        t.season === m.season &&
                        (t.team_name === m.home_team ||
                          t.team_name === m.away_team)
                    );
                    if (match) {
                      setSelectedTeamKey(`${match.season}-${match.team_id}`);
                    }
                  }}
                  className="cursor-pointer hover:bg-[#FAFAF7]"
                >
                  <td className="py-2 pr-3 text-slate-600 tabular-nums">
                    {m.game_date}
                  </td>
                  <td className="py-2 pr-3 font-medium text-slate-900">
                    {m.away_rank_or_seed != null && m.away_rank_or_seed !== 99
                      ? `#${m.away_rank_or_seed}`
                      : "UR"}{" "}
                    {m.away_team} @{" "}
                    {m.home_rank_or_seed != null && m.home_rank_or_seed !== 99
                      ? `#${m.home_rank_or_seed}`
                      : "UR"}{" "}
                    {m.home_team}
                  </td>
                  <td className="py-2 pr-3 text-slate-700 tabular-nums">
                    {m.away_score}–{m.home_score}
                  </td>
                  <td className="py-2 pr-3 text-slate-700 tabular-nums">
                    {formatPct(m.ap_seed_home_prob)}
                  </td>
                  <td className="py-2 pr-3 font-semibold text-[#0072B2] tabular-nums">
                    {formatPct(m.hybrid_roster_home_prob)}
                  </td>
                  <td className="py-2">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-[11px] font-semibold ${
                        m.upset
                          ? "bg-[#D55E00]/15 text-[#D55E00]"
                          : "bg-[#009E73]/15 text-[#009E73]"
                      }`}
                    >
                      {m.upset ? "Upset" : "Expected"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
