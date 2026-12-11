import { useEffect, useMemo, useState } from "react";
import type { EChartsOption } from "echarts";
import { loadPurdueSpotlight } from "../data/contracts";
import type { PurdueSpotlightContract } from "../types/data";
import {
  computePurdueFourFactorsSummary,
  formatPct,
  formatSigned,
} from "../utils/analytics";
import { EChart } from "./EChart";

export interface PurdueSpotlightProps {
  embedded?: boolean;
}

export function PurdueSpotlight({ embedded = false }: PurdueSpotlightProps = {}) {
  const [spotlight, setSpotlight] = useState<PurdueSpotlightContract | null>(
    null
  );

  useEffect(() => {
    let active = true;
    loadPurdueSpotlight()
      .then((data) => {
        if (active) setSpotlight(data);
      })
      .catch(() => {
        // Error handled gracefully by loading state
      });
    return () => {
      active = false;
    };
  }, []);

  const orderedSeasons = useMemo(
    () =>
      spotlight
        ? [...spotlight.seasons].sort((a, b) => a.season - b.season)
        : [],
    [spotlight]
  );

  const summary = useMemo(
    () =>
      orderedSeasons.length > 0
        ? computePurdueFourFactorsSummary(orderedSeasons)
        : null,
    [orderedSeasons]
  );

  const latest = summary?.latest;
  const previous = summary?.previous ?? null;
  const sosBigTenRank = summary?.sosBigTenRank ?? 1;
  const tourneyGapAdjEm = summary?.tourneyGapAdjEm ?? null;
  const fourFactorLevers = summary?.fourFactorLevers ?? [];
  const p = latest?.purdue;
  const emRebound =
    latest && previous
      ? Number((latest.purdue.adj_em - previous.purdue.adj_em).toFixed(2))
      : null;

  const trajectoryOption: EChartsOption = useMemo(() => {
    const years = orderedSeasons.map((s) => String(s.season));
    const purdueSeries = orderedSeasons.map((s) => ({
      value: s.purdue.adj_em,
      symbolSize: s.purdue.made_ncaa_tournament ? 11 : 7,
      itemStyle: {
        color: s.purdue.made_ncaa_tournament ? "#9D824A" : "#18181B",
        borderColor: "#9D824A",
        borderWidth: 2,
      },
    }));
    const cutoffSeries = orderedSeasons.map(
      (s) => s.big_ten_benchmarks.b10_ncaa_tourney_min_adj_em
    );
    const medianSeries = orderedSeasons.map(
      (s) => s.big_ten_benchmarks.b10_median_adj_em
    );

    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#0F172A",
        borderColor: "#334155",
        textStyle: { color: "#F8FAFC", fontSize: 12 },
      },
      legend: {
        type: "scroll",
        top: 0,
        left: "center",
        itemGap: 12,
        textStyle: { fontSize: 11, color: "#334155" },
        data: [
          "Purdue AdjEM",
          "Big Ten NCAA Cutoff",
          "Big Ten Median",
        ],
      },
      grid: {
        top: 72,
        right: 16,
        bottom: 28,
        left: 12,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        data: years,
        axisLabel: { color: "#475569", fontSize: 11 },
        axisLine: { lineStyle: { color: "#CBD5E1" } },
      },
      yAxis: {
        type: "value",
        name: "AdjEM (Pts / 100 Poss)",
        nameTextStyle: { color: "#475569", fontSize: 11, align: "left" },
        axisLabel: { color: "#475569", fontSize: 11 },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      series: [
        {
          name: "Purdue AdjEM",
          type: "line",
          data: purdueSeries,
          smooth: false,
          lineStyle: { color: "#9D824A", width: 3 },
          itemStyle: { color: "#9D824A" },
          z: 3,
        },
        {
          name: "Big Ten NCAA Cutoff",
          type: "line",
          data: cutoffSeries,
          connectNulls: false,
          lineStyle: { color: "#0072B2", width: 2, type: "dashed" },
          itemStyle: { color: "#0072B2" },
          symbol: "diamond",
          symbolSize: 6,
          z: 2,
        },
        {
          name: "Big Ten Median",
          type: "line",
          data: medianSeries,
          lineStyle: { color: "#64748B", width: 2, type: "dotted" },
          itemStyle: { color: "#64748B" },
          symbol: "circle",
          symbolSize: 5,
          z: 1,
        },
      ],
    };
  }, [orderedSeasons]);

  // Zero-anchored horizontal grouped bar chart for Four Factors Levers
  const fourFactorsOption: EChartsOption = useMemo(() => {
    const categories = fourFactorLevers.map((f) => f.label);
    const latestVals = fourFactorLevers.map((f) => f.purdueLatestPct);
    const benchVals = fourFactorLevers.map((f) => f.tourneyBenchmarkPct);

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        confine: true,
        backgroundColor: "#0F172A",
        borderColor: "#334155",
        textStyle: { color: "#F8FAFC", fontSize: 12 },
        valueFormatter: (val) => `${Number(val).toFixed(1)}%`,
      },
      legend: {
        top: 0,
        left: "center",
        itemGap: 12,
        textStyle: { fontSize: 11, color: "#334155" },
        data: [
          `Purdue ${latest?.season ?? 2026}`,
          "Purdue NCAA Tourney Avg (2017 & 2023)",
        ],
      },
      grid: {
        top: 52,
        right: 24,
        bottom: 24,
        left: 12,
        containLabel: true,
      },
      xAxis: {
        type: "value",
        min: 0,
        max: 60,
        axisLabel: {
          color: "#475569",
          fontSize: 11,
          formatter: "{value}%",
        },
        splitLine: { lineStyle: { color: "#E2E8F0", type: "dashed" } },
      },
      yAxis: {
        type: "category",
        data: categories,
        inverse: true,
        axisLabel: { color: "#1E293B", fontSize: 11, fontWeight: 500 },
        axisLine: { lineStyle: { color: "#CBD5E1" } },
      },
      series: [
        {
          name: `Purdue ${latest?.season ?? 2026}`,
          type: "bar",
          data: latestVals,
          barMaxWidth: 18,
          itemStyle: { color: "#9D824A", borderRadius: [0, 3, 3, 0] },
        },
        {
          name: "Purdue NCAA Tourney Avg (2017 & 2023)",
          type: "bar",
          data: benchVals,
          barMaxWidth: 18,
          itemStyle: { color: "#0072B2", borderRadius: [0, 3, 3, 0] },
        },
      ],
    };
  }, [fourFactorLevers, latest?.season]);

  if (!summary || !latest || !p) {
    return (
      <section className="rounded-xl border border-[#9D824A]/40 bg-[#F6F3EC] p-4 text-xs text-slate-600">
        Loading Purdue &amp; Big Ten spotlight...
      </section>
    );
  }

  const kpis = [
    {
      id: "record",
      label: `${latest.season} Purdue Record`,
      value: `${p.wins}-${p.losses}`,
      detail: `${formatPct(p.win_pct)} win rate (${previous ? `+${p.wins - previous.purdue.wins} wins vs. ${previous.season}` : "Big Ten"})`,
    },
    {
      id: "adjem",
      label: "AdjEM & D1 Rank",
      value: `${formatSigned(p.adj_em)} (#${p.adj_em_rank})`,
      detail:
        emRebound !== null
          ? `${formatSigned(emRebound)} AdjEM rebound vs. ${previous?.season}`
          : "SOS-adjusted efficiency margin",
    },
    {
      id: "sos",
      label: "Strength of Schedule",
      value: `${formatSigned(p.sos)} (#${sosBigTenRank} B1G)`,
      detail: `Ranked #${sosBigTenRank} of ${latest.big_ten_benchmarks.n_teams} Big Ten teams`,
    },
    {
      id: "b10rank",
      label: "Big Ten Standing",
      value: `#${p.big_ten_rank} of ${latest.big_ten_benchmarks.n_teams}`,
      detail:
        tourneyGapAdjEm !== null
          ? `${tourneyGapAdjEm.toFixed(2)} pts below #${latest.big_ten_benchmarks.n_ncaa_tourney_teams} NCAA cutoff (${formatSigned(latest.big_ten_benchmarks.b10_ncaa_tourney_min_adj_em ?? 0)})`
          : "Big Ten conference rank",
    },
  ];

  return (
    <section
      id={embedded ? "purdue-spotlight-inline" : "purdue-spotlight"}
      data-testid="purdue-spotlight-section"
      aria-label="Purdue and Big Ten Trajectory Spotlight"
      className={
        embedded
          ? "mt-5 rounded-xl border border-[#9D824A]/40 bg-[#F6F3EC] p-4 sm:p-5"
          : "border-b border-[#9D824A]/40 bg-[#F6F3EC]"
      }
    >
      <div
        className={
          embedded ? "" : "mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8"
        }
      >
        {/* Boilermaker Editorial Banner */}
        <div className="rounded-xl border border-[#9D824A]/50 bg-[#18181B] px-5 py-4 text-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center rounded-full border border-[#CFB991]/50 bg-[#9D824A]/20 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-[#CFB991] uppercase">
                Local Case Study · Purdue Boilermakers (2017–2026)
              </span>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-white sm:text-2xl">
                Purdue &amp; Big Ten Efficiency Trajectory
              </h2>
            </div>
            <div className="text-xs text-slate-300 sm:text-right">
              <p className="font-medium text-[#CFB991]">
                2026 Big Ten NCAA Qualifiers: {latest.big_ten_benchmarks.n_ncaa_tourney_teams} of{" "}
                {latest.big_ten_benchmarks.n_teams} teams
              </p>
              <p className="mt-0.5 text-slate-400">
                2026 B1G Tourney Avg: {summary.b10Tourney2026AvgAdjO} AdjO /{" "}
                {summary.b10Tourney2026AvgAdjD} AdjD vs. Purdue {p.adj_o.toFixed(1)} /{" "}
                {p.adj_d.toFixed(1)}
              </p>
            </div>
          </div>
        </div>

        {/* Purdue KPI Strip */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((kpi) => (
            <div
              key={kpi.id}
              className="rounded-lg border border-[#9D824A]/35 border-t-4 border-t-[#9D824A] bg-white p-4 shadow-xs"
            >
              <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                {kpi.label}
              </p>
              <p className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl">
                {kpi.value}
              </p>
              <p className="mt-1 text-xs leading-snug text-slate-600">
                {kpi.detail}
              </p>
            </div>
          ))}
        </div>

        {/* Two ECharts Visuals */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
            <h3 className="text-base font-bold text-slate-900">
              10-Season AdjEM vs. Big Ten NCAA Cutoff (2017–2026)
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Gold markers highlight Purdue&apos;s NCAA Tournament seasons (2017
              at +8.61, 2023 at +8.10). The 2020 NCAA cutoff is omitted due to
              tournament cancellation.
            </p>
            <div className="mt-3">
              <EChart
                option={trajectoryOption}
                heightClass="h-72 sm:h-80"
                ariaLabel="Purdue 10-season Adjusted Efficiency Margin trajectory compared with Big Ten NCAA Tournament cutoff and Big Ten median from 2017 to 2026"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
            <h3 className="text-base font-bold text-slate-900">
              Four Factors Levers: 2026 vs. Purdue NCAA Tourney Years
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Comparing 2026 offensive Four Factors against Purdue&apos;s 2017
              &amp; 2023 NCAA Tournament average: Free Throw Rate (-3.8 pp) and
              turnover control (+0.7 pp TOV%) represent the largest offensive
              gaps.
            </p>
            <div className="mt-3">
              <EChart
                option={fourFactorsOption}
                heightClass="h-72 sm:h-80"
                ariaLabel="Horizontal grouped bar chart comparing Purdue 2026 Four Factors against Purdue NCAA Tournament benchmark seasons"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
