# Love Data Week 2027 — Submission Packet

Ready-to-paste submission materials for the Purdue University **Boiler Up, Hammer Data Challenge** and the **Big Ten Academic Alliance (BTAA) Data Viz Championship** (<https://forms.cloud.microsoft/r/WUdY0XHRFQ>).

## 1. Data Visualization Title

Human Poll Bias vs. SOS-Adjusted Efficiency in NCAA Women's Basketball

## 2. Short Description of Data Visualization

An interactive, zero-leakage walk-forward analytics dashboard evaluating 17,553 Division I NCAA Women's Basketball games (2024–2026) and 524 NCAA Tournament games (2018–2026). Using SportsDataverse (`wehoop`) possession-adjusted efficiency (`AdjEM = AdjO - AdjD`), strength-of-schedule adjustments, and pre-game roster depth metrics, the visualization exposes where AP Poll voters and NCAA Tournament seeds systematically misprice teams. Across 2,253 AP-ranked and NCAA Tournament matchups (2024–2026), the Hybrid Efficiency + Roster model achieves 85.0% accuracy (+2.1 pp over the 82.9% AP/Seed baseline) and wins 59.7% of the 243 games where the model disagrees with human priors. Users can explore team-season mispricing gaps, inspect out-of-sample model calibration, simulate head-to-head matchups from 2017–2026, and toggle a 10-season Purdue & Big Ten trajectory spotlight.

## 3. URL to Access Data Visualization

<https://benhirschy33.github.io/love-data-week-2027/>

## 4. Jan 22 & Feb 12 Showcase Talking Points

### 30-Second Pitch

Every March, fans and selection committees lean heavily on AP Poll rankings and NCAA Tournament seeds—yet human voters often anchor on raw win-loss records instead of possession efficiency and strength of schedule. We built a strictly out-of-sample, walk-forward evaluation across 17,553 Division I women's basketball games (2024–2026) and found that when our pre-game efficiency and roster depth model disagrees with the AP Poll or NCAA seed, the math wins nearly 60% of the time (59.7% across 243 disagreement games). Our interactive web app lets you explore those mispriced teams, test calibrated matchup probabilities, and trace Purdue's 10-year Big Ten trajectory from 2017 to 2026.

### Three Key Empirical Insights

1. **Human Polls Leave Measurable Signal on the Table:** In the 2024–2026 AP-ranked and NCAA Tournament cohort (`n = 2,253` games), the Hybrid Efficiency + Roster model reaches 85.0% accuracy vs. 82.9% for the AP/Seed baseline, winning 59.7% (`145/243` approx.) of disagreement matchups.
2. **Star-Reliance Is a Survivorship Illusion:** Across 524 NCAA Tournament games (2018–2026), in-game top-scorer share difference correlates negatively with winning (`r = -0.22`), tempting post-hoc narratives—but using strictly *pre-game* rolling top-scorer share, that correlation collapses to `r = -0.02` (95% CI for `|r|` delta: `[0.08, 0.27]`), proving balanced roster depth (`bench_points_share`) and game-to-game consistency (`net_eff_std`) are the true pre-game edges (`ΔBrier = -0.008`, `p < 0.001` across 17,553 games).
3. **The Big Ten's Rising Bar & Purdue's Trajectory (2017–2026):** As the Big Ten expanded to 18 teams, the conference median `AdjEM` more than doubled from `+7.85` (2017) to `+16.52` (2026), and the Big Ten NCAA Tournament cutoff rose from `+7.82` to `+15.56`. Purdue rebounded `+5.09` `AdjEM` points in 2026 (`13-17`, `+2.41` `AdjEM`, `#195` D1, `#12` Big Ten SOS at `+10.38`) compared to 2025 (`9-19`, `-2.68`), with Free Throw Rate (`24.7%` vs. `28.6%` in Purdue's 2017 & 2023 tournament seasons) and turnover control (`19.2%` vs. `18.5%`) standing out as key offensive levers.

## 5. BTAA AI Disclosure Log

- **Scope of AI Assistance:** AI coding assistants (Antigravity / LLM agents) were used under human architectural direction to scaffold and refactor the Python analytics pipeline (`src/`), generate TypeScript/React/Apache ECharts UI components (`app/src/`), write unit and Playwright end-to-end tests, and draft documentation.
- **Human Verification & Data Integrity Controls:** All statistical claims, walk-forward temporal splits, paired bootstrap tests, and JSON data contracts (`data/processed/*.json`) were executed deterministically from local `wehoop` NCAA Women's Basketball datasets (`data/raw/`, excluded from version control). Automated CI checks (`pytest`, `ruff`, TypeScript `tsc`, Vitest, Playwright at desktop `1280x800` and mobile `375x812`, `markdownlint-cli2`, and `gitleaks`) validate every change prior to merge.
- **Zero-Leakage Guarantee:** External BartTorvik season-end snapshots are flagged (`is_season_end_snapshot: true`) and strictly excluded from walk-forward model training; AI tools never fabricated or interpolated underlying game records.
