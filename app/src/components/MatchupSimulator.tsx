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
  didHomeWinNotableGame,
  filterNotableGamesList,
  normalizeWeightsToPct,
  resolveNotableGameTeams,
  type NotableGameCategory,
} from "../utils/matchupSimulation";
import type { IngredientGroup } from "../types/data";
import { presetWeightsToPercent } from "../utils/rankingEngine";

const NOTABLE_CATEGORY_PILLS: { id: NotableGameCategory; label: string }[] = [
  { id: "all", label: "All Notable" },
  { id: "upsets", label: "Biggest Upsets" },
  { id: "march_madness", label: "March Madness" },
  { id: "big_ten_purdue", label: "Big Ten & Purdue Games" },
];

const GROUP_BADGE: Record<
  IngredientGroup,
  { label: string; badgeClass: string }
> = {
  official: {
    label: "Group A · Official",
    badgeClass: "bg-slate-100 text-slate-700",
  },
  stats: {
    label: "Group B · On-Court Stats",
    badgeClass: "bg-sky-50 text-sky-800",
  },
  intangibles: {
    label: "Group C · Context & Intangibles",
    badgeClass: "bg-emerald-50 text-emerald-800",
  },
};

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

  const [notableCategory, setNotableCategory] =
    useState<NotableGameCategory>("all");
  const [notableSeason, setNotableSeason] = useState<number | "all">("all");
  const [notableRound, setNotableRound] = useState<string>("ALL");
  const [selectedGameId, setSelectedGameId] = useState<number | null>(null);
  const [driverFilter, setDriverFilter] = useState<"all" | "active">("all");

  const notableSeasons = useMemo(
    () =>
      Array.from(new Set(notableGames.map((g) => g.season))).sort(
        (a, b) => b - a
      ),
    [notableGames]
  );

  const marchMadnessRounds = useMemo(() => {
    const order = [
      "First Four",
      "Round of 64",
      "Round of 32",
      "Sweet 16",
      "Elite 8",
      "Final Four",
      "Championship",
    ];
    const present = new Set(
      notableGames
        .filter(
          (g) =>
            g.is_ncaa_tournament &&
            g.round_label &&
            (notableSeason === "all" || g.season === notableSeason)
        )
        .map((g) => g.round_label)
    );
    return ["ALL", ...order.filter((r) => present.has(r))];
  }, [notableGames, notableSeason]);

  const effectiveNotableRound = marchMadnessRounds.includes(notableRound)
    ? notableRound
    : "ALL";

  const filteredNotableGames = useMemo(
    () =>
      filterNotableGamesList(notableGames, {
        category: notableCategory,
        season: notableSeason,
        round: effectiveNotableRound,
      }),
    [notableGames, notableCategory, notableSeason, effectiveNotableRound]
  );

  const selectedNotableGame = useMemo(
    () =>
      selectedGameId !== null
        ? filteredNotableGames.find((g) => g.game_id === selectedGameId) ?? null
        : null,
    [filteredNotableGames, selectedGameId]
  );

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
    const rows = buildIngredientAttribution(teamA, teamB, resolvedWeights);
    if (driverFilter === "active") {
      return rows.filter((r) => r.activeWeightPct > 0);
    }
    return rows;
  }, [teamA, teamB, resolvedWeights, driverFilter]);

  const selectedGameResolved = useMemo(() => {
    if (!selectedNotableGame) return true;
    const poolForSeason = teamPool.filter(
      (t) => t.season === selectedNotableGame.season
    );
    const { home, away } = resolveNotableGameTeams(
      selectedNotableGame,
      poolForSeason
    );
    return Boolean(home && away);
  }, [selectedNotableGame, teamPool]);

  const applyNotableGame = (gameIdStr: string) => {
    if (!gameIdStr) {
      setSelectedGameId(null);
      return;
    }
    const gid = Number(gameIdStr);
    const game = notableGames.find((g) => g.game_id === gid);
    if (!game) return;

    const poolForSeason = teamPool.filter((t) => t.season === game.season);
    const { home, away } = resolveNotableGameTeams(game, poolForSeason);
    setSelectedGameId(gid);
    if (home && away) {
      setSeasonA(game.season);
      setSeasonB(game.season);
      setTeamAId(home.team_id);
      setTeamBId(away.team_id);
      setCourt(
        game.is_ncaa_tournament || game.context === "conference_tournaments"
          ? "neutral"
          : "home"
      );
    }
  };

  return (
    <section
      id="matchup-simulator"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#C28E0E]">
            Tab 4 · Historical &amp; What-If Simulation
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Historical &amp; What-If Matchup Simulator (2017–2026)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Load any logged historical game or compare any two of the{" "}
            {teamPool.length.toLocaleString()} D1 team-seasons (2017–2026) using
            pre-game and season-profile metrics.
          </p>
        </div>
      </div>

      {/* Filterable Notable Games Selector */}
      <div
        data-testid="notable-games-selector"
        className="mt-5 rounded-lg border border-slate-200 bg-white p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Filterable Notable Games ({filteredNotableGames.length} of{" "}
              {notableGames.length})
            </h3>
            <p className="text-xs text-slate-500">
              Select a historical game to auto-populate teams, court, final
              score, and official pre-game picks.
            </p>
          </div>
          {selectedNotableGame && (
            <button
              type="button"
              onClick={() => setSelectedGameId(null)}
              className="rounded border border-slate-300 bg-[#FAFAF7] px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Clear Game
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Notable game category"
            className="flex flex-wrap gap-1.5"
          >
            {NOTABLE_CATEGORY_PILLS.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setNotableCategory(pill.id);
                  if (pill.id !== "march_madness") {
                    setNotableRound("ALL");
                  }
                  setSelectedGameId(null);
                }}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  notableCategory === pill.id
                    ? "bg-[#0F172A] text-white"
                    : "border border-slate-300 bg-[#FAFAF7] text-slate-700 hover:bg-slate-200"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Notable Games Season"
            value={String(notableSeason)}
            onChange={(e) => {
              setNotableSeason(
                e.target.value === "all" ? "all" : Number(e.target.value)
              );
              setSelectedGameId(null);
            }}
            className="rounded-md border border-slate-300 bg-[#FAFAF7] px-2.5 py-1 text-xs text-slate-900"
          >
            <option value="all">All Seasons (2018–2026)</option>
            {notableSeasons.map((yr) => (
              <option key={yr} value={String(yr)}>
                {yr}
              </option>
            ))}
          </select>

          {notableCategory === "march_madness" && (
            <select
              aria-label="March Madness Round"
              value={effectiveNotableRound}
              onChange={(e) => {
                setNotableRound(e.target.value);
                setSelectedGameId(null);
              }}
              className="rounded-md border border-slate-300 bg-[#FAFAF7] px-2.5 py-1 text-xs text-slate-900"
            >
              {marchMadnessRounds.map((rd) => (
                <option key={rd} value={rd}>
                  {rd === "ALL" ? "All Rounds" : rd}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mt-3">
          <label htmlFor="notable-game-select" className="sr-only">
            Select a Notable Historical Game
          </label>
          <select
            id="notable-game-select"
            aria-label="Select a Notable Historical Game"
            value={selectedGameId !== null ? String(selectedGameId) : ""}
            onChange={(e) => applyNotableGame(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
          >
            <option value="">
              -- Pick a historical game ({filteredNotableGames.length} matching) --
            </option>
            {filteredNotableGames.map((g) => (
              <option key={g.game_id} value={String(g.game_id)}>
                {g.season} · {g.round_label || g.context.replace("_", " ")} ·{" "}
                {g.away_team} ({g.away_score}) @ {g.home_team} ({g.home_score})
                {g.upset ? " [UPSET]" : ""}
              </option>
            ))}
          </select>
        </div>

        {/* Actual Historical Final Score & Pre-Game Picks */}
        {selectedNotableGame && (() => {
          const homeWon = didHomeWinNotableGame(selectedNotableGame);
          const useActiveRecipeCard =
            selectedGameResolved && selectedNotableGame.is_ncaa_tournament;
          const activeRecipeProb = useActiveRecipeCard
            ? (fourSystems.find((s) => s.id === "active_recipe")?.teamAWinProb ??
              null)
            : null;
          const evaluatePick = (
            homeProb: number | null
          ): "win" | "loss" | "tossup" | "unavailable" => {
            if (homeProb == null || !Number.isFinite(homeProb)) {
              return "unavailable";
            }
            if (homeProb === 0.5) {
              return "tossup";
            }
            return (homeProb > 0.5) === homeWon ? "win" : "loss";
          };

          const rawPickers: Array<{
            label: string;
            homeProb: number | null;
            highlight: boolean;
          }> = [
            {
              label: useActiveRecipeCard
                ? "Your Active Recipe"
                : "Logged Hybrid Model",
              homeProb: useActiveRecipeCard
                ? activeRecipeProb
                : selectedNotableGame.hybrid_roster_home_prob,
              highlight: true,
            },
            {
              label: "AP / Seed",
              homeProb: selectedNotableGame.ap_seed_home_prob,
              highlight: false,
            },
            {
              label: "NET / WAB",
              homeProb: selectedNotableGame.net_wab_home_prob,
              highlight: false,
            },
            {
              label: "NCAA RPI",
              homeProb: selectedNotableGame.ncaa_rpi_home_prob,
              highlight: false,
            },
            {
              label: "Elo",
              homeProb: selectedNotableGame.elo_home_prob,
              highlight: false,
            },
          ];

          const pickers = rawPickers.map((pk) => ({
            ...pk,
            status: evaluatePick(pk.homeProb),
          }));

          return (
            <div
              data-testid="notable-game-result"
              className="mt-3 rounded-lg border border-amber-200 bg-[#FFFBEB] p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    Actual Historical Result · {selectedNotableGame.game_date}
                    {selectedNotableGame.round_label
                      ? ` · ${selectedNotableGame.round_label}`
                      : ""}
                  </span>
                  <p className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
                    {selectedNotableGame.away_team}{" "}
                    {selectedNotableGame.away_score} –{" "}
                    {selectedNotableGame.home_score}{" "}
                    {selectedNotableGame.home_team}{" "}
                    <span className="ml-1.5 text-xs font-semibold text-[#009E73]">
                      (Winner:{" "}
                      {homeWon
                        ? selectedNotableGame.home_team
                        : selectedNotableGame.away_team}
                      )
                    </span>
                  </p>
                  {!selectedGameResolved ? (
                    <p className="mt-1 text-xs text-amber-900">
                      Non-D1 or unrostered opponent lacks a 20-signal team-season profile; showing logged tip-off pre-game probabilities without updating the Team A / B comparator below.
                    </p>
                  ) : !selectedNotableGame.is_ncaa_tournament ? (
                    <p className="mt-1 text-xs text-amber-900">
                      Tip-off pre-game picks above use date-accurate game logs; the interactive Team A / B comparator below replays this matchup using pre-NCAA-tournament season profiles.
                    </p>
                  ) : null}
                </div>
                {selectedNotableGame.upset && (
                  <span className="rounded-full bg-[#D55E00]/15 px-2.5 py-0.5 text-xs font-bold text-[#D55E00]">
                    Historical Upset
                  </span>
                )}
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {pickers.map((pk) => (
                  <div
                    key={pk.label}
                    className={`rounded border px-2.5 py-1.5 text-xs ${
                      pk.highlight
                        ? "border-[#0072B2]/40 bg-white"
                        : "border-amber-200/70 bg-white/80"
                    }`}
                  >
                    <p className="font-semibold text-slate-700">{pk.label}</p>
                    <p
                      className={`mt-0.5 font-bold ${
                        pk.status === "win"
                          ? "text-[#009E73]"
                          : pk.status === "loss"
                            ? "text-[#D55E00]"
                            : "text-slate-600"
                      }`}
                    >
                      {pk.status === "unavailable" || pk.homeProb === null
                        ? "Unavailable"
                        : pk.status === "tossup"
                          ? "Toss-up (50.0%)"
                          : `${pk.status === "win" ? "Picked Winner" : "Missed"} (${formatPct(
                              pk.homeProb > 0.5 ? pk.homeProb : 1 - pk.homeProb
                            )})`}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>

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
                setSelectedGameId(null);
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
              onChange={(e) => {
                setTeamAId(Number(e.target.value));
                setSelectedGameId(null);
              }}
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
                onClick={() => {
                  setCourt(c);
                  setSelectedGameId(null);
                }}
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
                setSelectedGameId(null);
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
              onChange={(e) => {
                setTeamBId(Number(e.target.value));
                setSelectedGameId(null);
              }}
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

          {/* "Why This System Picks Them" 20-Signal Attribution Table */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-800">
                  Why This System Picks Them — 20-Signal Attribution
                </h3>
                <span className="text-xs text-slate-500">
                  Grouped by Official (A), On-Court Stats (B), and Context &amp;
                  Intangibles (C)
                </span>
              </div>
              <div
                role="group"
                aria-label="Attribution signal filter"
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-[#FAFAF7] p-1"
              >
                <button
                  type="button"
                  onClick={() => setDriverFilter("active")}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                    driverFilter === "active"
                      ? "bg-[#0F172A] text-white"
                      : "text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  Top Drivers (Active Weight &gt; 0%)
                </button>
                <button
                  type="button"
                  onClick={() => setDriverFilter("all")}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                    driverFilter === "all"
                      ? "bg-[#0F172A] text-white"
                      : "text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  All 20 Signals
                </button>
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table
                data-testid="attribution-table"
                className="w-full min-w-[680px] text-left text-xs tabular-nums"
              >
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase">
                    <th className="py-2 pr-3 font-semibold">Group</th>
                    <th className="py-2 pr-3 font-semibold">Signal</th>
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
                  {attributionRows.map((row) => {
                    const grp = GROUP_BADGE[row.group];
                    return (
                      <tr key={row.id}>
                        <td className="py-2 pr-3">
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${grp.badgeClass}`}
                          >
                            {grp.label}
                          </span>
                        </td>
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
