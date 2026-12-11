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
            AP/Seed covers ranked &amp; tournament matchups (n=2,253), whereas
            our all-D1 models evaluate all 16,332+ regular-season games (17,553
            total D1 games). Select any system to inspect its upset profile and
            load its hole-filling recipe.
          </p>
        </div>

        {/* 4 Official Ranking System Audit Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {SYSTEM_ORDER.map((key) => {
            const sys = systems[key];
            const narrative = SYSTEM_NARRATIVES[key];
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
            Box-score totals miss how scoring is distributed, how teams handle
            pressure away from home, and when roster continuity matters most.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Card 1: Bench Depth vs. Star Share */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0072B2]">
                Scoring Balance · n={starTest.n_games} NCAA Games
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Bench Depth vs. Star Share
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                High bench share is{" "}
                <span className="font-semibold text-slate-800">
                  not automatically better
                </span>
                —it can also signal lacking a go-to scorer. Meanwhile, post-hoc
                &ldquo;too reliant on one star&rdquo; narratives collapse
                pre-game: in-game hero-ball only spikes after a team falls
                behind. The real probabilistic edge is{" "}
                <span className="font-semibold text-slate-800">
                  balanced depth + game-to-game consistency
                </span>
                .
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Pre-Game Top-1
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-slate-900">
                    r = {starTest.pregame_top1_diff_corr_with_win.toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    ({starTest.pregame_top1_diff_corr_with_win.toFixed(3)})
                    Near-zero signal pre-tip.
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-2.5">
                  <p className="text-[10px] font-semibold uppercase text-amber-800">
                    In-Game Top-1
                  </p>
                  <p className="mt-1 font-mono text-base font-bold text-[#D55E00]">
                    r = {starTest.ingame_top1_diff_corr_with_win.toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-700">
                    ({starTest.ingame_top1_diff_corr_with_win.toFixed(3)})
                    Post-hoc box-score mirage.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Leakage-Free Delta:</span>{" "}
              <span className="font-mono font-bold">
                +{starTest.abs_corr_delta_ingame_minus_pregame.toFixed(3)}
              </span>{" "}
              (95% CI [{starTest.abs_corr_delta_ci_95[0].toFixed(3)},{" "}
              {starTest.abs_corr_delta_ci_95[1].toFixed(3)}]).
            </div>
          </div>

          {/* Card 2: Close-Game Composure & Road/Neutral Poise */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#009E73]">
                Situational Execution
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Close-Game Composure &amp; Road/Neutral Poise
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Home-court blowouts inflate raw efficiency. Tight-game
                composure (&le; 6 pts) and away/neutral execution separate
                resilient teams when possessions tighten in conference
                tournaments and March Madness.
              </p>

              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <div>
                    <dt className="font-semibold text-slate-900">
                      Road / Neutral Win%
                    </dt>
                    <dd className="text-[11px] text-slate-500">
                      Solo accuracy across Regular Season &amp; March
                    </dd>
                  </div>
                  <span className="font-mono font-bold text-[#009E73]">
                    69.0% / 64.9%
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                  <div>
                    <dt className="font-semibold text-slate-900">
                      Clutch Win% (&le; 6 pts)
                    </dt>
                    <dd className="text-[11px] text-slate-500">
                      Solo accuracy in Regular Season &amp; March
                    </dd>
                  </div>
                  <span className="font-mono font-bold text-[#0072B2]">
                    59.0% / 56.3%
                  </span>
                </div>
              </dl>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Takeaway:</span> Travel-tested
              execution carries into neutral-site brackets, though single-game
              variance remains high.
            </div>
          </div>

          {/* Card 3: Homegrown Returning vs. Transfer Portal */}
          <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#C28E0E]">
                Roster Continuity Arc
              </p>
              <h4 className="mt-1 text-base font-bold text-slate-900">
                Homegrown Returning vs. Transfer Portal
              </h4>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Roster construction shifts value across the calendar. Returning
                chemistry leads early in the Regular Season, while
                transfer-heavy rosters gel over 30+ games and catch up by March
                Madness.
              </p>

              <div className="mt-4 space-y-2.5 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      Regular Season (n=16,332)
                    </span>
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      Chemistry Edge
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-slate-700">
                    Homegrown <span className="font-bold">61.0%</span> vs.
                    Transfer <span className="font-bold">54.1%</span>
                  </p>
                </div>

                <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      March Madness (n=524)
                    </span>
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                      Portal Catch-Up
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-slate-700">
                    Transfer <span className="font-bold">56.1%</span> vs.
                    Homegrown <span className="font-bold">50.6%</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-700">
              <span className="font-semibold">Takeaway:</span> Early-season
              continuity edges do not automatically persist into single-elimination
              tournaments once transfers settle into roles.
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
