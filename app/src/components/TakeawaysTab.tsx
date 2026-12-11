import { useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { summaryDiagnosticsData } from "../data/contracts";
import type { BlindSpotSystemKey, IngredientId, WeightMap } from "../types/data";
import { escapeHtml, formatPct } from "../utils/analytics";
import { presetWeightsToPercent } from "../utils/rankingEngine";
import { EChart } from "./EChart";

export interface TakeawaysTabProps {
  onLoadRecipeInLab: (weights: WeightMap, label: string) => void;
  onExploreBigTenPurdue?: () => void;
}

const SYSTEM_ORDER: readonly BlindSpotSystemKey[] = [
  "ap_seed",
  "net_wab",
  "ncaa_rpi",
  "elo",
];

export function TakeawaysTab({
  onLoadRecipeInLab,
  onExploreBigTenPurdue,
}: TakeawaysTabProps) {
  const [selectedSystemKey, setSelectedSystemKey] =
    useState<BlindSpotSystemKey>("ap_seed");

  const systems = summaryDiagnosticsData.blind_spot_diagnostics.systems;
  const selectedSystem = systems[selectedSystemKey];

  const starTest =
    summaryDiagnosticsData.hypothesis_tests.ingame_vs_pregame_top1_share_ncaa_18_26;
  const bootstrapAll =
    summaryDiagnosticsData.hypothesis_tests.paired_bootstrap.hybrid_vs_sos_eff_all_24_26;

  const topHoleFillers = useMemo(() => {
    return [...selectedSystem.signal_attribution]
      .filter((s) => s.group === "B" || s.group === "C")
      .sort((a, b) => b.mean_standardized_edge - a.mean_standardized_edge)
      .slice(0, 6);
  }, [selectedSystem]);

  const bigTenBias = useMemo(() => {
    return (
      selectedSystem.conference_bias.find((c) =>
        c.conference_name.toLowerCase().includes("big ten")
      ) ?? null
    );
  }, [selectedSystem]);

  const conferenceBiasChartOption = useMemo<EChartsOption>(() => {
    const sorted = [...selectedSystem.conference_bias]
      .filter((c) => c.n_team_games >= 15)
      .sort((a, b) => a.bias - b.bias);
    const combined =
      sorted.length <= 10
        ? sorted
        : [...sorted.slice(0, 5), ...sorted.slice(-5)];

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const p = arr[0] as { dataIndex?: number } | undefined;
          const item = p?.dataIndex !== undefined ? combined[p.dataIndex] : undefined;
          if (!item) return "";
          const pts = (item.bias * 100).toFixed(1);
          const sign = item.bias >= 0 ? "+" : "";
          return `<strong>${escapeHtml(item.conference_name)}</strong><br/>Win-Rate Bias: ${sign}${pts} pts<br/>Actual: ${(item.actual_win_rate * 100).toFixed(1)}% vs Expected: ${(item.expected_win_rate * 100).toFixed(1)}%<br/>Sample: ${item.n_team_games} team-games`;
        },
      },
      grid: { left: 130, right: 28, top: 16, bottom: 32 },
      xAxis: {
        type: "value",
        name: "Actual − Expected Win Rate (% pts)",
        nameLocation: "middle",
        nameGap: 22,
        axisLabel: {
          formatter: (val: number) => `${val > 0 ? "+" : ""}${val.toFixed(0)}`,
          fontSize: 11,
        },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "category",
        data: combined.map((c) => c.conference_name),
        axisLabel: { fontSize: 11, color: "#334155" },
      },
      series: [
        {
          type: "bar",
          data: combined.map((c) => {
            const isBigTen = c.conference_name.toLowerCase().includes("big ten");
            return {
              value: Number((c.bias * 100).toFixed(2)),
              itemStyle: {
                color: isBigTen
                  ? "#C28E0E"
                  : c.bias >= 0
                    ? "#009E73"
                    : "#D55E00",
                borderRadius: c.bias >= 0 ? [0, 4, 4, 0] : [4, 0, 0, 4],
              },
            };
          }),
          barMaxWidth: 20,
        },
      ],
    };
  }, [selectedSystem]);

  const handleLoadHoleFiller = (sysKey: BlindSpotSystemKey) => {
    const sys = systems[sysKey];
    const pctWeights = presetWeightsToPercent(
      sys.hole_filling_weight_map as Partial<Record<IngredientId, number>>
    );
    onLoadRecipeInLab(pctWeights, `${sys.label} Hole-Filler`);
  };

  return (
    <section
      aria-labelledby="takeaways-heading"
      className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="mb-8">
        <p className="text-xs font-bold uppercase tracking-widest text-[#C28E0E]">
          Tab 1 · Executive Audit
        </p>
        <h2
          id="takeaways-heading"
          className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
        >
          Takeaways &amp; Official Ranking Blind Spots
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
          Every official ranking system leaves predictable blind spots in
          pre-game win probabilities. Select any baseline below to inspect
          where it gets upset, which on-court stats and intangibles close the
          gap, and load its hole-filling recipe directly into the Lab.
        </p>
      </div>

      {/* 4 Official Ranking System Audit Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {SYSTEM_ORDER.map((key) => {
          const sys = systems[key];
          const isSelected = key === selectedSystemKey;
          return (
            <div
              key={key}
              className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                isSelected
                  ? "border-[#C28E0E] bg-[#FFFDF5] shadow-sm ring-1 ring-[#C28E0E]"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSystemKey(key)}
                    className="text-left text-base font-bold text-slate-900 hover:text-[#C28E0E]"
                  >
                    {sys.label}
                  </button>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    n={sys.n_games.toLocaleString()}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg bg-slate-50 p-2">
                    <dt className="text-slate-500">Win Accuracy</dt>
                    <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                      {formatPct(sys.accuracy, 1)}
                    </dd>
                  </div>
                  <div
                    className="rounded-lg bg-slate-50 p-2"
                    title="Probability Error (Brier score) measures how close pre-game win probabilities are to actual outcomes. Lower is better (0.00 = perfect, 0.25 = coin flip)."
                  >
                    <dt className="cursor-help border-b border-dotted border-slate-400 text-slate-500">
                      Prob. Error
                    </dt>
                    <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                      {sys.brier_score.toFixed(4)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-2.5 text-xs text-slate-600">
                  Missed{" "}
                  <span className="font-semibold text-[#D55E00]">
                    {sys.n_upsets} upsets
                  </span>{" "}
                  ({formatPct(sys.upset_rate, 1)} upset rate).
                </p>
              </div>

              <div className="mt-4 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedSystemKey(key)}
                  className={`w-full rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isSelected
                      ? "bg-[#0F172A] text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {isSelected ? "Inspecting Blind Spots" : "Inspect Blind Spots"}
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadHoleFiller(key)}
                  className="w-full rounded-lg bg-[#C28E0E] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#a6780b]"
                >
                  Load Hole-Filling Recipe in Lab →
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected System Deep-Dive: Seed Tiers + Top Hole-Filling Indicators */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <h3 className="text-base font-bold text-slate-900">
            {selectedSystem.label}: Blind Spots by Seed Tier
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            How often {selectedSystem.label} is surprised when favorites face
            underdogs across seed tiers.
          </p>

          <div className="mt-4 space-y-2.5">
            {selectedSystem.upset_by_seed_tier.map((tier) => (
              <div
                key={tier.tier}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
              >
                <div>
                  <span className="text-xs font-bold text-slate-900">
                    Seed Tier {tier.tier}
                  </span>
                  <span className="ml-2 text-xs text-slate-500">
                    ({tier.n_upsets} / {tier.n_games} games)
                  </span>
                </div>
                <span className="font-mono text-xs font-bold text-[#D55E00]">
                  {formatPct(tier.upset_rate, 1)} upset rate
                </span>
              </div>
            ))}
          </div>

          {/* Big Ten Rising Bar Callout */}
          <div className="mt-5 rounded-xl border border-amber-200 bg-[#FFFBEB] p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[#C28E0E]">
              Big Ten Rising Bar
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-700">
              {bigTenBias ? (
                <>
                  Under <span className="font-semibold">{selectedSystem.label}</span>,
                  Big Ten teams posted a{" "}
                  <span className="font-mono font-bold text-slate-900">
                    {bigTenBias.bias >= 0 ? "+" : ""}
                    {(bigTenBias.bias * 100).toFixed(1)} pts
                  </span>{" "}
                  win-rate surprise ({formatPct(bigTenBias.actual_win_rate, 1)}{" "}
                  actual vs. {formatPct(bigTenBias.expected_win_rate, 1)}{" "}
                  expected across {bigTenBias.n_team_games} team-games).
                </>
              ) : (
                "Big Ten depth pushes NCAA Tournament qualification thresholds higher each season."
              )}
              {bootstrapAll && (
                <>
                  {" "}
                  Across all {bootstrapAll.n_games.toLocaleString()} D1 games,
                  adding roster &amp; context signals lowers Probability Error by{" "}
                  <span className="font-mono font-semibold">
                    {Math.abs(bootstrapAll.delta_brier).toFixed(4)}
                  </span>{" "}
                  (p &lt; 0.001).
                </>
              )}
            </p>
            {onExploreBigTenPurdue && (
              <button
                type="button"
                data-testid="explore-big-ten-purdue-cta"
                onClick={onExploreBigTenPurdue}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#9D824A] bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-[#CFB991] transition hover:bg-[#27272A]"
              >
                Explore Big Ten / Purdue →
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Top Hole-Filling Indicators (Group B &amp; C)
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Pre-game signals with the strongest standardized edge in games
                where {selectedSystem.label} got upset (95% bootstrap CIs).
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleLoadHoleFiller(selectedSystemKey)}
              className="rounded-lg border border-[#C28E0E] bg-[#FFFBEB] px-3 py-1.5 text-xs font-semibold text-[#926908] hover:bg-amber-100"
            >
              Load Hole-Filling Recipe in Lab →
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Indicator</th>
                  <th className="py-2 pr-3 font-semibold">Group</th>
                  <th className="py-2 pr-3 font-semibold">Edge (95% CI)</th>
                  <th className="py-2 font-semibold">Upset Catch Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topHoleFillers.map((sig) => (
                  <tr key={sig.key}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">
                      {sig.label}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          sig.group === "B"
                            ? "bg-sky-50 text-sky-800"
                            : "bg-emerald-50 text-emerald-800"
                        }`}
                      >
                        Group {sig.group}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-700">
                      +{sig.mean_standardized_edge.toFixed(3)} [
                      {sig.edge_ci_95[0].toFixed(3)},{" "}
                      {sig.edge_ci_95[1].toFixed(3)}]
                    </td>
                    <td className="py-2.5 font-mono font-semibold text-[#009E73]">
                      {formatPct(sig.pregame_catch_rate, 1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Conference Pricing Bias Chart + Star-Reliance Illusion */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <h3 className="text-base font-bold text-slate-900">
            Conference Pricing Bias ({selectedSystem.label})
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Actual minus expected win rate (% pts) for the most over-valued
            (orange) and under-valued (teal) conferences (Big Ten in gold).
          </p>
          <div className="mt-3">
            <EChart
              option={conferenceBiasChartOption}
              heightClass="h-72 sm:h-80"
              ariaLabel={`Conference pricing bias bar chart for ${selectedSystem.label}`}
            />
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#0072B2]">
              Roster Myth Busted · n={starTest.n_games} NCAA Tournament Games
            </p>
            <h3 className="mt-1 text-base font-bold text-slate-900">
              The Star-Reliance Pre-Game vs. In-Game Illusion
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Pundits often warn against &ldquo;one-star&rdquo; teams in March.
              Our walk-forward audit reveals why that intuition is a box-score
              mirage:
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-semibold uppercase text-slate-500">
                  Pre-Game Top-1 Share
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900">
                  r = {starTest.pregame_top1_diff_corr_with_win.toFixed(3)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Near-zero predictive signal before tip-off.
                </p>
              </div>
              <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-3">
                <p className="text-[11px] font-semibold uppercase text-amber-800">
                  In-Game Top-1 Share
                </p>
                <p className="mt-1 font-mono text-lg font-bold text-[#D55E00]">
                  r = {starTest.ingame_top1_diff_corr_with_win.toFixed(3)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-700">
                  Only appears after a team is already losing and forcing hero
                  ball.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
            <span className="font-semibold">Leakage-Free Delta:</span>{" "}
            <span className="font-mono font-bold">
              +{starTest.abs_corr_delta_ingame_minus_pregame.toFixed(3)}
            </span>{" "}
            (95% CI [{starTest.abs_corr_delta_ci_95[0].toFixed(3)},{" "}
            {starTest.abs_corr_delta_ci_95[1].toFixed(3)}]). That is why our
            pipeline strictly separates pre-game roster priors from in-game
            outcomes.
          </div>
        </div>
      </div>
    </section>
  );
}
