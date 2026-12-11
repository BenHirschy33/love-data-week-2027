import { useEffect, useMemo, useState } from "react";
import {
  loadNotableGames,
  loadTeamSeasons,
  rankingLabData,
} from "../data/contracts";
import type { NotableGame, TeamSeasonRecord, WeightMap } from "../types/data";
import { formatPct, formatSigned, type CourtSetting } from "../utils/analytics";
import {
  buildIngredientAttribution,
  computeFourSystemProbabilities,
  normalizeWeightsToPct,
} from "../utils/matchupSimulation";
import { presetWeightsToPercent } from "../utils/rankingEngine";

export interface MatchupSimulatorProps {
  activeWeights?: WeightMap;
}

export function MatchupSimulator({ activeWeights }: MatchupSimulatorProps) {
  const mlOptimalWeights = useMemo(
    () =>
      presetWeightsToPercent(
        rankingLabData.presets.regular_season.overall_all_in.weights
      ),
    []
  );

  const resolvedWeights = useMemo(
    () => (activeWeights ? normalizeWeightsToPct(activeWeights) : mlOptimalWeights),
    [activeWeights, mlOptimalWeights]
  );

  const [rawTeams, setRawTeams] = useState<TeamSeasonRecord[]>([]);
  const [notableGames, setNotableGames] = useState<NotableGame[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([loadTeamSeasons(), loadNotableGames()])
      .then(([tsData, ngData]) => {
        if (!active) return;
        setRawTeams(tsData.teams);
        setNotableGames(ngData.games);
      })
      .catch(() => {
        // Error handled gracefully by empty state
      });
    return () => {
      active = false;
    };
  }, []);

  const teamPool = useMemo(
    () =>
      [...rawTeams].sort(
        (a, b) => b.season - a.season || a.team_name.localeCompare(b.team_name)
      ),
    [rawTeams]
  );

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

  const [teamAId, setTeamAId] = useState<number>(() => {
    const purdue = teamsA.find((t) => t.team_name === "Purdue Boilermakers");
    return purdue?.team_id ?? teamsA[0]?.team_id ?? 2509;
  });
  const [teamBId, setTeamBId] = useState<number>(() => {
    const uconn = teamsB.find((t) => t.team_name === "UConn Huskies");
    return uconn?.team_id ?? teamsB[1]?.team_id ?? teamsB[0]?.team_id ?? 41;
  });
  const [court, setCourt] = useState<CourtSetting>("neutral");

  const teamA = useMemo(
    () => teamsA.find((t) => t.team_id === teamAId) ?? teamsA[0],
    [teamsA, teamAId]
  );
  const teamB = useMemo(
    () => teamsB.find((t) => t.team_id === teamBId) ?? teamsB[0],
    [teamsB, teamBId]
  );

  const upsetPresets = useMemo(() => {
    const allDisagreements = notableGames.filter(
      (m) => m.upset && m.disagreement
    );
    const purdueMatchup = allDisagreements.find(
      (m) =>
        m.home_team.includes("Purdue") || m.away_team.includes("Purdue")
    );
    const others = allDisagreements
      .filter((m) => m.game_id !== purdueMatchup?.game_id)
      .slice(0, purdueMatchup ? 3 : 4);
    return purdueMatchup ? [purdueMatchup, ...others] : others;
  }, [notableGames]);

  const fourSystems = useMemo(() => {
    if (!teamA || !teamB) return [];
    const { logit_scale, hca_coef } = rankingLabData.calibration;
    return computeFourSystemProbabilities(
      teamA,
      teamB,
      resolvedWeights,
      mlOptimalWeights,
      court,
      logit_scale,
      hca_coef
    );
  }, [teamA, teamB, resolvedWeights, mlOptimalWeights, court]);

  const attributionRows = useMemo(() => {
    if (!teamA || !teamB) return [];
    return buildIngredientAttribution(teamA, teamB, resolvedWeights);
  }, [teamA, teamB, resolvedWeights]);

  const applyPreset = (
    season: number,
    homeName: string,
    awayName: string,
    isTourney: boolean
  ) => {
    const poolForSeason = teamPool.filter((t) => t.season === season);
    const home = poolForSeason.find((t) => t.team_name === homeName);
    const away = poolForSeason.find((t) => t.team_name === awayName);
    if (home && away) {
      setSeasonA(season);
      setSeasonB(season);
      setTeamAId(home.team_id);
      setTeamBId(away.team_id);
      setCourt(isTourney ? "neutral" : "home");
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
            3. Historical &amp; What-If Matchup Simulator (2017–2026)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Compares any two of the {teamPool.length.toLocaleString()} historical
            D1 team-seasons (2017–2026) using pre-game and season-profile
            metrics. This tool evaluates historical and hypothetical matchups—it
            does not predict future 2027 games.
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
              onClick={() =>
                applyPreset(
                  m.season,
                  m.home_team,
                  m.away_team,
                  m.is_ncaa_tournament
                )
              }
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

      {/* 4-System Side-by-Side Win Probability Strip */}
      {teamA && teamB && fourSystems.length > 0 && (
        <div className="mt-5 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-800">
              4-System Side-by-Side Win Probability Strip
            </h3>
            <div
              data-testid="four-system-strip"
              className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              {fourSystems.map((sys) => {
                const isPrimary = sys.id === "active_recipe";
                return (
                  <div
                    key={sys.id}
                    data-testid={`system-card-${sys.id}`}
                    className={`rounded-lg border p-4 ${
                      isPrimary
                        ? "border-[#0072B2] bg-white shadow-sm ring-1 ring-[#0072B2]/20"
                        : "border-slate-200 bg-white"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          {sys.label}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {sys.subtitle}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          sys.favored === "A"
                            ? "bg-[#0072B2]/10 text-[#0072B2]"
                            : sys.favored === "B"
                              ? "bg-[#D55E00]/10 text-[#D55E00]"
                              : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {sys.favored === "A"
                          ? "Picks A"
                          : sys.favored === "B"
                            ? "Picks B"
                            : "Even"}
                      </span>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between gap-2 tabular-nums">
                      <div>
                        <p className="text-[11px] font-semibold text-[#0072B2]">
                          {teamA.abbreviation ?? teamA.team_name} ({teamA.season})
                        </p>
                        <p
                          data-testid={isPrimary ? "sim-prob-a" : undefined}
                          className="text-2xl font-bold text-slate-900"
                        >
                          {formatPct(sys.teamAWinProb)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-semibold text-[#D55E00]">
                          {teamB.abbreviation ?? teamB.team_name} ({teamB.season})
                        </p>
                        <p
                          data-testid={isPrimary ? "sim-prob-b" : undefined}
                          className="text-2xl font-bold text-slate-900"
                        >
                          {formatPct(sys.teamBWinProb)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="bg-[#0072B2] transition-all"
                        style={{
                          width: `${(sys.teamAWinProb * 100).toFixed(1)}%`,
                        }}
                      />
                      <div
                        className="bg-[#D55E00] transition-all"
                        style={{
                          width: `${(sys.teamBWinProb * 100).toFixed(1)}%`,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* "Why This System Picks Them" 10-Ingredient Attribution Table */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-semibold text-slate-800">
                Why This System Picks Them — 10-Ingredient Attribution
              </h3>
              <span className="text-xs text-slate-500">
                Percentile edge (0–100) weighted by Your Active 100% Recipe
              </span>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table
                data-testid="attribution-table"
                className="w-full text-left text-xs tabular-nums"
              >
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase">
                    <th className="py-2 pr-3 font-semibold">Ingredient</th>
                    <th className="py-2 pr-3 font-semibold">Active Weight</th>
                    <th className="py-2 pr-3 font-semibold text-[#0072B2]">
                      {teamA.team_name} ({teamA.season})
                    </th>
                    <th className="py-2 pr-3 font-semibold text-[#D55E00]">
                      {teamB.team_name} ({teamB.season})
                    </th>
                    <th className="py-2 font-semibold">Factor Edge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {attributionRows.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 font-medium text-slate-800">
                        {row.label}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-slate-700">
                        {row.activeWeightPct.toFixed(1)}%
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        <span>{row.teamAValue}</span>
                        <span className="ml-1.5 text-[11px] text-slate-400">
                          ({row.teamAPercentile.toFixed(0)}p)
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        <span>{row.teamBValue}</span>
                        <span className="ml-1.5 text-[11px] text-slate-400">
                          ({row.teamBPercentile.toFixed(0)}p)
                        </span>
                      </td>
                      <td className="py-2">
                        <span
                          className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                            row.edgeHolder === "A"
                              ? "bg-[#0072B2]/10 text-[#0072B2]"
                              : row.edgeHolder === "B"
                                ? "bg-[#D55E00]/10 text-[#D55E00]"
                                : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {row.edgeHolder === "A"
                            ? `${teamA.abbreviation ?? teamA.team_name} +${row.percentileDiffA.toFixed(0)}p`
                            : row.edgeHolder === "B"
                              ? `${teamB.abbreviation ?? teamB.team_name} +${Math.abs(row.percentileDiffA).toFixed(0)}p`
                              : "Even"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
