import { rankingLabData, summaryDiagnosticsData } from "../data/contracts";
import { formatPct } from "../utils/analytics";

interface HeroSummaryProps {
  onJumpToPurdue: () => void;
}

export function HeroSummary({ onJumpToPurdue }: HeroSummaryProps) {
  const allGames = summaryDiagnosticsData.cohorts.all_games_24_26;
  const rankedCohort =
    summaryDiagnosticsData.cohorts.combined_ranked_and_tourney_24_26;
  const optimalPreset = rankingLabData.presets.regular_season.overall_all_in.metrics;
  const officialPreset = rankingLabData.presets.regular_season.official_only.metrics;
  const hyp =
    summaryDiagnosticsData.hypothesis_tests.ingame_vs_pregame_top1_share_ncaa_18_26;

  const kpis = [
    {
      label: "Pre-Game Evaluation Games",
      value: `${allGames.n_games.toLocaleString()} / ${rankedCohort.n_games.toLocaleString()}`,
      detail:
        "All D1 games vs. AP-ranked & NCAA Tournament matchups (2024–2026)",
      accent: "border-t-[#0072B2]",
    },
    {
      label: "ML Optimal vs. Official Accuracy",
      value: `${formatPct(optimalPreset.accuracy ?? 0)} vs. ${formatPct(officialPreset.accuracy ?? 0)}`,
      detail: `Regular season eval (n = ${(optimalPreset.n_games ?? 0).toLocaleString()}): strictly pre-game 20-ingredient recipe`,
      accent: "border-t-[#009E73]",
    },
    {
      label: "Disagreement Win Rate",
      value: formatPct(optimalPreset.disagreement_win_rate ?? 0),
      detail: `When ML Optimal & AP/Seed pick different winners (${formatPct(optimalPreset.disagreement_rate ?? 0)} of matchups)`,
      accent: "border-t-[#D55E00]",
    },
    {
      label: "Star-Reliance Illusion",
      value: `r = ${hyp.ingame_top1_diff_corr_with_win.toFixed(2)} -> ${hyp.pregame_top1_diff_corr_with_win.toFixed(2)}`,
      detail: `In-game box-score correlation collapses pre-game (n = ${hyp.n_games} NCAA games, 2018–2026)`,
      accent: "border-t-[#E69F00]",
    },
  ];

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center rounded-full border border-slate-300 bg-[#FAFAF7] px-3 py-1 text-xs font-medium tracking-wide text-slate-700 uppercase">
            BTAA Love Data Week 2027 · NCAA Women&apos;s Basketball
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <nav
              aria-label="Section navigation"
              className="flex flex-wrap gap-4 text-xs font-medium text-slate-600"
            >
              <a href="#ranking-lab" className="hover:text-[#0072B2]">
                Ranking Lab
              </a>
              <a href="#mispricing-explorer" className="hover:text-[#0072B2]">
                Mispricing Explorer
              </a>
              <a href="#matchup-simulator" className="hover:text-[#0072B2]">
                Matchup Simulator
              </a>
              <a href="#methodology" className="hover:text-[#0072B2]">
                Methodology
              </a>
            </nav>
            <button
              type="button"
              data-testid="purdue-jump-button"
              onClick={onJumpToPurdue}
              className="inline-flex items-center gap-2 rounded-full border border-[#9D824A]/60 bg-[#FAF6EC] px-3 py-1.5 text-xs font-semibold text-slate-900 transition-colors hover:border-[#9D824A] hover:bg-[#F3EBDA]"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#9D824A]"
              />
              Purdue &amp; Big Ten
            </button>
          </div>
        </div>

        <div className="mt-5 max-w-4xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Strictly Pre-Game Predictions — No Peeking Ahead
          </h1>
          <p className="mt-3 text-base leading-relaxed text-slate-600 sm:text-lg">
            Every game is predicted using only games played before tip-off.
            Build your own 100% ranking recipe, explore where human polls
            misprice D1 teams, and test historical matchups from 2017–2026.
          </p>
        </div>

        <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((kpi) => (
            <div
              key={kpi.label}
              className={`rounded-lg border border-slate-200 border-t-4 ${kpi.accent} bg-[#FAFAF7] p-4`}
            >
              <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                {kpi.label}
              </p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                {kpi.value}
              </p>
              <p className="mt-1.5 text-xs leading-snug text-slate-600">
                {kpi.detail}
              </p>
            </div>
          ))}
        </div>
      </div>
    </header>
  );
}
