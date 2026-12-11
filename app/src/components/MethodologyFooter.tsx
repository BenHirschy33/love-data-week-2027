import { useState } from "react";
import { benchmarkSummary } from "../data/contracts";
import { formatPct } from "../utils/analytics";

export function MethodologyFooter() {
  const [open, setOpen] = useState(false);
  const bootstrap = benchmarkSummary.hypothesis_tests.paired_bootstrap;
  const calibrationBins =
    benchmarkSummary.cohorts.combined_ranked_and_tourney_24_26.models
      .hybrid_roster.calibration_curve;

  return (
    <footer
      id="methodology"
      className="border-t border-slate-200 bg-white py-8 text-sm text-slate-600"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Methodology, Ethics &amp; Reproducibility Notes
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              SportsDataverse <code>wehoop</code> (NCAAW) · Portable to{" "}
              <code>hoopR</code> (NCAAM) · Strictly pre-game walk-forward
              validation (2006–2026)
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            className="rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            {open
              ? "Hide Equations & Disclosures"
              : "Show Equations & Disclosures"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 text-xs leading-relaxed md:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
            <h3 className="font-bold text-slate-900">
              What Confidence Error (Brier Score) Means
            </h3>
            <p className="mt-1.5 text-slate-600">
              Confidence Error measures how close predicted win probabilities
              are to actual game outcomes (0 or 1). Lower is better:{" "}
              <code>0.000</code> is a crystal ball, while <code>0.250</code> is
              a 50/50 coin flip.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
            <h3 className="font-bold text-slate-900">
              20-Signal 100% Budget Optimization
            </h3>
            <p className="mt-1.5 text-slate-600">
              All 20 ranking signals across Official Rankings (Group A), On-Court
              Stats (Group B), and Context &amp; Intangibles (Group C) live on a
              100%-budget simplex: adding weight to one factor trims unlocked
              factors proportionally.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-[#FAFAF7] p-4">
            <h3 className="font-bold text-slate-900">
              Homegrown Returning vs. Transfer Portal Tracking
            </h3>
            <p className="mt-1.5 text-slate-600">
              Using <code>2006–2026</code> <code>athlete_id</code> histories,
              every player&apos;s prior Division I seasons are resolved before
              tip-off to separate homegrown roster continuity from incoming
              transfer portal experience.
            </p>
          </div>
        </div>

        {open && (
          <div className="mt-5 space-y-5 rounded-lg border border-slate-200 bg-[#FAFAF7] p-5 text-xs leading-relaxed">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <h3 className="font-bold text-slate-900 uppercase">
                  Core Equations &amp; Significance
                </h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-4">
                  <li>
                    <strong>Adjusted Efficiency Margin:</strong>{" "}
                    <code>AdjEM = AdjO - AdjD</code> (points per 100
                    possessions, iteratively adjusted for opponent strength of
                    schedule).
                  </li>
                  <li>
                    <strong>
                      Paired Bootstrap Lift (Hybrid vs. SOS-Eff):
                    </strong>{" "}
                    All 2024–2026 games (n ={" "}
                    {bootstrap.hybrid_vs_sos_eff_all_24_26.n_games.toLocaleString()}
                    ) show{" "}
                    <code>
                      ΔBrier = {bootstrap.hybrid_vs_sos_eff_all_24_26.delta_brier}
                    </code>{" "}
                    (p &lt; 0.001); NCAA 2018–2026 (n ={" "}
                    {bootstrap.hybrid_vs_sos_eff_ncaa_18_26.n_games}) show{" "}
                    <code>
                      ΔBrier ={" "}
                      {bootstrap.hybrid_vs_sos_eff_ncaa_18_26.delta_brier}
                    </code>{" "}
                    (p = {bootstrap.hybrid_vs_sos_eff_ncaa_18_26.brier_p_value}).
                  </li>
                  <li>
                    <strong>BartTorvik Snapshot Fairness:</strong> External
                    BartTorvik metrics carry{" "}
                    <code>is_season_end_snapshot: true</code> and are strictly
                    excluded from walk-forward model training.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold text-slate-900 uppercase">
                  Portability &amp; BTAA AI Disclosure
                </h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-4">
                  <li>
                    <strong>wehoop / hoopR Portability:</strong> All
                    possession and box-score schema contracts map 1:1 between{" "}
                    <code>wehoop</code> (women&apos;s) and{" "}
                    <code>hoopR</code> (men&apos;s) SportsDataverse releases.
                  </li>
                  <li>
                    <strong>3-Repo Lineage &amp; Roadmap:</strong> Evolved from
                    the March 2026 prototype (<code>BenHirschy33/mm-bracket-flow</code>)
                    into this <code>v1.0.0</code> zero-leakage SportsDataverse
                    engine (<code>BenHirschy33/love-data-week-2027</code>),
                    with post-competition expansion planned in{" "}
                    <code>Hoops Engine</code>.
                  </li>
                  <li>
                    <strong>AI Disclosure:</strong> This interactive web
                    application and its TypeScript/ECharts visualizations were
                    built with AI coding assistance under human architectural
                    review, grounded strictly in committed, reproducible Python
                    pipeline outputs in <code>data/processed/</code>.
                  </li>
                </ul>
              </div>
            </div>

            <div>
              <h3 className="font-bold text-slate-900 uppercase">
                Out-of-Sample 10-Bin Calibration Summary (Ranked &amp; Tourney,
                2024–2026)
              </h3>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-300 text-slate-700">
                      <th className="py-1.5 pr-3 font-semibold">
                        Predicted Prob. Bin
                      </th>
                      <th className="py-1.5 pr-3 font-semibold">
                        Mean Predicted
                      </th>
                      <th className="py-1.5 pr-3 font-semibold">
                        Actual Win Rate
                      </th>
                      <th className="py-1.5 font-semibold">Games</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calibrationBins.map((bin) => (
                      <tr
                        key={bin.bin_index}
                        className="border-b border-slate-200/80"
                      >
                        <td className="py-1 pr-3 text-slate-700">
                          {Math.round(bin.bin_lower * 100)}%–
                          {Math.round(bin.bin_upper * 100)}%
                        </td>
                        <td className="py-1 pr-3 text-slate-900">
                          {bin.mean_pred_prob !== null
                            ? formatPct(bin.mean_pred_prob)
                            : "—"}
                        </td>
                        <td className="py-1 pr-3 font-medium text-slate-900">
                          {bin.empirical_win_rate !== null
                            ? formatPct(bin.empirical_win_rate)
                            : "—"}
                        </td>
                        <td className="py-1 text-slate-600">{bin.n_games}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </footer>
  );
}
