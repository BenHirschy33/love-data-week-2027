import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { rankingLabData, summaryDiagnosticsData } from "../data/contracts";
import type {
  IngredientGroup,
  IngredientId,
  IngredientMeta,
  RankingContextId,
  WeightMap,
} from "../types/data";
import { escapeHtml, formatPct } from "../utils/analytics";
import { evaluateBracketTrees } from "../utils/bracketScoring";
import {
  GROUP_INGREDIENT_IDS,
  computeGroupTotals,
  evaluateContextWeights,
  presetWeightsToPercent,
  rebalanceWeightsTo100,
  soloWeightMap,
} from "../utils/rankingEngine";
import { EChart } from "./EChart";

export interface RankingLabProps {
  weights?: WeightMap;
  activePresetId?: string | null;
  onChangeWeights?: (
    next: WeightMap,
    presetId: string | null,
    label?: string
  ) => void;
}

const CONTEXT_OPTIONS: {
  id: RankingContextId;
  label: string;
  subtitle: string;
  optimalPresetId: string;
}[] = [
  {
    id: "full_season",
    label: "Full Season (Reg + Tourneys)",
    subtitle: "2024–2026 Regular Season AP-Ranked + Tourneys (n=2,909)",
    optimalPresetId: "overall_all_in",
  },
  {
    id: "regular_season",
    label: "Regular Season (AP-Ranked)",
    subtitle: "2024–2026 AP-Ranked Regular Season (n=1,906)",
    optimalPresetId: "overall_all_in",
  },
  {
    id: "conference_tournaments",
    label: "Conference Tournaments",
    subtitle: "2024–2026 Neutral-Site Conf Tourneys (n=802)",
    optimalPresetId: "overall_all_in",
  },
  {
    id: "march_madness",
    label: "March Madness",
    subtitle: "2018–2026 NCAA Tournaments (n=524, 8 Brackets)",
    optimalPresetId: "best_bracket_score",
  },
];

const GROUP_META: {
  id: IngredientGroup;
  title: string;
  badgeClass: string;
  accentClass: string;
}[] = [
  {
    id: "official",
    title: "Group A: Official Rankings (4)",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
    accentClass: "accent-[#0072B2]",
  },
  {
    id: "stats",
    title: "Group B: On-Court Stats (6)",
    badgeClass: "bg-amber-50 text-amber-900 border-amber-200",
    accentClass: "accent-[#C28E0E]",
  },
  {
    id: "intangibles",
    title: "Group C: Context & Intangibles (10)",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    accentClass: "accent-[#009E73]",
  },
];

const PRESET_ORDER_BY_CONTEXT: Record<RankingContextId, string[]> = {
  regular_season: [
    "overall_all_in",
    "official_only",
    "stats_only",
    "intangibles_only",
    "equal_weights",
  ],
  conference_tournaments: [
    "overall_all_in",
    "official_only",
    "stats_only",
    "intangibles_only",
    "equal_weights",
  ],
  march_madness: [
    "best_bracket_score",
    "champion_predictor",
    "overall_all_in",
    "official_only",
    "stats_only",
    "intangibles_only",
    "equal_weights",
  ],
  full_season: [
    "overall_all_in",
    "official_only",
    "stats_only",
    "intangibles_only",
    "equal_weights",
  ],
};

const DEFAULT_CONTEXT: RankingContextId = "full_season";
const DEFAULT_PRESET_CONTEXT: Exclude<RankingContextId, "full_season"> =
  "regular_season";
const DEFAULT_PRESET_ID = "overall_all_in";

export function RankingLab({
  weights,
  activePresetId,
  onChangeWeights,
}: RankingLabProps) {
  const defaultWeights = presetWeightsToPercent(
    rankingLabData.presets[DEFAULT_PRESET_CONTEXT][DEFAULT_PRESET_ID].weights
  );

  const [internalWeights, setInternalWeights] =
    useState<WeightMap>(defaultWeights);
  const [internalPresetId, setInternalPresetId] = useState<string | null>(
    DEFAULT_PRESET_ID
  );
  const [locked, setLocked] = useState<Set<IngredientId>>(() => new Set());
  const [contextId, setContextId] =
    useState<RankingContextId>(DEFAULT_CONTEXT);
  const [confSortBy, setConfSortBy] = useState<"accuracy" | "n_games">(
    "accuracy"
  );

  const activeWeights = weights ?? internalWeights;
  const currentPresetId =
    activePresetId !== undefined ? activePresetId : internalPresetId;

  const applyWeights = (
    next: WeightMap,
    presetId: string | null,
    label?: string
  ) => {
    if (weights === undefined) {
      setInternalWeights(next);
    }
    if (activePresetId === undefined) {
      setInternalPresetId(presetId);
    }
    onChangeWeights?.(next, presetId, label);
  };

  const ingredientMap = useMemo(() => {
    const map = new Map<IngredientId, IngredientMeta>();
    for (const item of rankingLabData.ingredients) {
      map.set(item.key, item);
    }
    return map;
  }, []);

  const groupTotals = useMemo(
    () => computeGroupTotals(activeWeights),
    [activeWeights]
  );

  const totalPct = useMemo(
    () =>
      Object.values(activeWeights).reduce((sum, val) => sum + (val ?? 0), 0),
    [activeWeights]
  );

  const selectedContext = useMemo(
    () =>
      CONTEXT_OPTIONS.find((c) => c.id === contextId) ?? CONTEXT_OPTIONS[0],
    [contextId]
  );

  const { logit_scale: logitScale, hca_coef: hcaCoef } =
    rankingLabData.calibration;

  const activeEval = useMemo(
    () =>
      evaluateContextWeights(
        rankingLabData.eval_games,
        activeWeights,
        contextId,
        logitScale,
        hcaCoef
      ),
    [activeWeights, contextId, logitScale, hcaCoef]
  );

  const bracketEval = useMemo(() => {
    if (contextId !== "march_madness") return null;
    return evaluateBracketTrees(
      rankingLabData.bracket_trees,
      activeWeights,
      logitScale
    );
  }, [contextId, activeWeights, logitScale]);

  const presetContextId =
    contextId === "full_season" ? "regular_season" : contextId;
  const contextPresets = rankingLabData.presets[presetContextId];
  const presetOrder = PRESET_ORDER_BY_CONTEXT[contextId];

  const comparisonChartOption = useMemo<EChartsOption>(() => {
    const games = rankingLabData.eval_games;
    const optPreset = contextPresets[selectedContext.optimalPresetId];
    const optEval = optPreset
      ? evaluateContextWeights(
          games,
          presetWeightsToPercent(optPreset.weights),
          contextId,
          logitScale,
          hcaCoef
        )
      : null;
    const apEval = evaluateContextWeights(
      games,
      soloWeightMap("ap_seed_prior"),
      contextId,
      logitScale,
      hcaCoef
    );

    const rows = [
      {
        label: "Your Active Recipe",
        value: Number(((activeEval.accuracy ?? 0) * 100).toFixed(1)),
        color: "#C28E0E",
      },
      ...(optEval
        ? [
            {
              label: optPreset.label,
              value: Number(((optEval.accuracy ?? 0) * 100).toFixed(1)),
              color: "#009E73",
            },
          ]
        : []),
      {
        label: "AP / Seed Baseline (100%)",
        value: Number(((apEval.accuracy ?? 0) * 100).toFixed(1)),
        color: "#0072B2",
      },
    ];

    if (
      contextId === "march_madness" &&
      summaryDiagnosticsData.barttorvik_reference.available
    ) {
      rows.push({
        label: "BartTorvik Season-End",
        value: Number(
          (
            summaryDiagnosticsData.barttorvik_reference
              .ncaa_tournament_snapshot_eval.accuracy * 100
          ).toFixed(1)
        ),
        color: "#64748B",
      });
    }

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const p = arr[0] as { name?: string; value?: number } | undefined;
          return `${escapeHtml(p?.name ?? "")}: <strong>${p?.value ?? 0}%</strong> accuracy`;
        },
      },
      grid: { left: 165, right: 32, top: 12, bottom: 28 },
      xAxis: {
        type: "value",
        min: 50,
        max: 95,
        axisLabel: { formatter: "{value}%", fontSize: 11 },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: rows.map((r) => r.label),
        axisLabel: { fontSize: 11, color: "#0F172A" },
      },
      series: [
        {
          type: "bar",
          data: rows.map((r) => ({
            value: r.value,
            itemStyle: { color: r.color, borderRadius: [0, 4, 4, 0] },
          })),
          barMaxWidth: 22,
          label: {
            show: true,
            position: "right",
            formatter: "{c}%",
            fontSize: 11,
            fontWeight: "bold",
          },
        },
      ],
    };
  }, [
    activeEval.accuracy,
    contextId,
    contextPresets,
    hcaCoef,
    logitScale,
    selectedContext.optimalPresetId,
  ]);

  const sortedConfBreakdown = useMemo(() => {
    return [...rankingLabData.conf_tourney_breakdown].sort((a, b) =>
      confSortBy === "accuracy"
        ? b.accuracy - a.accuracy || b.n_games - a.n_games
        : b.n_games - a.n_games || b.accuracy - a.accuracy
    );
  }, [confSortBy]);

  const handleSliderChange = (id: IngredientId, nextPct: number) => {
    const next = rebalanceWeightsTo100(activeWeights, id, nextPct, locked);
    applyWeights(next, null, "Custom Recipe");
  };

  const handleToggleLock = (id: IngredientId) => {
    setLocked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSolo = (id: IngredientId) => {
    const meta = ingredientMap.get(id);
    setLocked(new Set());
    applyWeights(soloWeightMap(id), null, `Solo: ${meta?.label ?? id}`);
  };

  const handlePresetClick = (presetId: string) => {
    const preset = contextPresets[presetId];
    if (!preset) return;
    setLocked(new Set());
    applyWeights(
      presetWeightsToPercent(preset.weights),
      presetId,
      preset.label
    );
  };

  const handleContextChange = (nextContextId: RankingContextId) => {
    setContextId(nextContextId);
    if (currentPresetId !== null) {
      applyWeights(activeWeights, null, "Custom Recipe");
    }
  };

  const handleReset = () => {
    setLocked(new Set());
    const opt = contextPresets[selectedContext.optimalPresetId];
    if (opt) {
      applyWeights(
        presetWeightsToPercent(opt.weights),
        selectedContext.optimalPresetId,
        opt.label
      );
    }
  };

  return (
    <section
      id="ranking-lab"
      aria-labelledby="ranking-lab-heading"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#C28E0E]">
            Tab 2 · 20-Ingredient Recipe Lab
          </p>
          <h2
            id="ranking-lab-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
          >
            Interactive Ranking &amp; Bracket Lab
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Tune all 20 pre-game ingredients across Official Rankings, On-Court
            Stats, and Context &amp; Intangibles. Weights always sum to{" "}
            <span className="font-mono font-semibold text-slate-900">
              {totalPct.toFixed(1)}%
            </span>
            .
          </p>
        </div>

        {/* Context Switcher */}
        <div
          role="group"
          aria-label="Evaluation context"
          className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1"
        >
          {CONTEXT_OPTIONS.map((ctx) => {
            const active = ctx.id === contextId;
            return (
              <button
                key={ctx.id}
                type="button"
                onClick={() => handleContextChange(ctx.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {ctx.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Presets Row */}
      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <span className="mr-1 text-xs font-semibold text-slate-500">
          Presets ({selectedContext.label}):
        </span>
        {presetOrder.map((pid) => {
          const preset = contextPresets[pid];
          if (!preset) return null;
          const isActive = currentPresetId === pid;
          return (
            <button
              key={pid}
              type="button"
              title={preset.description}
              onClick={() => handlePresetClick(pid)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                isActive
                  ? "bg-[#C28E0E] text-white shadow-sm"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={handleReset}
          className="ml-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Reset to Optimal
        </button>
      </div>

      {/* Goal Scoreboard + Live Comparison Chart */}
      <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Goal Scoreboard · {selectedContext.subtitle}
            </h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
              n={activeEval.nGames.toLocaleString()}
            </span>
          </div>

          <dl className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <dt className="text-[11px] font-semibold text-slate-500">
                Win Accuracy
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-slate-900">
                {activeEval.accuracy !== null
                  ? formatPct(activeEval.accuracy, 1)
                  : "—"}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <dt className="text-[11px] font-semibold text-slate-500">
                Disagreement Win Rate
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-[#009E73]">
                {activeEval.disagreementWinRate !== null
                  ? formatPct(activeEval.disagreementWinRate, 1)
                  : "—"}
              </dd>
              <dd className="mt-0.5 text-[10px] text-slate-500">
                {activeEval.nDisagreements} picks vs. AP
              </dd>
            </div>
            <div
              className="rounded-lg border border-slate-100 bg-slate-50 p-3"
              title="Probability Error (Brier score) measures how close pre-game win probabilities are to actual outcomes. Lower is better (0.00 = perfect confidence, 0.25 = coin flip)."
            >
              <dt className="cursor-help border-b border-dotted border-slate-400 text-[11px] font-semibold text-slate-500">
                Probability Error
              </dt>
              <dd className="mt-1 font-mono text-xl font-bold text-slate-900">
                {activeEval.confidenceError !== null
                  ? activeEval.confidenceError.toFixed(4)
                  : "—"}
              </dd>
            </div>
          </dl>

          {/* March Madness Live Exact Tree DP Bracket Scoreboard */}
          {bracketEval && (
            <div
              data-testid="bracket-scoreboard"
              className="mt-4 rounded-xl border border-amber-200 bg-[#FFFBEB] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#C28E0E]">
                  Live Exact Bracket Score (n={bracketEval.nTournaments}{" "}
                  Tournaments)
                </span>
                <span className="font-mono text-[11px] text-amber-900">
                  Max 1,920 pts
                </span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-3">
                <div>
                  <p className="text-[11px] text-slate-600">
                    Modal Bracket Score
                  </p>
                  <p className="font-mono text-lg font-bold text-slate-900">
                    {bracketEval.avgBracketScore.toFixed(0)} / 1,920
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-600">
                    Expected Bracket Pts
                  </p>
                  <p className="font-mono text-lg font-bold text-slate-900">
                    {bracketEval.expectedBracketPoints.toFixed(1)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-600">
                    Champion Hit Rate
                  </p>
                  <p className="font-mono text-lg font-bold text-[#009E73]">
                    {bracketEval.championsPredicted}/{bracketEval.nTournaments}{" "}
                    <span className="text-xs font-normal text-slate-600">
                      ({formatPct(bracketEval.meanChampionProb, 1)} avg p)
                    </span>
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {Object.entries(bracketEval.roundAccuracy).map(
                  ([round, acc]) => (
                    <span
                      key={round}
                      className="rounded border border-amber-200 bg-white px-2 py-0.5 font-mono text-[10px] text-slate-700"
                    >
                      {round}: {formatPct(acc, 0)}
                    </span>
                  )
                )}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
          <h3 className="text-sm font-bold text-slate-900">
            Active Recipe vs. Context Benchmarks
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Walk-forward win accuracy on {selectedContext.label} games.
          </p>
          <div className="mt-2">
            <EChart
              option={comparisonChartOption}
              heightClass="h-56"
              ariaLabel={`Accuracy comparison chart for ${selectedContext.label}`}
            />
          </div>
          {(contextId === "full_season" ||
            contextId === "conference_tournaments") && (
            <p className="mt-2 text-xs text-slate-500">
              Note: Full Season (n = 2,909) includes ~656 unranked Conference
              Tournament games where AP/Seed has no rank (50/50 fallback); on
              the 2,253 AP-ranked &amp; NCAA-seeded games audited on Tab 1,
              AP/Seed alone is 83.3%.
            </p>
          )}
        </div>
      </div>

      {/* 3-Column Grouped Slider Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {GROUP_META.map((group) => {
          const ids = GROUP_INGREDIENT_IDS[group.id];
          const groupTotal = groupTotals[group.id];
          return (
            <div
              key={group.id}
              className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs"
            >
              <div className="mb-4 flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  {group.title}
                </h3>
                <span
                  className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold ${group.badgeClass}`}
                >
                  {groupTotal.toFixed(1)}%
                </span>
              </div>

              <div className="space-y-3.5">
                {ids.map((id) => {
                  const meta = ingredientMap.get(id);
                  const val = activeWeights[id] ?? 0;
                  const isLocked = locked.has(id);
                  return (
                    <div key={id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`slider-${id}`}
                          title={meta?.description}
                          className="cursor-help text-xs font-semibold text-slate-800"
                        >
                          {meta?.label ?? id}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className="w-12 text-right font-mono text-xs font-bold text-slate-900">
                            {val.toFixed(1)}%
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleLock(id)}
                            aria-pressed={isLocked}
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              isLocked
                                ? "bg-slate-800 text-white"
                                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                            }`}
                          >
                            {isLocked ? "Locked" : "Lock"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSolo(id)}
                            className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-amber-100 hover:text-amber-900"
                          >
                            Solo 100%
                          </button>
                        </div>
                      </div>
                      <input
                        id={`slider-${id}`}
                        type="range"
                        min={0}
                        max={100}
                        step={0.5}
                        value={val}
                        disabled={isLocked}
                        onChange={(e) =>
                          handleSliderChange(id, Number(e.target.value))
                        }
                        className={`h-1.5 w-full cursor-pointer rounded-lg bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50 ${group.accentClass}`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Conference Tournaments Breakdown Table */}
      {contextId === "conference_tournaments" && (
        <div
          data-testid="conf-tourney-breakdown"
          className="mt-8 rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Per-Conference Tournament Accuracy Breakdown
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Model accuracy across all{" "}
                {rankingLabData.conf_tourney_breakdown.length} conference
                tournaments (2024–2026).
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-500">Sort by:</span>
              <button
                type="button"
                onClick={() => setConfSortBy("accuracy")}
                className={`rounded px-2 py-1 font-semibold ${
                  confSortBy === "accuracy"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                Accuracy
              </button>
              <button
                type="button"
                onClick={() => setConfSortBy("n_games")}
                className={`rounded px-2 py-1 font-semibold ${
                  confSortBy === "n_games"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                Games
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {sortedConfBreakdown.map((row) => (
              <div
                key={row.conference_id}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                  row.conference_name.toLowerCase().includes("big ten")
                    ? "border-[#C28E0E] bg-[#FFFBEB]"
                    : "border-slate-100 bg-slate-50"
                }`}
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {row.conference_name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {row.n_games} games · err {row.brier_score.toFixed(3)}
                  </p>
                </div>
                <span className="font-mono font-bold text-[#009E73]">
                  {formatPct(row.accuracy, 1)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
