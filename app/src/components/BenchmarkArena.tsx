import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { benchmarkSummary } from "../data/contracts";
import { formatPct } from "../utils/analytics";
import { EChart } from "./EChart";

const COHORT_OPTIONS = [
  {
    cohortId: "combined_ranked_and_tourney_24_26",
    label: "Ranked & Tourney 2024–26 (n = 2,253)",
  },
  {
    cohortId: "ap_top25_regular_season_24_26",
    label: "AP Top-25 Reg. Season 2024–26 (n = 2,052)",
  },
  {
    cohortId: "ncaa_tournament_24_26",
    label: "NCAA Tournament 2024–26 (n = 201)",
  },
  {
    cohortId: "all_games_24_26",
    label: "All D1 Games 2024–26 (n = 17,553)",
  },
  {
    cohortId: "ncaa_tournament_18_26",
    label: "NCAA Tournament 2018–26 (n = 524)",
  },
] as const;

const MODEL_META: Record<
  string,
  { label: string; shortLabel: string; color: string }
> = {
  ap_seed: {
    label: "AP / Seed Baseline",
    shortLabel: "AP / Seed\nBaseline",
    color: "#E69F00",
  },
  sos_efficiency: {
    label: "Pre-Game SOS Efficiency",
    shortLabel: "SOS\nEfficiency",
    color: "#56B4E9",
  },
  hybrid_roster: {
    label: "Hybrid Efficiency + Roster",
    shortLabel: "Hybrid +\nRoster",
    color: "#0072B2",
  },
  poll_efficiency_ensemble: {
    label: "Poll + Efficiency Ensemble",
    shortLabel: "Poll + Eff.\nEnsemble",
    color: "#009E73",
  },
};

export function BenchmarkArena() {
  const [cohortKey, setCohortKey] = useState<string>(
    "combined_ranked_and_tourney_24_26"
  );

  const cohort = benchmarkSummary.cohorts[cohortKey];
  const modelKeys = useMemo(() => Object.keys(cohort.models), [cohort]);
  const bt = benchmarkSummary.barttorvik_reference;
  const hyp =
    benchmarkSummary.hypothesis_tests.ingame_vs_pregame_top1_share_ncaa_18_26;

  // BTAA Chart Ethics: Zero-anchored Y-axis (min: 0)
  const accuracyBarOption: EChartsOption = useMemo(() => {
    const categories = modelKeys.map((k) => MODEL_META[k]?.shortLabel ?? k);
    const accData = modelKeys.map((k) => ({
      value: Number((cohort.models[k].accuracy * 100).toFixed(2)),
      itemStyle: { color: MODEL_META[k]?.color ?? "#0072B2" },
    }));
    const disagreeData = modelKeys.map((k) => {
      const d = cohort.models[k].disagreement_vs_ap_seed;
      return {
        value: d ? Number((d.model_win_rate * 100).toFixed(2)) : 0,
        itemStyle: {
          color: MODEL_META[k]?.color ?? "#0072B2",
          opacity: d ? 0.55 : 0.1,
        },
      };
    });

    return {
      grid: { top: 52, right: 20, bottom: 52, left: 56 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v) => `${Number(v).toFixed(1)}%`,
      },
      legend: {
        top: 0,
        type: "scroll",
        textStyle: { color: "#334155", fontSize: 12 },
      },
      xAxis: {
        type: "category",
        data: categories,
        axisLabel: {
          color: "#334155",
          fontSize: 11,
          lineHeight: 14,
          interval: 0,
        },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        name: "Win Prediction Accuracy (%)",
        nameLocation: "middle",
        nameGap: 40,
        axisLabel: { color: "#475569", formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      series: [
        {
          name: "Overall Accuracy (%)",
          type: "bar",
          data: accData,
          barMaxWidth: 34,
        },
        {
          name: "Disagreement Win % vs AP/Seed",
          type: "bar",
          data: disagreeData,
          barMaxWidth: 34,
        },
      ],
    };
  }, [cohort, modelKeys]);

  // Zero-anchored Brier Score & Spread MAE bar chart
  const errorBarOption: EChartsOption = useMemo(() => {
    const categories = modelKeys.map((k) => MODEL_META[k]?.shortLabel ?? k);
    return {
      grid: { top: 68, right: 56, bottom: 52, left: 56 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: {
        top: 0,
        type: "scroll",
        textStyle: { color: "#334155", fontSize: 12 },
      },
      xAxis: {
        type: "category",
        data: categories,
        axisLabel: {
          color: "#334155",
          fontSize: 11,
          lineHeight: 14,
          interval: 0,
        },
      },
      yAxis: [
        {
          type: "value",
          min: 0,
          name: "Brier Score (Lower = Better)",
          axisLabel: { color: "#475569" },
          splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
        },
        {
          type: "value",
          min: 0,
          name: "Spread MAE (Pts)",
          axisLabel: { color: "#475569" },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Brier Score",
          type: "bar",
          yAxisIndex: 0,
          barMaxWidth: 32,
          itemStyle: { color: "#0072B2" },
          data: modelKeys.map((k) =>
            Number(cohort.models[k].brier_score.toFixed(4))
          ),
        },
        {
          name: "Spread MAE (Pts)",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 32,
          itemStyle: { color: "#D55E00" },
          data: modelKeys.map((k) =>
            Number(cohort.models[k].spread_mae.toFixed(2))
          ),
        },
      ],
    };
  }, [cohort, modelKeys]);

  // 10-bin Calibration Reliability Curve
  const calibrationOption: EChartsOption = useMemo(() => {
    return {
      grid: { top: 72, right: 24, bottom: 52, left: 56 },
      tooltip: {
        trigger: "item",
        formatter: (params: unknown) => {
          const p = params as {
            seriesName?: string;
            value?: [number, number];
          };
          if (!p.value) return "";
          return `${p.seriesName}<br/>Predicted: ${(p.value[0] * 100).toFixed(1)}%<br/>Empirical: ${(p.value[1] * 100).toFixed(1)}%`;
        },
      },
      legend: {
        top: 0,
        type: "scroll",
        textStyle: { color: "#334155", fontSize: 11 },
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 1,
        name: "Mean Predicted Win Probability",
        nameLocation: "middle",
        nameGap: 32,
        axisLabel: { color: "#475569" },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 1,
        name: "Empirical Win Rate",
        nameLocation: "middle",
        nameGap: 40,
        axisLabel: { color: "#475569" },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      series: [
        {
          name: "Perfect Calibration (y = x)",
          type: "line",
          symbol: "none",
          lineStyle: { color: "#94A3B8", type: "dashed", width: 1.5 },
          data: [
            [0, 0],
            [1, 1],
          ],
        },
        ...modelKeys.map((k) => ({
          name: MODEL_META[k]?.label ?? k,
          type: "line" as const,
          smooth: false,
          symbolSize: 7,
          itemStyle: { color: MODEL_META[k]?.color ?? "#0072B2" },
          lineStyle: { width: 2.2 },
          data: cohort.models[k].calibration_curve
            .filter(
              (b) =>
                b.mean_pred_prob !== null && b.empirical_win_rate !== null
            )
            .map((b) => [b.mean_pred_prob!, b.empirical_win_rate!]),
        })),
      ],
    };
  }, [cohort, modelKeys]);

  return (
    <section
      id="benchmark-arena"
      className="border-t border-slate-200 bg-white py-8"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              2. Out-of-Sample Benchmark Arena
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Walk-forward evaluation where season S models are fit strictly on
              seasons &lt; S. All bar charts are zero-anchored per BTAA ethics
              guidelines.
            </p>
          </div>
          <div>
            <label
              htmlFor="cohort-select"
              className="block text-xs font-semibold text-slate-600 uppercase"
            >
              Evaluation Cohort
            </label>
            <select
              id="cohort-select"
              value={cohortKey}
              onChange={(e) => setCohortKey(e.target.value)}
              className="mt-1 rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-2 text-sm text-slate-900"
            >
              {COHORT_OPTIONS.map((opt) => (
                <option key={opt.cohortId} value={opt.cohortId}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Charts Row */}
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
            <h3 className="text-sm font-semibold text-slate-800">
              Accuracy &amp; Disagreement Win Rate (n ={" "}
              {cohort.n_games.toLocaleString()})
            </h3>
            <EChart
              option={accuracyBarOption}
              heightClass="h-72 sm:h-80"
              ariaLabel="Zero-anchored bar chart comparing model accuracy and disagreement win rate"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
            <h3 className="text-sm font-semibold text-slate-800">
              Probabilistic Error (Brier Score) &amp; Spread MAE
            </h3>
            <EChart
              option={errorBarOption}
              heightClass="h-72 sm:h-80"
              ariaLabel="Zero-anchored bar chart comparing Brier score and Spread MAE across models"
            />
          </div>
        </div>

        {/* Calibration + Hypothesis Test + BartTorvik */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4 lg:col-span-2">
            <h3 className="text-sm font-semibold text-slate-800">
              10-Bin Calibration Reliability Curve (n ={" "}
              {cohort.n_games.toLocaleString()} games)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Closer alignment to the dashed diagonal indicates well-calibrated
              pre-game win probabilities.
            </p>
            <EChart
              option={calibrationOption}
              heightClass="h-72 sm:h-80"
              ariaLabel="10-bin calibration reliability curve comparing predicted probabilities with empirical win rates"
            />
          </div>

          <div className="flex flex-col gap-4">
            {/* Hypothesis Test */}
            <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
              <span className="inline-block rounded bg-[#E69F00]/20 px-2 py-0.5 text-[11px] font-semibold text-slate-800 uppercase">
                Correlation vs. Predictive Lift
              </span>
              <h3 className="mt-2 text-sm font-bold text-slate-900">
                Star Concentration Hypothesis Test
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                In-game top-1 scorer share differential correlates negatively
                with NCAA Tournament wins ({" "}
                <span className="font-semibold text-slate-900 tabular-nums">
                  r = {hyp.ingame_top1_diff_corr_with_win.toFixed(3)}
                </span>
                , n = {hyp.n_games}), but strictly pre-game prior-game top-1
                share drops to{" "}
                <span className="font-semibold text-slate-900 tabular-nums">
                  r = {hyp.pregame_top1_diff_corr_with_win.toFixed(3)}
                </span>{" "}
                (95% CI for |r| drop: [
                {hyp.abs_corr_delta_ci_95[0].toFixed(3)},{" "}
                {hyp.abs_corr_delta_ci_95[1].toFixed(3)}]). In-game box-score
                balance reflects outcome feedback, not pre-game predictive lift.
              </p>
            </div>

            {/* BartTorvik Reference */}
            <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
              <span className="inline-block rounded bg-[#0072B2]/15 px-2 py-0.5 text-[11px] font-semibold text-[#0072B2] uppercase">
                External Reference · Season-End Snapshot
              </span>
              <h3 className="mt-2 text-sm font-bold text-slate-900">
                BartTorvik AdjEM Alignment
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Spearman rank correlation with BartTorvik season-end AdjEM (
                <code className="text-[11px]">
                  is_season_end_snapshot: {String(bt.is_season_end_snapshot)}
                </code>
                ):
              </p>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                {Object.entries(bt.season_rank_correlation).map(([yr, s]) => (
                  <div
                    key={yr}
                    className="rounded border border-slate-200 bg-white p-2"
                  >
                    <dt className="text-slate-500">{yr}</dt>
                    <dd className="font-bold text-slate-900">
                      rho = {s.spearman_rho_adj_em.toFixed(3)}
                    </dd>
                    <dd className="text-[10px] text-slate-500">
                      n = {s.n_matched_teams}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-[11px] text-slate-500 tabular-nums">
                Season-end snapshot NCAA eval:{" "}
                {formatPct(bt.ncaa_tournament_snapshot_eval.accuracy)} (n ={" "}
                {bt.ncaa_tournament_snapshot_eval.n_games}) — shown for
                reference only, not walk-forward pre-game.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
