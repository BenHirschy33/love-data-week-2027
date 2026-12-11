import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EChartsOption } from "echarts";
import {
  loadNotableGames,
  loadPurdueSpotlight,
  loadTeamSeasons,
  rankingLabData,
} from "../data/contracts";
import type {
  NotableGame,
  PurdueSpotlightContract,
  TeamSeasonRecord,
  ValuationLabel,
  WeightMap,
} from "../types/data";
import {
  applyBaselineToRankedPool,
  escapeHtml,
  formatPct,
  formatSigned,
  resolveCanonicalTeamName,
  type BaselineSystemId,
} from "../utils/analytics";
import {
  INGREDIENT_ORDER,
  presetWeightsToPercent,
  rankTeamsWithWeights,
  type RankedTeamEntry,
  type RankingMode,
} from "../utils/rankingEngine";
import { EChart } from "./EChart";
import { PurdueSpotlight } from "./PurdueSpotlight";

export interface MispricingExplorerProps {
  activeWeights?: WeightMap;
  purdueJumpSignal?: number;
  onPurdueJumpHandled?: () => void;
}

const DEFAULT_WEIGHTS: WeightMap = presetWeightsToPercent(
  rankingLabData.presets.regular_season.overall_all_in.weights
);

const VALUATION_COLORS: Record<ValuationLabel, string> = {
  undervalued: "#009E73",
  fairly_valued: "#0072B2",
  overvalued: "#D55E00",
  unranked: "#94A3B8",
};

function getValuationLabel(
  valuation: ValuationLabel,
  baselineShortLabel: string
): string {
  switch (valuation) {
    case "undervalued":
      return `Undervalued vs. ${baselineShortLabel}`;
    case "overvalued":
      return `Overvalued vs. ${baselineShortLabel}`;
    case "fairly_valued":
      return "Fairly Valued";
    case "unranked":
      return "Unranked";
  }
}

function formatPctOrDash(value: number | null): string {
  return value !== null ? formatPct(value) : "—";
}

const POOL_OPTIONS: { id: RankingMode; label: string }[] = [
  { id: "all_d1", label: "All D1 Teams" },
  { id: "ncaa_tournament", label: "NCAA Tournament Field" },
  { id: "ap_top25", label: "AP Top 25" },
];

const BASELINE_OPTIONS: { id: BaselineSystemId; label: string; shortLabel: string }[] = [
  { id: "ap_seed", label: "AP Poll / Seed", shortLabel: "AP / Seed" },
  { id: "net_wab", label: "NET / WAB", shortLabel: "NET / WAB" },
  { id: "ncaa_rpi", label: "NCAA RPI", shortLabel: "NCAA RPI" },
  { id: "elo", label: "Elo", shortLabel: "Elo" },
  { id: "win_pct", label: "Raw Win-Loss %", shortLabel: "Win-Loss %" },
];

const INGREDIENT_LABELS = new Map(
  rankingLabData.ingredients.map((ing) => [ing.key, ing.label])
);

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function MispricingExplorer({
  activeWeights,
  purdueJumpSignal,
  onPurdueJumpHandled,
}: MispricingExplorerProps = {}) {
  const effectiveWeights = activeWeights ?? DEFAULT_WEIGHTS;

  const [teams, setTeams] = useState<TeamSeasonRecord[]>([]);
  const [notableGames, setNotableGames] = useState<NotableGame[]>([]);
  const [purdueSpotlightData, setPurdueSpotlightData] =
    useState<PurdueSpotlightContract | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([loadTeamSeasons(), loadNotableGames(), loadPurdueSpotlight()])
      .then(([tsData, ngData, psData]) => {
        if (!active) return;
        setTeams(tsData.teams);
        setNotableGames(ngData.games);
        setPurdueSpotlightData(psData);
      })
      .catch(() => {
        // Error handled gracefully by empty state
      });
    return () => {
      active = false;
    };
  }, []);

  const availableSeasons = useMemo(() => {
    const set = new Set<number>();
    for (const t of teams) {
      set.add(t.season);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [teams]);

  const [season, setSeason] = useState<number | "all">(2026);
  const [pool, setPool] = useState<RankingMode>("all_d1");
  const [conference, setConference] = useState<string>("ALL");
  const [baseline, setBaseline] = useState<BaselineSystemId>("ap_seed");
  const [teamSearch, setTeamSearch] = useState<string>("");
  const [selectedTeamKey, setSelectedTeamKey] = useState<string | null>(null);

  const jumpToBigTen = useCallback(() => {
    setSeason(2026);
    setPool("all_d1");
    setConference("Big Ten");
    setTeamSearch("");
    setSelectedTeamKey(null);
  }, []);

  const jumpToPurdue = useCallback(() => {
    setSeason(2026);
    setPool("all_d1");
    setConference("Big Ten");
    setTeamSearch("");
    setSelectedTeamKey("2026-2509");
  }, []);

  const prevJumpSignalRef = useRef<number>(0);
  useEffect(() => {
    if (
      purdueJumpSignal !== undefined &&
      purdueJumpSignal > 0 &&
      purdueJumpSignal !== prevJumpSignalRef.current
    ) {
      jumpToPurdue();
      onPurdueJumpHandled?.();
    }
    prevJumpSignalRef.current = purdueJumpSignal ?? 0;
  }, [purdueJumpSignal, jumpToPurdue, onPurdueJumpHandled]);

  const handleSeasonChange = (val: string) => {
    setSeason(val === "all" ? "all" : Number(val));
  };

  // Level 1: Teams in active Season (or all seasons), ranked dynamically by activeWeights + pool + baseline
  const teamsInSeason = useMemo(
    () => (season === "all" ? teams : teams.filter((t) => t.season === season)),
    [teams, season]
  );

  const rankedPool: RankedTeamEntry[] = useMemo(() => {
    const baseRanked = rankTeamsWithWeights(
      teamsInSeason,
      effectiveWeights,
      pool
    );
    return applyBaselineToRankedPool(baseRanked, baseline, pool);
  }, [teamsInSeason, effectiveWeights, pool, baseline]);

  // Level 2: Conferences present in the active Season + Pool
  const conferences = useMemo(() => {
    const set = new Set<string>();
    for (const entry of rankedPool) {
      if (entry.team.conference) set.add(entry.team.conference);
    }
    return ["ALL", ...Array.from(set).sort()];
  }, [rankedPool]);

  const activeConference = useMemo(
    () => (conferences.includes(conference) ? conference : "ALL"),
    [conferences, conference]
  );

  // Level 3: Eligible teams matching Season + Pool + Conference + Search, sorted by customRank
  const eligibleTeams: RankedTeamEntry[] = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    const list = rankedPool.filter((e) => {
      if (activeConference !== "ALL" && e.team.conference !== activeConference) {
        return false;
      }
      if (
        q.length > 0 &&
        !e.team.team_name.toLowerCase().includes(q) &&
        !(e.team.abbreviation ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) => a.customRank - b.customRank || b.team.season - a.team.season);
  }, [rankedPool, activeConference, teamSearch]);

  const selectedEntry: RankedTeamEntry | null = useMemo(() => {
    if (!selectedTeamKey) return null;
    return (
      eligibleTeams.find(
        (e) => `${e.team.season}-${e.team.team_id}` === selectedTeamKey
      ) ?? null
    );
  }, [eligibleTeams, selectedTeamKey]);

  const selectedOptionValue = selectedEntry
    ? `${selectedEntry.team.season}-${selectedEntry.team.team_id}`
    : "";

  // Conference Mispricing Summary when a specific conference is selected
  const conferenceSummary = useMemo(() => {
    if (activeConference === "ALL" || eligibleTeams.length === 0) {
      return null;
    }
    let undervalued = 0;
    let overvalued = 0;
    let fairlyValued = 0;
    let adjOSum = 0;
    let adjDSum = 0;
    let returningSum = 0;
    let returningCount = 0;
    let transferSum = 0;
    let transferCount = 0;
    const customRanks: number[] = [];
    const baselineRanks: number[] = [];

    for (const entry of eligibleTeams) {
      if (entry.valuation === "undervalued") undervalued += 1;
      else if (entry.valuation === "overvalued") overvalued += 1;
      else fairlyValued += 1;

      customRanks.push(entry.customRank);
      baselineRanks.push(entry.baselineRank);
      adjOSum += entry.team.adj_o;
      adjDSum += entry.team.adj_d;
      if (entry.team.returning_pts_share !== null) {
        returningSum += entry.team.returning_pts_share;
        returningCount += 1;
      }
      if (entry.team.transfer_pts_share !== null) {
        transferSum += entry.team.transfer_pts_share;
        transferCount += 1;
      }
    }

    const n = eligibleTeams.length;
    return {
      conference: activeConference,
      nTeams: n,
      undervalued,
      overvalued,
      fairlyValued,
      medianCustomRank: computeMedian(customRanks),
      medianBaselineRank: computeMedian(baselineRanks),
      avgAdjO: adjOSum / n,
      avgAdjD: adjDSum / n,
      avgReturningShare: returningCount > 0 ? returningSum / returningCount : null,
      avgTransferShare: transferCount > 0 ? transferSum / transferCount : null,
    };
  }, [activeConference, eligibleTeams]);

  const teamMatchups = useMemo(() => {
    if (!selectedEntry) return [];
    const t = selectedEntry.team;
    return notableGames.filter(
      (m) =>
        m.season === t.season &&
        (resolveCanonicalTeamName(m.home_team) === t.team_name ||
          resolveCanonicalTeamName(m.away_team) === t.team_name)
    );
  }, [selectedEntry, notableGames]);

  const filteredMatchups = useMemo(() => {
    const eligibleNames = new Set(eligibleTeams.map((e) => e.team.team_name));
    const requireEligibleMatch =
      pool !== "all_d1" ||
      activeConference !== "ALL" ||
      teamSearch.trim().length > 0;
    return notableGames
      .filter((m) => {
        if (season !== "all" && m.season !== season) return false;
        if (pool === "ncaa_tournament" && !m.is_ncaa_tournament) return false;
        if (pool === "ap_top25" && m.is_ncaa_tournament) return false;
        if (
          requireEligibleMatch &&
          !eligibleNames.has(resolveCanonicalTeamName(m.home_team)) &&
          !eligibleNames.has(resolveCanonicalTeamName(m.away_team))
        ) {
          return false;
        }
        return true;
      })
      .slice(0, 12);
  }, [season, pool, activeConference, teamSearch, eligibleTeams, notableGames]);

  const activeBaselineShort =
    BASELINE_OPTIONS.find((b) => b.id === baseline)?.shortLabel ?? baseline;

  const scatterOption: EChartsOption = useMemo(() => {
    const seriesByValuation: ValuationLabel[] = [
      "undervalued",
      "fairly_valued",
      "overvalued",
      "unranked",
    ];

    const baseSeries = seriesByValuation.map((val) => ({
      name: getValuationLabel(val, activeBaselineShort),
      type: "scatter" as const,
      symbolSize: pool === "all_d1" && activeConference === "ALL" ? 7 : 11,
      itemStyle: {
        color: VALUATION_COLORS[val],
        opacity: pool === "all_d1" && activeConference === "ALL" ? 0.68 : 0.88,
        borderColor: "#FFFFFF",
        borderWidth: 1,
      },
      data: eligibleTeams
        .filter((e) => e.valuation === val)
        .map((entry) => ({
          value: [entry.baselineRank, entry.team.adj_em],
          entry,
        })),
    }));

    const highlightSeries = selectedEntry
      ? [
          {
            name: "Selected Team",
            type: "scatter" as const,
            symbolSize: 18,
            z: 10,
            itemStyle: {
              color: "#9D824A",
              borderColor: "#18181B",
              borderWidth: 2.5,
              opacity: 1,
            },
            data: [
              {
                value: [
                  selectedEntry.baselineRank,
                  selectedEntry.team.adj_em,
                ],
                entry: selectedEntry,
              },
            ],
          },
        ]
      : [];

    return {
      grid: { top: 48, right: 24, bottom: 56, left: 64 },
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: "#FFFFFF",
        borderColor: "#CBD5E1",
        textStyle: { color: "#0F172A", fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as {
            data?: { entry?: RankedTeamEntry };
          };
          const e = p.data?.entry;
          if (!e) return "";
          const t = e.team;
          return [
            `<strong>${escapeHtml(t.team_name)} (${t.season})</strong>`,
            `Conference: ${escapeHtml(t.conference ?? "Unlisted")} (${t.wins}-${t.losses})`,
            `Custom Rank: #${e.customRank} (Score ${e.compositeScore.toFixed(1)})`,
            `Baseline Rank: #${e.baselineRank}`,
            `Mispricing Gap: ${formatSigned(e.mispricingGap, 0)} spots`,
            `Pre-Game AdjEM: ${formatSigned(t.adj_em)} pts/100 (#${t.adj_em_rank})`,
          ].join("<br/>");
        },
      },
      legend: {
        top: 6,
        left: "center",
        type: "scroll",
        textStyle: { color: "#334155", fontSize: 12 },
      },
      xAxis: {
        type: "value",
        name: "Baseline Rank Expectation (1 = Highest Ranked)",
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
      series: [...baseSeries, ...highlightSeries],
    };
  }, [eligibleTeams, selectedEntry, pool, activeConference, activeBaselineShort]);

  const handleScatterClick = (params: unknown) => {
    const p = params as { data?: { entry?: RankedTeamEntry } };
    if (p.data?.entry) {
      const t = p.data.entry.team;
      setSelectedTeamKey(`${t.season}-${t.team_id}`);
    }
  };

  const showPurdueSpotlight =
    activeConference === "Big Ten" ||
    selectedEntry?.team.team_name === "Purdue Boilermakers";

  return (
    <section
      id="mispricing-explorer"
      data-testid="mispricing-explorer-section"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#C28E0E]">
            Tab 3 · National → Conference → Team Drill-Down
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            All-D1 Conference-to-Team Mispricing Explorer
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Drill down from Season &amp; Pool to Conference and Eligible Team.
            Custom ranks update live from your Lab weights. Sample shown:{" "}
            <span
              data-testid="explorer-sample-count"
              className="font-semibold text-slate-900 tabular-nums"
            >
              n = {eligibleTeams.length}
            </span>{" "}
            teams{purdueSpotlightData ? ` · ${purdueSpotlightData.seasons.length}-season Big Ten benchmark ready` : ""}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="big-ten-quick-fill"
            onClick={jumpToBigTen}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-[#0072B2] bg-sky-50 px-3.5 py-2 text-xs font-semibold text-[#0072B2] shadow-xs transition hover:bg-sky-100"
          >
            Big Ten
          </button>
          <button
            type="button"
            data-testid="purdue-quick-fill"
            onClick={jumpToPurdue}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-[#9D824A] bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-[#CFB991] shadow-xs transition hover:bg-[#27272A]"
          >
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 rounded-full bg-[#CFB991]"
            />
            Purdue
          </button>
        </div>
      </div>

      {/* Top-Down Drill-Down Controls: Level 1 -> Level 2 -> Level 3 + Compare Against */}
      <div className="mt-5 space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Level 1A: Season */}
          <div>
            <label
              htmlFor="explorer-season"
              className="block text-xs font-semibold text-slate-600 uppercase"
            >
              1. Season (2017–2026)
            </label>
            <select
              id="explorer-season"
              value={String(season)}
              onChange={(e) => handleSeasonChange(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
            >
              <option value="all">All Seasons (2017–2026)</option>
              {availableSeasons.map((yr) => (
                <option key={yr} value={String(yr)}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          {/* Level 1B: Pool */}
          <div>
            <span className="block text-xs font-semibold text-slate-600 uppercase">
              1. Team Pool
            </span>
            <div className="mt-1 grid grid-cols-3 gap-1 rounded-md border border-slate-300 bg-[#FAFAF7] p-1">
              {POOL_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPool(opt.id)}
                  className={`rounded px-2 py-1.5 text-[11px] font-semibold transition ${
                    pool === opt.id
                      ? "bg-[#0072B2] text-white"
                      : "text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Level 2: Conference */}
          <div>
            <label
              htmlFor="explorer-conference"
              className="block text-xs font-semibold text-slate-600 uppercase"
            >
              2. Conference
            </label>
            <select
              id="explorer-conference"
              value={activeConference}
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

          {/* Level 3: Searchable Eligible Team Selector */}
          <div>
            <label
              htmlFor="explorer-team"
              className="block text-xs font-semibold text-slate-600 uppercase"
            >
              3. Eligible Team ({eligibleTeams.length})
            </label>
            <input
              id="explorer-team-search"
              type="search"
              value={teamSearch}
              onChange={(e) => setTeamSearch(e.target.value)}
              placeholder="Search team name..."
              aria-label="Search eligible team"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400"
            />
            <select
              id="explorer-team"
              value={selectedOptionValue}
              onChange={(e) => setSelectedTeamKey(e.target.value || null)}
              disabled={eligibleTeams.length === 0}
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-1.5 text-sm text-slate-900"
            >
              {eligibleTeams.length === 0 ? (
                <option value="">No eligible teams</option>
              ) : (
                <>
                  <option value="">All Teams (no team selected)</option>
                  {eligibleTeams.map((entry) => {
                    const key = `${entry.team.season}-${entry.team.team_id}`;
                    return (
                      <option key={key} value={key}>
                        {season === "all" ? `(${entry.team.season}) ` : ""}
                        {entry.team.team_name} ({entry.team.wins}-
                        {entry.team.losses}
                        ) — Custom #{entry.customRank} vs. Baseline #
                        {entry.baselineRank}
                      </option>
                    );
                  })}
                </>
              )}
            </select>
          </div>
        </div>

        {/* Compare Against Baseline Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-semibold text-slate-600 uppercase">
            Compare Against Baseline:
          </span>
          <div
            role="group"
            aria-label="Compare Against Baseline"
            className="flex flex-wrap gap-1.5"
          >
            {BASELINE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBaseline(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  baseline === opt.id
                    ? "bg-[#0F172A] text-white"
                    : "border border-slate-200 bg-[#FAFAF7] text-slate-700 hover:bg-slate-200"
                }`}
              >
                <span className="hidden sm:inline">{opt.label}</span>
                <span className="sm:hidden">{opt.shortLabel}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Level 2 Output: Conference Mispricing Summary Card */}
      {conferenceSummary && (
        <div
          data-testid="conference-mispricing-summary"
          className="mt-4 rounded-lg border border-slate-200 bg-white p-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              {conferenceSummary.conference} Mispricing Summary (
              {season === "all" ? "2017–2026" : season})
            </h3>
            <span className="text-xs text-slate-600 tabular-nums">
              {conferenceSummary.nTeams} teams in pool ·{" "}
              <span className="font-semibold text-[#009E73]">
                {conferenceSummary.undervalued} undervalued
              </span>{" "}
              vs.{" "}
              <span className="font-semibold text-[#D55E00]">
                {conferenceSummary.overvalued} overvalued
              </span>{" "}
              ({conferenceSummary.fairlyValued} fairly valued)
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs tabular-nums sm:grid-cols-4">
            <div className="rounded bg-[#FAFAF7] p-2.5">
              <dt className="text-slate-500">Median Custom vs. Baseline</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                #{conferenceSummary.medianCustomRank} vs. #
                {conferenceSummary.medianBaselineRank}
              </dd>
            </div>
            <div className="rounded bg-[#FAFAF7] p-2.5">
              <dt className="text-slate-500">Avg Offense / Defense</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {conferenceSummary.avgAdjO.toFixed(1)} AdjO /{" "}
                {conferenceSummary.avgAdjD.toFixed(1)} AdjD
              </dd>
            </div>
            <div className="rounded bg-[#FAFAF7] p-2.5">
              <dt className="text-slate-500">Avg Homegrown Returning %</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {formatPctOrDash(conferenceSummary.avgReturningShare)}
              </dd>
            </div>
            <div className="rounded bg-[#FAFAF7] p-2.5">
              <dt className="text-slate-500">Avg Transfer Share %</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {formatPctOrDash(conferenceSummary.avgTransferShare)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Main Chart + Team Mispricing & 20-Ingredient Profile */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              Baseline Expectation vs. Pre-Game SOS Efficiency
            </h3>
            <span className="text-xs text-slate-500">
              Click any point to inspect roster &amp; 20-ingredient profile
            </span>
          </div>
          <EChart
            option={scatterOption}
            heightClass="h-80 sm:h-96"
            ariaLabel="Scatter plot of Baseline Rank Expectation versus Pre-Game Adjusted Efficiency Margin"
            onPointClick={handleScatterClick}
          />
        </div>

        {/* Team Mispricing & 20-Ingredient Profile */}
        <div
          data-testid="team-mispricing-profile"
          className="rounded-lg border border-slate-200 bg-white p-4"
        >
          <h3 className="text-sm font-semibold text-slate-800">
            Team Mispricing &amp; 20-Ingredient Profile
          </h3>
          {selectedEntry ? (
            <div className="mt-3 space-y-3">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <p className="text-lg font-bold text-slate-900">
                    {selectedEntry.team.team_name}
                  </p>
                  <p className="text-xs text-slate-600">
                    {selectedEntry.team.season} ·{" "}
                    {selectedEntry.team.conference ?? "Unlisted"} ·{" "}
                    <span className="tabular-nums">
                      {selectedEntry.team.wins}-{selectedEntry.team.losses}
                    </span>
                  </p>
                </div>
                <span
                  className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white"
                  style={{
                    backgroundColor: VALUATION_COLORS[selectedEntry.valuation],
                  }}
                >
                  {selectedEntry.valuation.replace("_", " ")}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Custom Rank (Score)</dt>
                  <dd className="mt-0.5 text-sm font-bold text-slate-900">
                    #{selectedEntry.customRank} (
                    {selectedEntry.compositeScore.toFixed(1)})
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Baseline Rank (Gap)</dt>
                  <dd className="mt-0.5 text-sm font-bold text-slate-900">
                    #{selectedEntry.baselineRank} (
                    {formatSigned(selectedEntry.mispricingGap, 0)})
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">Pre-Game AdjEM</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {formatSigned(selectedEntry.team.adj_em)} (#
                    {selectedEntry.team.adj_em_rank})
                  </dd>
                </div>
                <div className="rounded bg-[#FAFAF7] p-2">
                  <dt className="text-slate-500">AdjO / AdjD · SOS</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {selectedEntry.team.adj_o.toFixed(1)} /{" "}
                    {selectedEntry.team.adj_d.toFixed(1)} ·{" "}
                    {formatSigned(selectedEntry.team.sos)}
                  </dd>
                </div>
              </dl>

              {/* Roster & Scoring Shares */}
              <div>
                <p className="text-xs font-semibold text-slate-700 uppercase">
                  Roster Continuity &amp; Usage Shares
                </p>
                <dl className="mt-1.5 grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-3">
                  <div className="rounded bg-[#FAFAF7] p-2">
                    <dt className="text-slate-500">Returning</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {formatPctOrDash(selectedEntry.team.returning_pts_share)}
                    </dd>
                  </div>
                  <div className="rounded bg-[#FAFAF7] p-2">
                    <dt className="text-slate-500">Transfer</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {formatPctOrDash(selectedEntry.team.transfer_pts_share)}
                    </dd>
                  </div>
                  <div className="rounded bg-[#FAFAF7] p-2">
                    <dt className="text-slate-500">Newcomer</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {formatPctOrDash(selectedEntry.team.newcomer_pts_share ?? null)}
                    </dd>
                  </div>
                  <div className="rounded bg-[#FAFAF7] p-2">
                    <dt className="text-slate-500">Bench Share</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {formatPctOrDash(selectedEntry.team.bench_points_share)}
                    </dd>
                  </div>
                  <div className="rounded bg-[#FAFAF7] p-2 sm:col-span-2">
                    <dt className="text-slate-500">Top-1 Scorer Share</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {formatPctOrDash(selectedEntry.team.top1_scoring_share)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* 20-Ingredient Percentiles */}
              <div>
                <p className="text-xs font-semibold text-slate-700 uppercase">
                  20-Ingredient Percentiles (0–100)
                </p>
                <div className="mt-1.5 max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {INGREDIENT_ORDER.map((id) => {
                    const pct =
                      selectedEntry.team.ingredient_percentiles?.[id] ?? 50;
                    const label = INGREDIENT_LABELS.get(id) ?? id;
                    return (
                      <div key={id} className="text-[11px] tabular-nums">
                        <div className="flex justify-between text-slate-700">
                          <span>{label}</span>
                          <span className="font-semibold text-slate-900">
                            {pct.toFixed(0)}
                          </span>
                        </div>
                        <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#0072B2]"
                            style={{
                              width: `${Math.max(0, Math.min(100, pct))}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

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
          ) : eligibleTeams.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">
              No teams match the current filters.
            </p>
          ) : (
            <div
              data-testid="team-profile-empty-state"
              className="mt-4 rounded-md border border-dashed border-slate-300 bg-[#FAFAF7] p-4 text-sm text-slate-600"
            >
              <p className="font-semibold text-slate-800">No team selected</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Select a team from the{" "}
                <span className="font-medium text-slate-800">
                  Eligible Team
                </span>{" "}
                dropdown, click any point on the scatter plot, or click a row in
                the mispricing table below to inspect its 20-ingredient profile.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Mispricing Table (Top 12 by Custom Rank in current filter) */}
      <div className="mt-5 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-800">
            Mispricing Breakdown vs.{" "}
            {BASELINE_OPTIONS.find((b) => b.id === baseline)?.label ?? baseline}
          </h3>
          <span className="text-xs text-slate-500">
            Showing top {Math.min(12, eligibleTeams.length)} of{" "}
            {eligibleTeams.length} teams · Click a row to inspect
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table
            data-testid="explorer-mispricing-table"
            className="w-full min-w-[600px] text-left text-xs"
          >
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase">
                <th className="py-2 pr-3 font-semibold">Team</th>
                <th className="py-2 pr-3 font-semibold">Conf</th>
                <th className="py-2 pr-3 font-semibold tabular-nums">Custom #</th>
                <th className="py-2 pr-3 font-semibold tabular-nums">
                  Baseline #
                </th>
                <th className="py-2 pr-3 font-semibold tabular-nums">
                  Mispricing Gap
                </th>
                <th className="py-2 font-semibold">Valuation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {eligibleTeams.slice(0, 12).map((entry) => {
                const key = `${entry.team.season}-${entry.team.team_id}`;
                const isSelected = key === selectedOptionValue;
                return (
                  <tr
                    key={key}
                    onClick={() => setSelectedTeamKey(key)}
                    className={`cursor-pointer ${
                      isSelected ? "bg-amber-50/70" : "hover:bg-[#FAFAF7]"
                    }`}
                  >
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {season === "all" ? `(${entry.team.season}) ` : ""}
                      {entry.team.team_name} ({entry.team.wins}-
                      {entry.team.losses})
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {entry.team.conference ?? "—"}
                    </td>
                    <td className="py-2 pr-3 font-semibold text-slate-900 tabular-nums">
                      #{entry.customRank}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 tabular-nums">
                      #{entry.baselineRank}
                    </td>
                    <td className="py-2 pr-3 font-semibold tabular-nums">
                      <span
                        className={
                          entry.mispricingGap >= 5
                            ? "text-[#009E73]"
                            : entry.mispricingGap <= -5
                              ? "text-[#D55E00]"
                              : "text-slate-700"
                        }
                      >
                        {formatSigned(entry.mispricingGap, 0)}
                      </span>
                    </td>
                    <td className="py-2">
                      <span
                        className="inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
                        style={{
                          backgroundColor: VALUATION_COLORS[entry.valuation],
                        }}
                      >
                        {entry.valuation.replace("_", " ")}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline 10-Season Purdue & Big Ten Spotlight when Big Ten / Purdue is selected */}
      {showPurdueSpotlight && <PurdueSpotlight embedded />}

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
                <th className="py-2 pr-3 font-semibold">
                  Matchup (Away @ Home)
                </th>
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
              {filteredMatchups.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-4 text-center text-xs text-slate-500"
                  >
                    No logged AP/Tournament upset matchups for this filter.
                  </td>
                </tr>
              ) : (
                filteredMatchups.map((m) => (
                  <tr
                    key={m.game_id}
                    onClick={() => {
                      const homeCanonical = resolveCanonicalTeamName(m.home_team);
                      const awayCanonical = resolveCanonicalTeamName(m.away_team);
                      const match = eligibleTeams.find(
                        (e) =>
                          e.team.season === m.season &&
                          (e.team.team_name === homeCanonical ||
                            e.team.team_name === awayCanonical)
                      );
                      if (match) {
                        setSelectedTeamKey(
                          `${match.team.season}-${match.team.team_id}`
                        );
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
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
