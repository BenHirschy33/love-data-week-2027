# Love Data Week 2027 — Submission Packet

Ready-to-paste submission materials for the Purdue University **Boiler Up, Hammer Data Challenge** and the **Big Ten Academic Alliance (BTAA) Data Viz Championship** (<https://forms.cloud.microsoft/r/WUdY0XHRFQ>).

## 1. Data Visualization Title

Strictly Pre-Game Predictions: Interactive Ranking Lab & Poll Mispricing in NCAA Women's Basketball

## 2. Short Description of Data Visualization

An interactive, zero-leakage walk-forward analytics dashboard (`v0.2.0`) evaluating 17,553 Division I NCAA Women's Basketball games (2024–2026) and 524 NCAA Tournament games (2018–2026). Using SportsDataverse (`wehoop`) possession-adjusted efficiency (`AdjEM = AdjO - AdjD`), strength-of-schedule adjustments, and `2006–2026` `athlete_id` roster histories (separating homegrown returning minutes from transfer portal experience), the app lets users build their own 100%-budget 10-ingredient ranking recipe in the **Ranking Lab**, explore where AP Poll voters and NCAA Tournament seeds misprice all 362 Division I teams in the **Mispricing Explorer**, and test 4-system head-to-head probabilities with 10-ingredient attribution in the **Matchup Simulator**. Across 2,253 AP-ranked and NCAA Tournament matchups (2024–2026), the ML Optimal 10-ingredient recipe achieves 84.6% accuracy (vs. 82.9% AP/Seed baseline) and wins 57.1% of disagreement games.

## 3. URL to Access Data Visualization

<https://benhirschy33.github.io/love-data-week-2027/>

## 4. Jan 22 & Feb 12 Showcase Talking Points

### 30-Second Pitch

Every March, fans and selection committees lean heavily on AP Poll rankings and NCAA Tournament seeds—yet human voters often anchor on raw win-loss records instead of possession efficiency, strength of schedule, and roster continuity. We built a strictly pre-game, zero-leakage evaluation across 17,553 Division I women's basketball games (2024–2026) and turned it into a live **10-Ingredient Ranking Lab**. Our ML Optimal recipe beats the AP Poll and NCAA Seed baseline (84.6% vs. 82.9%) and wins 57.1% of disagreement games—while letting visitors tune all 10 ingredients, inspect all 362 D1 teams, and trace Purdue's 10-year Big Ten trajectory from 2017 to 2026.

### Three Key Empirical Insights

1. **10-Ingredient Ranking Lab Beats Human Polls Pre-Game:** In the 2024–2026 AP-ranked and NCAA Tournament cohort (`n = 2,253` games), the 100%-budget simplex-optimized recipe reaches 84.6% accuracy vs. 82.9% for the 100% AP/Seed baseline, winning 57.1% of disagreement matchups—while Stat-Only (`Overall D1`, `n = 17,553`) achieves 75.6% accuracy and 71.5% on disagreements without any poll priors.
2. **Star-Reliance Is a Survivorship Illusion, While Homegrown Continuity & Depth Matter:** Across 524 NCAA Tournament games (2018–2026), in-game top-scorer share difference correlates negatively with winning (`r = -0.22`), tempting post-hoc narratives—but using strictly *pre-game* rolling top-scorer share, that correlation collapses to `r = -0.02` (95% CI for `|r|` delta: `[0.08, 0.27]`). Tracking `2006–2026` `athlete_id` histories before tip-off isolates homegrown returning continuity from transfer portal experience alongside balanced bench depth (`bench_points_share`) and game-to-game consistency (`net_eff_std`).
3. **All-362-Teams Mispricing & Purdue's Big Ten Trajectory (2017–2026):** As the Big Ten expanded to 18 teams, the conference median `AdjEM` more than doubled from `+7.85` (2017) to `+16.52` (2026), and the Big Ten NCAA Tournament cutoff rose from `+7.82` to `+15.56`. Using the live **Purdue & Big Ten** explorer, visitors can compare all 362 D1 teams under any custom recipe and trace Purdue's `+5.09` `AdjEM` rebound in 2026 (`13-17`, `+2.41` `AdjEM`, `#12` Big Ten SOS at `+10.38`) vs. 2025 (`9-19`, `-2.68`).

## 5. BTAA AI Disclosure Log

- **Scope of AI Assistance:** AI coding assistants (Antigravity / LLM agents) were used under human architectural direction to scaffold and refactor the Python analytics pipeline (`src/`), generate TypeScript/React/Apache ECharts UI components (`app/src/`), write unit and Playwright end-to-end tests, and draft documentation.
- **Human Verification & Data Integrity Controls:** All statistical claims, walk-forward temporal splits, paired bootstrap tests, and JSON data contracts (`data/processed/*.json`) were executed deterministically from local `wehoop` NCAA Women's Basketball datasets (`data/raw/`, excluded from version control). Automated CI checks (`pytest`, `ruff`, TypeScript `tsc`, Vitest, Playwright at desktop `1280x800` and mobile `375x812`, `markdownlint-cli2`, and `gitleaks`) validate every change prior to merge.
- **Zero-Leakage Guarantee:** External BartTorvik season-end snapshots are flagged (`is_season_end_snapshot: true`) and strictly excluded from walk-forward model training; AI tools never fabricated or interpolated underlying game records.
