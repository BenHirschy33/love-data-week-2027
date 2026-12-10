import { useMemo, useState } from "react";
import {
  buildSimulatorTeamPool,
  mispricingMatchupsData,
} from "../data/contracts";
import {
  formatPct,
  formatSigned,
  simulateMatchup,
  type CourtSetting,
} from "../utils/analytics";

export function MatchupSimulator() {
  const teamPool = useMemo(() => buildSimulatorTeamPool(), []);
  const seasons = useMemo(
    () =>
      Array.from(new Set(teamPool.map((t) => t.season))).sort((a, b) => b - a),
    [teamPool]
  );

  const [seasonA, setSeasonA] = useState<number>(2026);
  const [seasonB, setSeasonB] = useState<number>(2026);

  const teamsA = useMemo(
    () => teamPool.filter((t) => t.season === seasonA),
    [teamPool, seasonA]
  );
  const teamsB = useMemo(
    () => teamPool.filter((t) => t.season === seasonB),
    [teamPool, seasonB]
  );

  const [teamAId, setTeamAId] = useState<number>(
    () => teamsA[0]?.team_id ?? 41
  );
  const [teamBId, setTeamBId] = useState<number>(
    () => teamsB[1]?.team_id ?? teamsB[0]?.team_id ?? 2509
  );
  const [court, setCourt] = useState<CourtSetting>("neutral");

  const teamA = useMemo(
    () => teamsA.find((t) => t.team_id === teamAId) ?? teamsA[0],
    [teamsA, teamAId]
  );
  const teamB = useMemo(
    () => teamsB.find((t) => t.team_id === teamBId) ?? teamsB[0],
    [teamsB, teamBId]
  );

  const upsetPresets = useMemo(
    () =>
      mispricingMatchupsData.matchups
        .filter((m) => m.upset && m.disagreement)
        .slice(0, 4),
    []
  );

  const result = useMemo(() => {
    if (!teamA || !teamB) return null;
    return simulateMatchup(teamA, teamB, court);
  }, [teamA, teamB, court]);

  const applyPreset = (
    season: number,
    homeName: string,
    awayName: string
  ) => {
    const poolForSeason = teamPool.filter((t) => t.season === season);
    const home = poolForSeason.find((t) => t.team_name === homeName);
    const away = poolForSeason.find((t) => t.team_name === awayName);
    if (home && away) {
      setSeasonA(season);
      setSeasonB(season);
      setTeamAId(home.team_id);
      setTeamBId(away.team_id);
      setCourt("home");
    }
  };

  return (
    <section
      id="matchup-simulator"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            3. Pre-Game Matchup Simulator (2017–2026)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Select any two teams across available seasons (2024–2026 national
            ranked/tourney field + 2017–2023 Big Ten spotlight) and court
            location to project win probability and margin.
          </p>
        </div>
      </div>

      {/* Presets */}
      {upsetPresets.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 uppercase">
            Historical Upset Presets:
          </span>
          {upsetPresets.map((m) => (
            <button
              key={m.game_id}
              type="button"
              onClick={() => applyPreset(m.season, m.home_team, m.away_team)}
              className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:border-[#0072B2] hover:text-[#0072B2]"
            >
              {m.season}: {m.away_team} @ {m.home_team}
            </button>
          ))}
        </div>
      )}

      {/* Selectors */}
      <div className="mt-5 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-4 lg:grid-cols-3">
        {/* Team A */}
        <div className="space-y-2 rounded-md border border-slate-200 bg-[#FAFAF7] p-3">
          <p className="text-xs font-bold tracking-wide text-[#0072B2] uppercase">
            Team A (Focus Team)
          </p>
          <div className="grid grid-cols-3 gap-2">
            <select
              aria-label="Team A Season"
              value={seasonA}
              onChange={(e) => {
                const yr = Number(e.target.value);
                setSeasonA(yr);
                const first = teamPool.find((t) => t.season === yr);
                if (first) setTeamAId(first.team_id);
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
            >
              {seasons.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <select
              aria-label="Team A Selection"
              value={teamA?.team_id ?? ""}
              onChange={(e) => setTeamAId(Number(e.target.value))}
              className="col-span-2 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
            >
              {teamsA.map((t) => (
                <option key={`${t.season}-${t.team_id}`} value={t.team_id}>
                  {t.team_name} ({formatSigned(t.adj_em)})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Court */}
        <div className="flex flex-col justify-center rounded-md border border-slate-200 bg-[#FAFAF7] p-3">
          <span className="text-xs font-bold tracking-wide text-slate-600 uppercase">
            Court Location (for Team A)
          </span>
          <div className="mt-2 grid grid-cols-3 gap-1 rounded border border-slate-300 bg-white p-1">
            {(["home", "neutral", "away"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCourt(c)}
                className={`rounded px-2 py-1.5 text-xs font-semibold capitalize transition ${
                  court === c
                    ? "bg-[#0F172A] text-white"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        {/* Team B */}
        <div className="space-y-2 rounded-md border border-slate-200 bg-[#FAFAF7] p-3">
          <p className="text-xs font-bold tracking-wide text-[#D55E00] uppercase">
            Team B (Opponent)
          </p>
          <div className="grid grid-cols-3 gap-2">
            <select
              aria-label="Team B Season"
              value={seasonB}
              onChange={(e) => {
                const yr = Number(e.target.value);
                setSeasonB(yr);
                const first = teamPool.find((t) => t.season === yr);
                if (first) setTeamBId(first.team_id);
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
            >
              {seasons.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <select
              aria-label="Team B Selection"
              value={teamB?.team_id ?? ""}
              onChange={(e) => setTeamBId(Number(e.target.value))}
              className="col-span-2 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900"
            >
              {teamsB.map((t) => (
                <option key={`${t.season}-${t.team_id}`} value={t.team_id}>
                  {t.team_name} ({formatSigned(t.adj_em)})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Simulation Output */}
      {teamA && teamB && result && (
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <p className="text-xs font-semibold text-slate-500 uppercase">
              Calibrated Pre-Game Win Probability
            </p>
            <div className="mt-3 flex items-baseline justify-between gap-2 tabular-nums">
              <div>
                <p className="text-xs font-semibold text-[#0072B2]">
                  {teamA.team_name} ({teamA.season})
                </p>
                <p
                  data-testid="sim-prob-a"
                  className="text-3xl font-bold text-slate-900"
                >
                  {formatPct(result.teamAWinProb)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs font-semibold text-[#D55E00]">
                  {teamB.team_name} ({teamB.season})
                </p>
                <p
                  data-testid="sim-prob-b"
                  className="text-3xl font-bold text-slate-900"
                >
                  {formatPct(result.teamBWinProb)}
                </p>
              </div>
            </div>

            {/* Probability Bar */}
            <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="bg-[#0072B2] transition-all"
                style={{ width: `${(result.teamAWinProb * 100).toFixed(1)}%` }}
              />
              <div
                className="bg-[#D55E00] transition-all"
                style={{ width: `${(result.teamBWinProb * 100).toFixed(1)}%` }}
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 text-xs tabular-nums">
              <div className="rounded bg-[#FAFAF7] p-2.5">
                <span className="text-slate-500">Projected Margin (A)</span>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {formatSigned(result.projectedMarginA)} pts
                </p>
              </div>
              <div className="rounded bg-[#FAFAF7] p-2.5">
                <span className="text-slate-500">AdjEM Differential</span>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {formatSigned(result.adjEmDiff)}
                </p>
              </div>
            </div>
          </div>

          {/* Efficiency & Roster Breakdown Table */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-800">
              Pre-Game Efficiency &amp; Roster Profile Breakdown
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase">
                    <th className="py-2 pr-3 font-semibold">Metric</th>
                    <th className="py-2 pr-3 font-semibold text-[#0072B2]">
                      {teamA.team_name} ({teamA.season})
                    </th>
                    <th className="py-2 pr-3 font-semibold text-[#D55E00]">
                      {teamB.team_name} ({teamB.season})
                    </th>
                    <th className="py-2 font-semibold">Edge (A − B)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Adjusted Efficiency Margin (AdjEM)
                    </td>
                    <td className="py-2 pr-3">{formatSigned(teamA.adj_em)}</td>
                    <td className="py-2 pr-3">{formatSigned(teamB.adj_em)}</td>
                    <td className="py-2 font-semibold">
                      {formatSigned(teamA.adj_em - teamB.adj_em)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Offensive Efficiency (AdjO)
                    </td>
                    <td className="py-2 pr-3">{teamA.adj_o.toFixed(1)}</td>
                    <td className="py-2 pr-3">{teamB.adj_o.toFixed(1)}</td>
                    <td className="py-2 font-semibold">
                      {formatSigned(teamA.adj_o - teamB.adj_o)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Defensive Efficiency (AdjD, lower better)
                    </td>
                    <td className="py-2 pr-3">{teamA.adj_d.toFixed(1)}</td>
                    <td className="py-2 pr-3">{teamB.adj_d.toFixed(1)}</td>
                    <td className="py-2 font-semibold">
                      {formatSigned(teamB.adj_d - teamA.adj_d)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Strength of Schedule (SOS)
                    </td>
                    <td className="py-2 pr-3">{formatSigned(teamA.sos)}</td>
                    <td className="py-2 pr-3">{formatSigned(teamB.sos)}</td>
                    <td className="py-2 font-semibold">
                      {formatSigned(teamA.sos - teamB.sos)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Bench Points Share
                    </td>
                    <td className="py-2 pr-3">
                      {formatPct(teamA.bench_points_share ?? 0)}
                    </td>
                    <td className="py-2 pr-3">
                      {formatPct(teamB.bench_points_share ?? 0)}
                    </td>
                    <td className="py-2 font-semibold">
                      {formatSigned(
                        ((teamA.bench_points_share ?? 0) -
                          (teamB.bench_points_share ?? 0)) *
                          100
                      )}{" "}
                      pp
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 font-medium text-slate-700">
                      Top-1 Scorer Share / Scoring HHI
                    </td>
                    <td className="py-2 pr-3">
                      {formatPct(teamA.top1_scoring_share ?? 0)} /{" "}
                      {(teamA.scoring_hhi ?? 0).toFixed(3)}
                    </td>
                    <td className="py-2 pr-3">
                      {formatPct(teamB.top1_scoring_share ?? 0)} /{" "}
                      {(teamB.scoring_hhi ?? 0).toFixed(3)}
                    </td>
                    <td className="py-2 font-semibold">
                      {formatSigned(
                        ((teamA.top1_scoring_share ?? 0) -
                          (teamB.top1_scoring_share ?? 0)) *
                          100
                      )}{" "}
                      pp
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
