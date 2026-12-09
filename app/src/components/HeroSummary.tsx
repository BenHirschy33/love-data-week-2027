import { benchmarkSummary } from "../data/contracts";
import { formatPct } from "../utils/analytics";

interface HeroSummaryProps {
  spotlightOpen: boolean;
  onToggleSpotlight: () => void;
}

export function HeroSummary({
  spotlightOpen,
  onToggleSpotlight,
}: HeroSummaryProps) {
  const allGames = benchmarkSummary.cohorts.all_games_24_26;
  const combined = benchmarkSummary.cohorts.combined_ranked_and_tourney_24_26;
  const apSeed = combined.models.ap_seed;
  const hybrid = combined.models.hybrid_roster;
  const hyp =
    benchmarkSummary.hypothesis_tests.ingame_vs_pregame_top1_share_ncaa_18_26;

  const kpis = [
    {
      label: "Out-of-Sample Games Evaluated",
      value: `${allGames.n_games.toLocaleString()} / ${combined.n_games.toLocaleString()}`,
      detail:
        "All D1 games vs. AP-ranked & NCAA Tournament matchups (2024–2026)",
      accent: "border-t-[#0072B2]",
    },
    {
      label: "Hybrid Efficiency + Roster Accuracy",
      value: `${formatPct(hybrid.accuracy)} vs. ${formatPct(apSeed.accuracy)}`,
      detail: `Ranked & Tourney cohort (n = ${combined.n_games.toLocaleString()}): +2.1 pp over AP/Seed baseline`,
      accent: "border-t-[#009E73]",
    },
    {
      label: "Model Win Rate on Disagreements",
      value: formatPct(hybrid.disagreement_vs_ap_seed?.model_win_rate ?? 0),
      detail: `When Hybrid & AP/Seed pick different winners (n = ${hybrid.disagreement_vs_ap_seed?.n_disagreements ?? 0} games)`,
      accent: "border-t-[#D55E00]",
    },
    {
      label: "Star-Reliance Survivorship Bias",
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
              <a href="#mispricing-explorer" className="hover:text-[#0072B2]">
                Mispricing Explorer
              </a>
              <a href="#benchmark-arena" className="hover:text-[#0072B2]">
                Benchmark Arena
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
              data-testid="purdue-spotlight-toggle"
              aria-pressed={spotlightOpen}
              onClick={onToggleSpotlight}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                spotlightOpen
                  ? "border-[#9D824A] bg-[#18181B] text-[#CFB991] shadow-xs"
                  : "border-[#9D824A]/60 bg-[#FAF6EC] text-slate-900 hover:border-[#9D824A] hover:bg-[#F3EBDA]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  spotlightOpen ? "bg-[#CFB991]" : "bg-[#9D824A]"
                }`}
              />
              Purdue &amp; Big Ten Spotlight
            </button>
          </div>
        </div>

        <div className="mt-5 max-w-4xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Human Poll Bias vs. SOS-Adjusted Efficiency
          </h1>
          <p className="mt-3 text-base leading-relaxed text-slate-600 sm:text-lg">
            Strictly out-of-sample walk-forward evaluation across{" "}
            <span className="font-semibold text-slate-900 tabular-nums">
              {allGames.n_games.toLocaleString()}
            </span>{" "}
            Division I games shows that pre-game strength-of-schedule efficiency
            and roster depth outperform AP poll and NCAA seed priors—especially
            when human rankings disagree with the underlying possession math.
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
