# Love Data Week 2027 — Submission Packet

Ready-to-paste submission materials for the Purdue University **Boiler Up, Hammer Data Challenge** and the **Big Ten Academic Alliance (BTAA) Data Viz Championship** (<https://forms.cloud.microsoft/r/WUdY0XHRFQ>).

## 1. Data Visualization Title (Microsoft Form Page 2)

Strictly Pre-Game Predictions: 20-Signal Ranking Lab, Poll Blind Spots & Bracket Simulator in NCAA Women's Basketball

## 2. Short Description of Data Visualization (Microsoft Form Page 2)

An interactive, zero-leakage walk-forward analytics dashboard (`v1.0.0`) evaluating 17,553 Division I NCAA Women's Basketball games (2024–2026), 802 conference tournament games, and 524 NCAA Tournament games across 8 tournaments (2018–2026). Using SportsDataverse (`wehoop`) possession-adjusted efficiency (`AdjEM = AdjO - AdjD`), strength-of-schedule adjustments, and `2006–2026` `athlete_id` roster histories, the 4-tab app lets visitors: (1) audit blind spots across `AP/Seed`, `NET/WAB`, `NCAA RPI`, and `Elo` and load hole-filling recipes; (2) build custom 100%-budget **20-Signal Ranking & Bracket Lab** recipes with 10,000-sim Monte Carlo ESPN bracket scoring; (3) drill down from National to Conference to Team across 3,519 team-seasons (`2017–2026`) and Purdue's 10-year Big Ten trajectory; and (4) test 774 notable historical games in the **Matchup Simulator**. Across 2,253 AP-ranked and NCAA Tournament matchups (2024–2026), our pre-game Hybrid Roster model achieves 85.0% accuracy (0.1024 Brier) vs. 83.3% (0.1275 Brier) for the AP/Seed baseline.

## 3. URL to Access Data Visualization

<https://benhirschy33.github.io/love-data-week-2027/>

## 4. 3-Repo Lineage & Roadmap

1. **`BenHirschy33/mm-bracket-flow` (March 2026 Prototype):** Initial interactive March Madness bracket-flow visualization concept.
2. **`BenHirschy33/love-data-week-2027` (`v1.0.0`, Current):** Strictly pre-game, zero-leakage SportsDataverse (`wehoop`) analytics engine, 20-signal simplex optimizer, exact + Monte Carlo bracket DP, and 4-tab dashboard.
3. **`Hoops Engine` (Post-Competition Roadmap):** Portable `wehoop` (NCAAW) and `hoopR` (NCAAM) multi-season forecasting and bracket optimization engine.

## 5. Jan 22 & Feb 12 Showcase Talking Points

### 30-Second Pitch

Every March, fans and selection committees lean heavily on AP Poll rankings, NET, RPI, and tournament seeds—yet every official system leaves predictable blind spots. We built a strictly pre-game, zero-leakage evaluation across 17,553 Division I women's basketball games (2024–2026) and 524 NCAA Tournament games (2018–2026), turning it into a 4-tab **20-Signal Ranking & Bracket Lab**. Our pre-game Hybrid Roster model beats the AP/Seed baseline in ranked & tournament matchups (85.0% vs. 83.3% accuracy, 0.1024 vs. 0.1275 Brier), while our **Best Bracket Score** recipe averages 976.1 expected ESPN points (1,167.5 modal) across 8 tournaments and lets visitors trace Purdue's 10-year Big Ten trajectory from 2017 to 2026.

### Three Key Empirical Insights

1. **Every Official Ranking System Has Measurable Blind Spots (`n = 2,253` Ranked & Tourney Games, 2024–2026):** `Elo` leads official baselines at 84.5% accuracy (350 upsets, 15.5% upset rate), followed by `AP/Seed` at 83.3% (376 upsets, 16.7%), `NET/WAB` at 80.3% (445 upsets, 19.8%), and `NCAA RPI` at 79.1% (472 upsets, 21.0%). Blending Group B on-court stats and Group C context/intangibles in the **20-Signal Ranking Lab** improves full-D1 regular-season accuracy (`n = 16,332`) to 75.8% (0.1608 Brier) and wins 71.3% of disagreements with AP/Seed, while **Best Bracket Score** achieves 976.1 mean expected ESPN bracket points across 8 NCAA Tournaments (10,000 Monte Carlo sims).
2. **Star-Reliance Is a Survivorship Illusion, While Homegrown Continuity & Depth Matter:** Across 524 NCAA Tournament games (2018–2026), in-game top-scorer share difference correlates negatively with winning (`r = -0.218`), tempting post-hoc hero-ball narratives—but using strictly *pre-game* rolling top-scorer share, that correlation collapses to `r = -0.022` (delta `+0.196`, 95% CI `[0.082, 0.267]`). Adding pre-game roster and context signals lowers Brier score across all 17,553 D1 games by `0.0080` (`p < 0.001`).
3. **All-D1 Mispricing & Purdue's Big Ten Trajectory (2017–2026):** Across 3,519 D1 team-seasons (`2017–2026`), visitors can compare their custom 20-signal recipe against `AP/Seed`, `NET/WAB`, `NCAA RPI`, `Elo`, or `Raw Win-Loss %`, and inspect Purdue's 10-year Big Ten trajectory (`13-17` in 2026, `#10` Big Ten SOS, `13.19` AdjEM gap to the rising Big Ten NCAA Tournament cutoff).

## 6. BTAA AI Disclosure Log

- **Scope of AI Assistance:** AI coding assistants (Antigravity / LLM agents) were used under human architectural direction to build and refactor the Python analytics pipeline (`src/`), TypeScript/React/Apache ECharts UI components (`app/src/`), Vitest unit tests, Playwright end-to-end tests, and documentation.
- **Human Verification & Data Integrity Controls:** All statistical claims, walk-forward temporal splits, paired bootstrap tests, bracket DP evaluations, and JSON data contracts (`data/processed/*.json`) were executed deterministically from local `wehoop` NCAA Women's Basketball datasets (`data/raw/`, excluded from version control). Automated CI checks (`pytest`, `ruff`, TypeScript `tsc`, Vitest, Playwright at desktop `1280x800` and mobile `375x812`, `markdownlint-cli2`, and `gitleaks`) validate every change prior to merge.
- **Zero-Leakage Guarantee:** External BartTorvik season-end snapshots are flagged (`is_season_end_snapshot: true`) and strictly excluded from walk-forward model training; AI tools never fabricated or interpolated underlying game records.
