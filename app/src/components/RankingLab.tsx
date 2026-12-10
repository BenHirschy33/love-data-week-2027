import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { benchmarkSummary, rankingLabData } from "../data/contracts";
import type {
  EvalGameRow,
  IngredientId,
  IngredientMeta,
  WeightMap,
} from "../types/data";
import { formatPct } from "../utils/analytics";
import {
  evaluateCustomWeights,
  presetWeightsToPercent,
  rebalanceWeightsTo100,
  soloWeightMap,
} from "../utils/rankingEngine";
import { EChart } from "./EChart";

export interface RankingLabProps {
  weights?: WeightMap;
  activePresetId?: string | null;
  onChangeWeights?: (next: WeightMap, presetId: string | null) => void;
}

type CohortId =
  | "ranked_and_tourney_24_26"
  | "ncaa_tourney_18_26"
  | "ncaa_tourney_24_26";

const COHORT_OPTIONS: {
  id: CohortId;
  label: string;
  filter: (g: EvalGameRow) => boolean;
  optimalPresetId: "ranked_and_tourney" | "march_madness";
}[] = [
  {
    id: "ranked_and_tourney_24_26",
    label: "Ranked & Tourney (2024–2026, n=2,253)",
    filter: (g) => g.season >= 2024,
    optimalPresetId: "ranked_and_tourney",
  },
  {
    id: "ncaa_tourney_18_26",
    label: "NCAA Tournament (2018–2026, n=524)",
    filter: (g) => g.is_tourney,
    optimalPresetId: "march_madness",
  },
  {
    id: "ncaa_tourney_24_26",
    label: "NCAA Tournament (2024–2026, n=201)",
    filter: (g) => g.is_tourney && g.season >= 2024,
    optimalPresetId: "march_madness",
  },
];

const PRESET_ORDER = [
  "ranked_and_tourney",
  "overall_d1",
  "march_madness",
  "power_conference",
  "mid_major",
  "ap_seed_only",
  "equal_weights",
] as const;

const GROUP_A_IDS: readonly IngredientId[] = ["ap_seed_prior", "win_pct"];
const GROUP_B_IDS: readonly IngredientId[] = [
  "off_eff",
  "def_eff",
  "sos",
  "consistency",
  "bench_depth",
  "star_power",
  "homegrown_returning",
  "transfer_experience",
];

const DEFAULT_PRESET_ID = "ranked_and_tourney";

interface LeaderboardEntry {
  id: string;
  label: string;
  accuracyPct: number;
  confidenceError: number | null;
  color: string;
  isActiveRecipe?: boolean;
}

export function RankingLab({
  weights,
  activePresetId,
  onChangeWeights,
}: RankingLabProps) {
  const defaultWeights = rankingLabData.presets[DEFAULT_PRESET_ID]
    ? presetWeightsToPercent(rankingLabData.presets[DEFAULT_PRESET_ID].weights)
    : soloWeightMap("ap_seed_prior");

  const [internalWeights, setInternalWeights] =
    useState<WeightMap>(defaultWeights);
  const [internalPresetId, setInternalPresetId] = useState<string | null>(
    DEFAULT_PRESET_ID
  );
  const [locked, setLocked] = useState<Set<IngredientId>>(() => new Set());
  const [cohortId, setCohortId] = useState<CohortId>("ranked_and_tourney_24_26");

  const activeWeights = weights ?? internalWeights;
  const currentPresetId =
    activePresetId !== undefined ? activePresetId : internalPresetId;

  const applyWeights = (next: WeightMap, presetId: string | null) => {
    if (weights === undefined) {
      setInternalWeights(next);
    }
    if (activePresetId === undefined) {
      setInternalPresetId(presetId);
    }
    onChangeWeights?.(next, presetId);
  };

  const ingredientMap = useMemo(() => {
    const map = new Map<IngredientId, IngredientMeta>();
    for (const item of rankingLabData.ingredients) {
      map.set(item.key, item);
    }
    return map;
  }, []);

  const totalPct = useMemo(
    () =>
      Object.values(activeWeights).reduce((sum, val) => sum + (val ?? 0), 0),
    [activeWeights]
  );

  const selectedCohort = useMemo(
    () =>
      COHORT_OPTIONS.find((c) => c.id === cohortId) ?? COHORT_OPTIONS[0],
    [cohortId]
  );

  const { logit_scale: logitScale, hca_coef: hcaCoef } =
    rankingLabData.calibration;

  const activeEval = useMemo(
    () =>
      evaluateCustomWeights(
        rankingLabData.eval_games,
        activeWeights,
        logitScale,
        hcaCoef,
        selectedCohort.filter
      ),
    [activeWeights, logitScale, hcaCoef, selectedCohort]
  );

  const leaderboardEntries = useMemo<LeaderboardEntry[]>(() => {
    const games = rankingLabData.eval_games;
    const entries: LeaderboardEntry[] = [];

    entries.push({
      id: "active_recipe",
      label: "Your Active 100% Recipe",
      accuracyPct: (activeEval.accuracy ?? 0) * 100,
      confidenceError: activeEval.confidenceError,
      color: "#C28E0E",
      isActiveRecipe: true,
    });

    const optPreset = rankingLabData.presets[selectedCohort.optimalPresetId];
    if (optPreset) {
      const optEval = evaluateCustomWeights(
        games,
        presetWeightsToPercent(optPreset.weights),
        logitScale,
        hcaCoef,
        selectedCohort.filter
      );
      entries.push({
        id: "ml_optimal",
        label: "ML Context Optimal",
        accuracyPct: (optEval.accuracy ?? 0) * 100,
        confidenceError: optEval.confidenceError,
        color: "#009E73",
      });
    }

    const apBaselineEval = evaluateCustomWeights(
      games,
      soloWeightMap("ap_seed_prior"),
      logitScale,
      hcaCoef,
      selectedCohort.filter
    );
    entries.push({
      id: "ap_seed_baseline",
      label: "AP / Seed Baseline (100%)",
      accuracyPct: (apBaselineEval.accuracy ?? 0) * 100,
      confidenceError: apBaselineEval.confidenceError,
      color: "#0072B2",
    });

    const btRef = benchmarkSummary.barttorvik_reference;
    if (
      cohortId === "ncaa_tourney_24_26" &&
      btRef.available &&
      btRef.ncaa_tournament_snapshot_eval
    ) {
      entries.push({
        id: "barttorvik_ref",
        label: `BartTorvik Snapshot (n=${btRef.ncaa_tournament_snapshot_eval.n_games})`,
        accuracyPct: btRef.ncaa_tournament_snapshot_eval.accuracy * 100,
        confidenceError: null,
        color: "#56B4E9",
      });
    }

    for (const id of [
      "off_eff",
      "def_eff",
      "sos",
      "win_pct",
      "consistency",
      "bench_depth",
      "homegrown_returning",
      "transfer_experience",
      "star_power",
    ] as IngredientId[]) {
      const soloEval = evaluateCustomWeights(
        games,
        soloWeightMap(id),
        logitScale,
        hcaCoef,
        selectedCohort.filter
      );
      const meta = ingredientMap.get(id);
      entries.push({
        id: `solo_${id}`,
        label: `Solo 100%: ${meta?.label ?? id}`,
        accuracyPct: (soloEval.accuracy ?? 0) * 100,
        confidenceError: soloEval.confidenceError,
        color: "#94A3B8",
      });
    }

    return entries;
  }, [
    activeEval,
    cohortId,
    hcaCoef,
    ingredientMap,
    logitScale,
    selectedCohort,
  ]);

  // Horizontal bar chart: Win Accuracy (%) sorted ascending so highest is at top
  const accuracyChartOption = useMemo<EChartsOption>(() => {
    const sorted = [...leaderboardEntries].sort(
      (a, b) => a.accuracyPct - b.accuracyPct
    );
    return {
      grid: { top: 16, right: 44, bottom: 36, left: 196 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v) => `${Number(v).toFixed(1)}%`,
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 100,
        name: "Win Accuracy (%)",
        nameLocation: "middle",
        nameGap: 24,
        axisLabel: { color: "#475569", formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "category",
        data: sorted.map((e) => e.label),
        axisLabel: {
          color: "#1E293B",
          fontSize: 11,
          width: 184,
          overflow: "truncate",
        },
      },
      series: [
        {
          name: "Win Accuracy (%)",
          type: "bar",
          barMaxWidth: 20,
          label: {
            show: true,
            position: "right",
            formatter: (p: { value?: unknown }) =>
              `${Number(p.value ?? 0).toFixed(1)}%`,
            fontSize: 11,
            color: "#334155",
          },
          data: sorted.map((e) => ({
            value: Number(e.accuracyPct.toFixed(2)),
            itemStyle: {
              color: e.color,
              borderRadius: [0, 4, 4, 0],
            },
          })),
        },
      ],
    };
  }, [leaderboardEntries]);

  // Horizontal bar chart: Confidence Error (Brier, lower is better)
  const confidenceErrorChartOption = useMemo<EChartsOption>(() => {
    const withError = leaderboardEntries
      .filter((e) => e.confidenceError !== null)
      .sort((a, b) => (b.confidenceError ?? 1) - (a.confidenceError ?? 1));

    return {
      grid: { top: 16, right: 48, bottom: 36, left: 196 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v) => Number(v).toFixed(4),
      },
      xAxis: {
        type: "value",
        min: 0,
        name: "Confidence Error (Lower = Better)",
        nameLocation: "middle",
        nameGap: 24,
        axisLabel: { color: "#475569" },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "category",
        data: withError.map((e) => e.label),
        axisLabel: {
          color: "#1E293B",
          fontSize: 11,
          width: 184,
          overflow: "truncate",
        },
      },
      series: [
        {
          name: "Confidence Error",
          type: "bar",
          barMaxWidth: 20,
          label: {
            show: true,
            position: "right",
            formatter: (p: { value?: unknown }) =>
              Number(p.value ?? 0).toFixed(3),
            fontSize: 11,
            color: "#334155",
          },
          data: withError.map((e) => ({
            value: Number((e.confidenceError ?? 0).toFixed(4)),
            itemStyle: {
              color: e.color,
              borderRadius: [0, 4, 4, 0],
            },
          })),
        },
      ],
    };
  }, [leaderboardEntries]);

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

  const handleSliderChange = (id: IngredientId, nextPct: number) => {
    const nextWeights = rebalanceWeightsTo100(
      activeWeights,
      id,
      nextPct,
      locked
    );
    applyWeights(nextWeights, null);
  };

  const handleSolo = (id: IngredientId) => {
    setLocked(new Set());
    applyWeights(soloWeightMap(id), null);
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = rankingLabData.presets[presetId];
    if (!preset) return;
    setLocked(new Set());
    applyWeights(presetWeightsToPercent(preset.weights), presetId);
  };

  const hyp =
    benchmarkSummary.hypothesis_tests.ingame_vs_pregame_top1_share_ncaa_18_26;
  const homegrownSolo = rankingLabData.solo_benchmarks.homegrown_returning;
  const transferSolo = rankingLabData.solo_benchmarks.transfer_experience;

  const renderSliderRow = (id: IngredientId) => {
    const meta = ingredientMap.get(id);
    const label = meta?.label ?? id;
    const val = activeWeights[id] ?? 0;
    const isLocked = locked.has(id);
    const isSliderDisabled = isLocked || locked.size >= 9;

    return (
      <div
        key={id}
        className="rounded-md border border-slate-200 bg-white px-3 py-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <label
                htmlFor={`slider-${id}`}
                className="text-sm font-semibold text-slate-900"
              >
                {label}
              </label>
              {meta?.description && (
                <span
                  title={meta.description}
                  className="hidden cursor-help rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 sm:inline-block"
                >
                  ?
                </span>
              )}
            </div>
            {meta?.description && (
              <p className="mt-0.5 text-xs text-slate-500 line-clamp-1">
                {meta.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="min-w-[3.5rem] rounded-full bg-slate-100 px-2.5 py-0.5 text-center text-xs font-bold text-slate-900 tabular-nums">
              {val.toFixed(1)}%
            </span>
            <button
              type="button"
              onClick={() => handleToggleLock(id)}
              aria-pressed={isLocked}
              aria-label={`${isLocked ? "Unlock" : "Lock"} ${label}`}
              title={
                isLocked
                  ? "Unlock weight so it can rebalance"
                  : "Lock weight at its current percentage"
              }
              className={`rounded border px-2 py-1 text-[11px] font-semibold transition ${
                isLocked
                  ? "border-[#C28E0E] bg-[#C28E0E]/15 text-[#7C5804]"
                  : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {isLocked ? "Locked" : "Lock"}
            </button>
            <button
              type="button"
              onClick={() => handleSolo(id)}
              aria-label={`Solo 100% ${label}`}
              title={`Set ${label} to 100% and all others to 0%`}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50"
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
          step={0.1}
          value={val}
          disabled={isSliderDisabled}
          onChange={(e) => handleSliderChange(id, Number(e.target.value))}
          className="mt-2 h-1.5 w-full cursor-pointer accent-[#C28E0E] disabled:cursor-not-allowed disabled:opacity-50"
        />
      </div>
    );
  };

  return (
    <section
      id="ranking-lab"
      className="border-t border-slate-200 bg-[#FAFAF7] py-8"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              1. Ranking Recipe Builder &amp; Accuracy Leaderboard
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Dial in a 100% ranking recipe across official priors, efficiency,
              and roster structure—or load an ML context preset—and test it
              out-of-sample.
            </p>
          </div>
          <div className="inline-flex items-center gap-2 self-start rounded-full border border-[#C28E0E]/40 bg-[#C28E0E]/10 px-3.5 py-1.5 text-xs font-bold text-[#7C5804] tabular-nums sm:self-auto">
            <span>Total: {totalPct.toFixed(1)}%</span>
          </div>
        </div>

        {/* ML Context Preset Bar */}
        <div className="mt-5 rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
              ML Context Presets
            </h3>
            <span className="text-xs text-slate-500">
              1-click weights learned for each basketball context
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {PRESET_ORDER.map((presetId) => {
              const preset = rankingLabData.presets[presetId];
              if (!preset) return null;
              const isSelected = currentPresetId === presetId;
              return (
                <button
                  key={presetId}
                  type="button"
                  onClick={() => handleSelectPreset(presetId)}
                  aria-pressed={isSelected}
                  className={`flex flex-col items-start rounded-md border p-2.5 text-left transition ${
                    isSelected
                      ? "border-[#C28E0E] bg-[#C28E0E]/10 ring-1 ring-[#C28E0E]"
                      : "border-slate-200 bg-[#FAFAF7] hover:border-slate-300 hover:bg-white"
                  }`}
                >
                  <span className="text-xs font-bold text-slate-900">
                    {preset.label}
                  </span>
                  <span className="mt-1 text-[11px] leading-snug text-slate-600 line-clamp-2">
                    {preset.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Two-Group 100% Weight Sliders */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Group A · Official / Baseline Priors
              </h3>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {GROUP_A_IDS.reduce(
                  (sum, id) => sum + (activeWeights[id] ?? 0),
                  0
                ).toFixed(1)}
                %
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Consensus human rankings and raw win-loss record.
            </p>
            <div className="mt-3 flex flex-col gap-2.5">
              {GROUP_A_IDS.map(renderSliderRow)}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-8">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Group B · Team Efficiency &amp; Roster Stats
              </h3>
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {GROUP_B_IDS.reduce(
                  (sum, id) => sum + (activeWeights[id] ?? 0),
                  0
                ).toFixed(1)}
                %
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Opponent-adjusted efficiency, schedule strength, and roster
              experience signals.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {GROUP_B_IDS.map(renderSliderRow)}
            </div>
          </div>
        </div>

        {/* Live Accuracy & Confidence Error Leaderboard */}
        <div className="mt-6 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Live Out-of-Sample Accuracy &amp; Confidence Error Leaderboard
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Evaluates your active 100% recipe in real time against pre-game
                matchups, ML Context Optimal, AP/Seed Baseline, and solo
                ingredients.
              </p>
            </div>
            <div>
              <label
                htmlFor="ranking-lab-cohort"
                className="block text-xs font-semibold text-slate-600 uppercase"
              >
                Evaluation Cohort
              </label>
              <select
                id="ranking-lab-cohort"
                value={cohortId}
                onChange={(e) => setCohortId(e.target.value as CohortId)}
                className="mt-1 rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
              >
                {COHORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live KPI Strip */}
          <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-[#C28E0E]/40 bg-[#C28E0E]/10 p-3.5">
              <dt className="text-xs font-semibold text-slate-700 uppercase">
                Your Active Recipe · Win Accuracy
              </dt>
              <dd className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {activeEval.accuracy !== null
                  ? formatPct(activeEval.accuracy)
                  : "—"}
              </dd>
              <dd className="mt-0.5 text-xs text-slate-600 tabular-nums">
                Out-of-sample across {activeEval.nGames.toLocaleString()} games
              </dd>
            </div>

            <div className="rounded-md border border-slate-200 bg-[#FAFAF7] p-3.5">
              <dt className="text-xs font-semibold text-slate-700 uppercase">
                Win Rate Disagreeing with AP / Seeds
              </dt>
              <dd className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {activeEval.disagreementWinRate !== null
                  ? formatPct(activeEval.disagreementWinRate)
                  : "—"}
              </dd>
              <dd className="mt-0.5 text-xs text-slate-600 tabular-nums">
                {activeEval.nDisagreements > 0
                  ? `${activeEval.nDisagreements.toLocaleString()} split picks (${formatPct(activeEval.disagreementRate ?? 0)})`
                  : "Agrees with AP / Seed on all games"}
              </dd>
            </div>

            <div className="rounded-md border border-slate-200 bg-[#FAFAF7] p-3.5">
              <dt className="text-xs font-semibold text-slate-700 uppercase">
                Confidence Error
              </dt>
              <dd className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {activeEval.confidenceError !== null
                  ? activeEval.confidenceError.toFixed(4)
                  : "—"}
              </dd>
              <dd className="mt-0.5 text-xs text-slate-600">
                Lower is better — penalizes confident wrong picks
              </dd>
            </div>
          </dl>

          {/* Horizontal Bar Charts */}
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
              <h4 className="text-sm font-semibold text-slate-800">
                Win Accuracy (%) Comparison
              </h4>
              <EChart
                option={accuracyChartOption}
                heightClass="h-96"
                ariaLabel="Horizontal bar chart comparing win accuracy across your active recipe, ML optimal, AP baseline, and solo ingredients"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
              <h4 className="text-sm font-semibold text-slate-800">
                Confidence Error Comparison (Lower = Better)
              </h4>
              <EChart
                option={confidenceErrorChartOption}
                heightClass="h-96"
                ariaLabel="Horizontal bar chart comparing confidence error across your active recipe, ML optimal, AP baseline, and solo ingredients"
              />
            </div>
          </div>
        </div>

        {/* Plain-English Empirical Callouts */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <span className="inline-block rounded bg-[#E69F00]/20 px-2 py-0.5 text-[11px] font-semibold text-slate-800 uppercase">
              Empirical Callout · Pre-Game vs. Post-Game
            </span>
            <h3 className="mt-2 text-base font-bold text-slate-900">
              The Star-Reliance Illusion
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Looking at post-game box scores across{" "}
              <span className="font-semibold text-slate-900 tabular-nums">
                {hyp.n_games}
              </span>{" "}
              NCAA Tournament games, relying heavily on one top scorer looks
              harmful (
              <span className="font-semibold text-slate-900 tabular-nums">
                r = {hyp.ingame_top1_diff_corr_with_win.toFixed(2)}
              </span>
              ). Strictly before tip-off, however, star concentration carries
              virtually zero predictive signal (
              <span className="font-semibold text-slate-900 tabular-nums">
                r = {hyp.pregame_top1_diff_corr_with_win.toFixed(2)}
              </span>
              ). Teams trailing late force shots through their star—making
              in-game balance an outcome artifact, not a pre-game edge.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <span className="inline-block rounded bg-[#0072B2]/15 px-2 py-0.5 text-[11px] font-semibold text-[#0072B2] uppercase">
              Empirical Callout · Roster Context
            </span>
            <h3 className="mt-2 text-base font-bold text-slate-900">
              Homegrown Returning vs. Transfer Portal
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Solo 100% benchmarks reveal a sharp context flip: in regular-season
              ranked play,{" "}
              <span className="font-semibold text-slate-900">
                Homegrown Returning Core
              </span>{" "}
              wins{" "}
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatPct(homegrownSolo.ranked_and_tourney.accuracy ?? 0)}
              </span>{" "}
              of games versus{" "}
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatPct(transferSolo.ranked_and_tourney.accuracy ?? 0)}
              </span>{" "}
              for{" "}
              <span className="font-semibold text-slate-900">
                Transfer Portal Experience
              </span>
              . In March Madness (n ={" "}
              {transferSolo.march_madness.n_games.toLocaleString()}), transfer
              experience flips ahead at{" "}
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatPct(transferSolo.march_madness.accuracy ?? 0)}
              </span>{" "}
              versus{" "}
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatPct(homegrownSolo.march_madness.accuracy ?? 0)}
              </span>
              .
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
