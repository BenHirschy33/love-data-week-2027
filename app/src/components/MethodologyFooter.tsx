import { useState } from "react";
import { benchmarkSummary } from "../data/contracts";

export function MethodologyFooter() {
  const [open, setOpen] = useState(false);
  const bootstrap = benchmarkSummary.hypothesis_tests.paired_bootstrap;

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
              <code>hoopR</code> (NCAAM) · Walk-forward zero-leakage validation
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            aria-expanded={open}
            className="rounded-md border border-slate-300 bg-[#FAFAF7] px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            {open ? "Hide Equations & Disclosures" : "Show Equations & Disclosures"}
          </button>
        </div>

        {open && (
          <div className="mt-5 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-[#FAFAF7] p-5 text-xs leading-relaxed md:grid-cols-2">
            <div>
              <h3 className="font-bold text-slate-900 uppercase">
                Core Equations &amp; Significance
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4">
                <li>
                  <strong>Adjusted Efficiency Margin:</strong>{" "}
                  <code>AdjEM = AdjO - AdjD</code> (points per 100 possessions,
                  iteratively adjusted for opponent strength of schedule).
                </li>
                <li>
                  <strong>Paired Bootstrap Lift (Hybrid vs. SOS-Eff):</strong>{" "}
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
                  <strong>wehoop / hoopR Portability:</strong> All possession
                  and box-score schema contracts map 1:1 between{" "}
                  <code>wehoop</code> (women&apos;s) and <code>hoopR</code>{" "}
                  (men&apos;s) SportsDataverse releases.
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
        )}
      </div>
    </footer>
  );
}
