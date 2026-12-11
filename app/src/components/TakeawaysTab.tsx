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

interface SystemNarrative {
  measuresAndMisses: string;
  probabilisticEdge: string;
}

const SYSTEM_NARRATIVES: Record<BlindSpotSystemKey, SystemNarrative> = {
  ap_seed: {
    measuresAndMisses:
      "Human voters & committees over-anchor on raw win-loss records, carry name-brand/conference bias, and lag late-season efficiency surges (evaluated on n=2,253 ranked/seeded games vs. 16,332+ all-D1 games).",
    probabilisticEdge:
      "Last-10 momentum (+0.102 std edge) and bench scoring depth (+0.054) offer probabilistic upset-catching lift without guaranteeing outcomes.",
  },
  net_wab: {
    measuresAndMisses:
      "Rewards resume quality (who you beat) without accounting for margin-of-victory efficiency or how convincingly a team controls possessions.",
    probabilisticEdge:
      "Turnover margin (+0.140), rebound & FTR edge (+0.135), and bench depth (+0.105) help offset resume-only blind spots.",
  },
  ncaa_rpi: {
    measuresAndMisses:
      "Captures opponent win-rate math (25/50/25) but ignores scoring margin and shot-quality efficiency, leaving it vulnerable when records mask team strength.",
    probabilisticEdge:
      "Turnover margin (+0.274), rebound & FTR edge (+0.228), and defensive efficiency (+0.182) supply strong probabilistic corrections.",
  },
  elo: {
    measuresAndMisses:
      "Strongest single baseline (84.5% accuracy), updating daily for margin & opponent strength, but blind to roster continuity and shooting profile.",
    probabilisticEdge:
      "Transfer experience (+0.144) and bench scoring depth (+0.047) add modest probabilistic context where box-score ratings miss roster shifts.",
  },
};

export function TakeawaysTab({
  onLoadRecipeInLab,
  onExploreBigTenPurdue,
}: TakeawaysTabProps) {
  const [selectedSystemKey, setSelectedSystemKey] =
    useState<BlindSpotSystemKey>("ap_seed");

  const systems = summaryDiagnosticsData.blind_spot_diagnostics.systems;
  const selectedSystem = systems[selectedSystemKey];
  const combinedCohort =
    summaryDiagnosticsData.cohorts.combined_ranked_and_tourney_24_26;
  const regSeasonApCohort =
    summaryDiagnosticsData.cohorts.ap_top25_regular_season_24_26;
  const blendedModel = combinedCohort.models.hybrid_roster;
  const regSeasonApSolo = regSeasonApCohort.models.ap_seed;
  const regSeasonApBlended = regSeasonApCohort.models.hybrid_roster;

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
          const item =
            p?.dataIndex !== undefined ? combined[p.dataIndex] : undefined;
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
            const isBigTen = c.conference_name
              .toLowerCase()
              .includes("big ten");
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
          Basketball outcomes remain inherently noisy, so no ranking system
          guarantees winners. Instead, strictly pre-game signals reveal{" "}
          <span className="font-semibold text-slate-800">
            probabilistic edges
          </span>{" "}
          where official baselines systematically misprice teams—and where
          roster balance and efficiency shape Purdue&rsquo;s path forward.
        </p>
      </div>

      {/* SECTION 1: Official Ranking Blind Spots & What Helps Offset Them */}
      <div aria-labelledby="section-1-heading">
        <div className="mb-4">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#0072B2]">
            Section 1
          </p>
          <h3
            id="section-1-heading"
            className="text-lg font-bold text-slate-900 sm:text-xl"
          >
            Official Ranking Blind Spots &amp; What Helps Offset Them
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            All 4 cards below are evaluated on the exact same{" "}
            <span className="font-semibold text-slate-800">
              {combinedCohort.n_games.toLocaleString()} AP-Ranked &amp; NCAA
              Tournament games combined
            </span>{" "}
            (2024–2026; Regular Season AP-only is{" "}
            <span className="font-mono font-semibold text-slate-800">
              {formatPct(regSeasonApSolo.accuracy, 1)}
            </span>{" "}
            solo /{" "}
            <span className="font-mono font-semibold text-[#009E73]">
              {formatPct(regSeasonApBlended.accuracy, 1)}
            </span>{" "}
            with hole-fillers across{" "}
            {regSeasonApCohort.n_games.toLocaleString()} games). Select any
            system to inspect its upset profile and load its hole-filling
            recipe.
          </p>
        </div>

        {/* 4 Official Ranking System Audit Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SYSTEM_ORDER.map((key) => {
            const sys = systems[key];
            const narrative = SYSTEM_NARRATIVES[key];
            const isSelected = key === selectedSystemKey;
            const accLiftPts = (blendedModel.accuracy - sys.accuracy) * 100;
            const brierDrop = sys.brier_score - blendedModel.brier_score;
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
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => setSelectedSystemKey(key)}
                        className="text-left text-base font-bold text-slate-900 hover:text-[#C28E0E]"
                      >
                        {sys.label}
                      </button>
                      <p className="text-[10px] font-medium text-slate-500">
                        {sys.n_games.toLocaleString()} AP-Ranked &amp; Tourney
                        games
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                      n={sys.n_games.toLocaleString()}
                    </span>
                  </div>

                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <span>Solo → With Hole-Fillers</span>
                      <span className="text-[#009E73]">Blended Lift</span>
                    </div>

                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">Accuracy</span>
                        <div className="flex items-center gap-1.5 font-mono">
                          <span className="text-slate-500">
                            {formatPct(sys.accuracy, 1)}
                          </span>
                          <span className="text-slate-400">→</span>
                          <span className="font-bold text-slate-900">
                            {formatPct(blendedModel.accuracy, 1)}
                          </span>
                          <span className="rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-bold text-[#009E73]">
                            +{accLiftPts.toFixed(1)} pts
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex items-center justify-between gap-2"
                        title="Probability Error (Brier score) measures how close pre-game win probabilities are to actual outcomes. Lower is better (0.00 = perfect, 0.25 = coin flip)."
                      >
                        <span className="cursor-help border-b border-dotted border-slate-400 text-slate-600">
                          Prob. Error
                        </span>
                        <div className="flex items-center gap-1.5 font-mono">
                          <span className="text-slate-500">
                            {sys.brier_score.toFixed(4)}
                          </span>
                          <span className="text-slate-400">→</span>
                          <span className="font-bold text-slate-900">
                            {blendedModel.brier_score.toFixed(4)}
                          </span>
                          <span className="rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-bold text-[#009E73]">
                            -{brierDrop.toFixed(4)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-2.5 text-xs text-slate-600">
                    Solo missed{" "}
                    <span className="font-semibold text-[#D55E00]">
                      {sys.n_upsets} upsets
                    </span>{" "}
                    ({formatPct(sys.upset_rate, 1)} upset rate).
                  </p>

                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5 text-[11px] leading-relaxed">
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">
                        Measures &amp; Misses:
                      </span>{" "}
                      {narrative.measuresAndMisses}
                    </p>
                    <p className="text-slate-700">
                      <span className="font-semibold text-[#0072B2]">
                        Probabilistic Offset:
                      </span>{" "}
                      {narrative.probabilisticEdge}
                    </p>
                  </div>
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
                    {isSelected
                      ? "Inspecting Blind Spots"
                      : "Inspect Blind Spots"}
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
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
            <h4 className="text-base font-bold text-slate-900">
              {selectedSystem.label}: Blind Spots by Seed Tier
            </h4>
            <p className="mt-1 text-xs text-slate-600">
              How often {selectedSystem.label} is surprised when favorites face
              underdogs across NCAA Tournament seed tiers.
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

            {bootstrapAll && (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                <span className="font-semibold text-slate-900">
                  All-D1 Probabilistic Lift:
                </span>{" "}
                Across all {bootstrapAll.n_games.toLocaleString()} D1 games
                (2024–2026), adding roster &amp; context signals lowers
                Probability Error by{" "}
                <span className="font-mono font-semibold text-slate-900">
                  {Math.abs(bootstrapAll.delta_brier).toFixed(4)}
                </span>{" "}
                (p &lt; 0.001).
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  Top Hole-Filling Indicators (Group B &amp; C)
                </h4>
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
                        {sig.mean_standardized_edge >= 0 ? "+" : ""}
                        {sig.mean_standardized_edge.toFixed(3)} [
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
      </div>

      {/* SECTION 2: Contextual & Roster Balance (Not Just Raw Stats) */}
      <div aria-labelledby="section-2-heading" className="mt-10">
        <div className="mb-4">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#0072B2]">
            Section 2
          </p>
          <h3
            id="section-2-heading"
            className="text-lg font-bold text-slate-900 sm:text-xl"
          >
            Contextual &amp; Roster Balance (Not Just Raw Stats)
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Three plain-English lessons on what actually separates winning teams
            before tip-off.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Card 1: Balanced scoring beats extremes */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0072B2]">
                Scoring Balance · n={starTest.n_games} NCAA Games
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Balanced scoring beats extremes
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                A high-scoring bench isn&rsquo;t automatically better if a team
                lacks a reliable closer—and &ldquo;one-star&rdquo; teams
                don&rsquo;t automatically lose in March. That star-reliance
                warning only shows up{" "}
                <span className="font-semibold text-slate-800">
                  after a team falls behind
                </span>{" "}
                and forces tough shots. Before tip-off,{" "}
                <span className="font-semibold text-slate-800">
                  balanced depth and steady game-to-game play
                </span>{" "}
                matter most.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Before Tip-Off
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-slate-900">
                    r = {starTest.pregame_top1_diff_corr_with_win.toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Top scorer&rsquo;s share tells us almost nothing pre-game.
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-2.5">
                  <p className="text-[10px] font-semibold uppercase text-amber-800">
                    During the Game
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#D55E00]">
                    r = {starTest.ingame_top1_diff_corr_with_win.toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-700">
                    Only spikes when trailing teams force hero ball.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Bottom Line:</span> We only use
              pre-game roster stats, never in-game box scores (gap:{" "}
              <span className="font-mono font-bold">
                +{starTest.abs_corr_delta_ingame_minus_pregame.toFixed(3)}
              </span>
              ).
            </div>
          </div>

          {/* Card 2: Close-game & road composure separate tight matchups */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#009E73]">
                Road &amp; Clutch Play
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Close-game &amp; road composure separate tight matchups
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Easy home wins inflate season averages. Teams that win away from
                home and stay steady in games decided by 6 points or fewer
                handle tournament pressure far better.
              </p>

              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <div>
                    <dt className="font-semibold text-slate-900">
                      Road / Neutral Win%
                    </dt>
                    <dd className="text-[11px] text-slate-500">
                      Solo accuracy: Regular Season / March
                    </dd>
                  </div>
                  <span className="font-mono font-bold text-[#009E73]">
                    69.0% / 64.9%
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <div>
                    <dt className="font-semibold text-slate-900">
                      Close Games (&le; 6 pts)
                    </dt>
                    <dd className="text-[11px] text-slate-500">
                      Solo accuracy: Regular Season / March
                    </dd>
                  </div>
                  <span className="font-mono font-bold text-[#0072B2]">
                    59.0% / 56.3%
                  </span>
                </div>
              </dl>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Bottom Line:</span> Winning on the
              road and in tight finishes translates directly to neutral-site
              brackets.
            </div>
          </div>

          {/* Card 3: Returning players help early; transfers catch up by March */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#C28E0E]">
                Roster Experience
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Returning players help early; transfers catch up by March
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Teams with returning players start faster in November because
                their chemistry is already built. By March Madness,
                transfer-heavy rosters have played 30+ games together and catch
                right up.
              </p>

              <div className="mt-4 space-y-2.5 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      Regular Season (n=16,332)
                    </span>
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      Returning Edge
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-slate-700">
                    Returning <span className="font-bold">61.0%</span> vs.
                    Transfers <span className="font-bold">54.1%</span>
                  </p>
                </div>

                <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      March Madness (n=524)
                    </span>
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                      Transfers Catch Up
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-slate-700">
                    Transfers <span className="font-bold">56.1%</span> vs.
                    Returning <span className="font-bold">50.6%</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Bottom Line:</span> Don&rsquo;t
              penalize transfer-heavy rosters in March—they&rsquo;ve had all
              season to gel.
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 3: Purdue & Big Ten Multi-Year Blueprint (2017–2026 Going Forward) */}
      <div aria-labelledby="section-3-heading" className="mt-10">
        <div className="mb-4">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#C28E0E]">
            Section 3
          </p>
          <h3
            id="section-3-heading"
            className="text-lg font-bold text-slate-900 sm:text-xl"
          >
            Purdue &amp; Big Ten Multi-Year Blueprint (2017–2026 Going Forward)
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Comparing Purdue&rsquo;s 2017 &amp; 2023 NCAA Tournament seasons
            against the Big Ten&rsquo;s doubled qualification bar—and the
            repeatable levers needed to close the gap.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Conference Pricing Bias Chart */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
            <h4 className="text-base font-bold text-slate-900">
              Conference Pricing Bias ({selectedSystem.label})
            </h4>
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

          {/* Purdue 10-Year Arc & Repeatable Levers */}
          <div className="flex flex-col justify-between rounded-xl border border-amber-200 bg-[#FFFBEB] p-5 lg:col-span-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#C28E0E]">
                10-Year Trajectory · 2017–2026
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Closing the Big Ten Tournament Bar
              </h4>

              <p className="mt-2 text-xs leading-relaxed text-slate-700">
                The Big Ten&rsquo;s NCAA Tournament floor more than doubled from{" "}
                <span className="font-mono font-bold text-slate-900">
                  +7.63 AdjEM
                </span>{" "}
                (2017) to{" "}
                <span className="font-mono font-bold text-slate-900">
                  +15.60 AdjEM
                </span>{" "}
                (2026). Purdue reached March in 2017 (22–12, +8.20 AdjEM) and
                2023 (19–10, +8.17 AdjEM), then rebounded from -2.68 (2025) to{" "}
                <span className="font-mono font-bold text-slate-900">
                  +2.41 AdjEM
                </span>{" "}
                (13–17, #10 Big Ten SOS) in 2026—still{" "}
                <span className="font-mono font-bold text-[#D55E00]">
                  13.19 AdjEM
                </span>{" "}
                below the 2026 bar.
              </p>

              {bigTenBias && (
                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  Under{" "}
                  <span className="font-semibold">{selectedSystem.label}</span>,
                  Big Ten teams posted a{" "}
                  <span className="font-mono font-bold text-slate-900">
                    {bigTenBias.bias >= 0 ? "+" : ""}
                    {(bigTenBias.bias * 100).toFixed(1)} pts
                  </span>{" "}
                  win-rate surprise ({formatPct(bigTenBias.actual_win_rate, 1)}{" "}
                  actual vs. {formatPct(bigTenBias.expected_win_rate, 1)}{" "}
                  expected across {bigTenBias.n_team_games} team-games).
                </p>
              )}

              <div className="mt-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                  Repeatable Levers Going Forward
                </p>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                  <li>
                    <span className="font-semibold text-slate-900">
                      1. Defensive Efficiency (AdjD):
                    </span>{" "}
                    Push back toward sub-89.0 AdjD (86.9 in 2017, 88.6 in 2023
                    vs. 93.6 in 2026).
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900">
                      2. eFG% Shooting Margin:
                    </span>{" "}
                    Recreate 2023&rsquo;s +6.7% shot-quality edge (51.6% vs.
                    44.9% allowed).
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900">
                      3. Road / Neutral Execution:
                    </span>{" "}
                    Convert competitive stretches against top-half Big Ten
                    schedules into away/neutral wins.
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900">
                      4. Balanced Scoring:
                    </span>{" "}
                    Pair a reliable primary option with secondary scoring rather
                    than relying on raw bench volume alone.
                  </li>
                </ul>
              </div>
            </div>

            {onExploreBigTenPurdue && (
              <button
                type="button"
                data-testid="explore-big-ten-purdue-cta"
                onClick={onExploreBigTenPurdue}
                className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#9D824A] bg-[#18181B] px-3 py-2 text-xs font-semibold text-[#CFB991] transition hover:bg-[#27272A]"
              >
                Explore Big Ten / Purdue →
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
