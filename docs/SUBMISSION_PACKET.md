# Love Data Week 2027 — Submission Packet

Ready-to-paste submission materials for the Purdue University **Boiler Up, Hammer Data Challenge** and the **Big Ten Academic Alliance (BTAA) Data Viz Championship** (<https://forms.cloud.microsoft/r/WUdY0XHRFQ>).

## 1. Data Visualization Title (Microsoft Form Page 2)

Strictly Pre-Game Predictions: 20-Signal Ranking Lab, Poll Blind Spots & Bracket Simulator in NCAA Women's Basketball

## 2. Short Description of Data Visualization (Microsoft Form Page 2)

An interactive, zero-leakage walk-forward analytics dashboard (`v1.0.0`) evaluating 17,553 Division I NCAA Women's Basketball games (16,332+ regular-season, 802 conference tournament, and 524 NCAA Tournament games across 8 tournaments, 2018–2026). Using SportsDataverse (`wehoop`) possession-adjusted efficiency (`AdjEM = AdjO - AdjD`), strength-of-schedule adjustments, and `2006–2026` `athlete_id` roster histories, the 4-tab app lets visitors: (1) audit probabilistic blind spots across `AP/Seed` (2,253 ranked/seeded matchups), `NET/WAB`, `NCAA RPI`, and `Elo`, inspect contextual/roster balance, and trace Purdue's 2017–2026 Big Ten blueprint; (2) build custom 100%-budget **20-Signal Ranking & Bracket Lab** recipes with 10,000-sim Monte Carlo ESPN bracket scoring; (3) drill down from National to Conference to Team across 3,519 team-seasons (`2017–2026`) and Purdue's 10-year Big Ten trajectory; and (4) test 774 notable historical games in the **Matchup Simulator**. Across 2,253 AP-ranked and NCAA Tournament matchups (2024–2026), our pre-game Hybrid Roster model achieves 85.0% accuracy (0.1024 Brier) vs. 83.3% (0.1275 Brier) for the AP/Seed baseline.

## 3. URL to Access Data Visualization

<https://benhirschy33.github.io/love-data-week-2027/>

## 4. 3-Repo Lineage & Roadmap

1. **`BenHirschy33/mm-bracket-flow` (March 2026 Prototype):** Initial interactive March Madness bracket-flow visualization concept.
2. **`BenHirschy33/love-data-week-2027` (`v1.0.0`, Current):** Strictly pre-game, zero-leakage SportsDataverse (`wehoop`) analytics engine, 20-signal simplex optimizer, exact + Monte Carlo bracket DP, and 4-tab dashboard.
3. **`Hoops Engine` (Post-Competition Roadmap):** Portable `wehoop` (NCAAW) and `hoopR` (NCAAM) multi-season forecasting and bracket optimization engine.

## 5. Jan 22 & Feb 12 Showcase Talking Points

### 30-Second Pitch

Every March, fans and selection committees lean heavily on AP Poll rankings, NET, RPI, and tournament seeds—yet no single system captures every probabilistic edge. We built a strictly pre-game, zero-leakage evaluation across 17,553 Division I women's basketball games (16,332+ regular-season and 524 NCAA Tournament games, 2018–2026), turning it into a 4-tab **20-Signal Ranking & Bracket Lab**. While `AP/Seed` covers 2,253 ranked and seeded matchups, our all-D1 Hybrid Roster model evaluates every D1 game and beats the `AP/Seed` baseline in ranked & tournament matchups (85.0% vs. 83.3% accuracy, 0.1024 vs. 0.1275 Brier), while our **Best Bracket Score** recipe averages 976.1 expected ESPN points (1,167.5 modal) across 8 tournaments and maps Purdue's 10-year Big Ten blueprint from 2017 to 2026.

### Three Key Empirical Insights

1. **Official Ranking Blind Spots & Probabilistic Offsets (`n = 2,253` Ranked & Tourney Games vs. `16,332+` All-D1 Regular-Season Games):** `Elo` leads official baselines at 84.5% accuracy (350 upsets; updates daily for margin & opponent strength, but blind to roster structure and shooting profile), followed by `AP/Seed` at 83.3% (376 upsets; over-anchors on W-L records and lags efficiency surges), `NET/WAB` at 80.3% (445 upsets; ignores margin-of-victory efficiency), and `NCAA RPI` at 79.1% (472 upsets; `25/50/25` win-rate math only). Blending Group B on-court stats and Group C context/intangibles in the **20-Signal Ranking Lab** improves full-D1 regular-season accuracy (`n = 16,332`) to 75.8% (0.1608 Brier) and wins 71.3% of disagreements with `AP/Seed`, while **Best Bracket Score** achieves 976.1 mean expected ESPN bracket points across 8 NCAA Tournaments (10,000 Monte Carlo sims).
2. **Contextual & Roster Balance Over Raw Box-Score Narratives:** High bench share is not automatically better (it can also signal lacking a go-to scorer), while post-hoc "too reliant on one star" narratives collapse pre-game (`r = -0.218` in-game vs. `r = -0.022` pre-game across 524 NCAA Tournament games; delta `+0.196`, 95% CI `[0.082, 0.267]`). Meanwhile, close-game composure (`<= 6` pts) and road/neutral poise (`69.0%` regular-season / `64.9%` March Madness solo accuracy) separate resilient teams, and roster continuity shifts across the calendar—homegrown returning chemistry leads early in the Regular Season (`61.0%` vs. `54.1%` transfer), while transfer-heavy rosters catch up by March Madness (`56.1%` vs. `50.6%`). Adding pre-game roster and context signals lowers Brier score across all 17,553 D1 games by `0.0080` (`p < 0.001`).
3. **All-D1 Mispricing & Purdue's Multi-Year Big Ten Blueprint (2017–2026 Going Forward):** Across 3,519 D1 team-seasons (`2017–2026`), visitors can compare their custom 20-signal recipe against `AP/Seed`, `NET/WAB`, `NCAA RPI`, `Elo`, or `Raw Win-Loss %`, and trace Purdue's 10-year arc from NCAA Tournament seasons in 2017 (`22-12`, `+8.20` AdjEM, `86.90` AdjD) and 2023 (`19-10`, `+8.17` AdjEM, `88.62` AdjD) to 2026 (`13-17`, `+2.41` AdjEM, `#10` Big Ten SOS). With the Big Ten's NCAA Tournament bar more than doubling (`+7.63` in 2017 to `+15.60` AdjEM in 2026, leaving a `13.19` AdjEM gap), Purdue's repeatable levers going forward center on **Defensive Efficiency (`AdjD`)**, **eFG% shooting margin**, **road/neutral execution**, and **balanced scoring**.

## 6. BTAA AI Disclosure Log

- **Scope of AI Assistance:** AI coding assistants (Antigravity / LLM agents) were used under human architectural direction to build and refactor the Python analytics pipeline (`src/`), TypeScript/React/Apache ECharts UI components (`app/src/`), Vitest unit tests, Playwright end-to-end tests, and documentation.
- **Human Verification & Data Integrity Controls:** All statistical claims, walk-forward temporal splits, paired bootstrap tests, bracket DP evaluations, and JSON data contracts (`data/processed/*.json`) were executed deterministically from local `wehoop` NCAA Women's Basketball datasets (`data/raw/`, excluded from version control). Automated CI checks (`pytest`, `ruff`, TypeScript `tsc`, Vitest, Playwright at desktop `1280x800` and mobile `375x812`, `markdownlint-cli2`, and `gitleaks`) validate every change prior to merge.
- **Zero-Leakage Guarantee:** External BartTorvik season-end snapshots are flagged (`is_season_end_snapshot: true`) and strictly excluded from walk-forward model training; AI tools never fabricated or interpolated underlying game records.
