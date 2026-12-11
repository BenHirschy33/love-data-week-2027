# Love Data Week 2027 — Boiler Up, Hammer Data Challenge

Purdue University **Boiler Up, Hammer Data Challenge** (Love Data Week 2027) project exploring the official NCAA Women's Basketball dataset (`v1.0.0`).

- **Submission Deadline:** December 11, 2026 (11:59 PM)
- **Purdue Showcase:** January 22, 2027
- **BTAA Data Viz Championship:** February 8–12, 2027

## Highlights (`v1.0.0`)

- **Tab 1 — Takeaways & Official Ranking Blind Spots:** Empirical audit of 4 official ranking systems (`AP/Seed`, `NET/WAB`, `NCAA RPI`, `Elo`) across 2,253 ranked & tournament games (2024–2026), conference pricing bias charts, the Star-Reliance pre-game vs. in-game illusion (`r = -0.22 -> -0.02`), and one-click hole-filling recipes.
- **Tab 2 — 20-Signal Ranking & Bracket Lab:** Interactive 100%-budget simplex recipe builder across Group A (4 Official Rankings), Group B (6 On-Court Stats), and Group C (10 Context & Intangibles) with context switching (`Regular Season`, `Conference Tournaments`, `March Madness`), exact & Monte Carlo (10,000-sim) ESPN bracket scoring, and custom recipe JSON export.
- **Tab 3 — National -> Conference -> Team Mispricing Explorer:** Seamless drill-down across 3,519 team-seasons (`2017–2026`), 5 baseline toggles (`AP/Seed`, `NET/WAB`, `NCAA RPI`, `Elo`, `Raw Win-Loss %`), searchable team selector, and an inline 10-year **Purdue & Big Ten** trajectory spotlight.
- **Tab 4 — Historical & What-If Matchup Simulator:** Filterable notable games selector (`All Notable`, `Biggest Upsets`, `March Madness`, `Big Ten & Purdue Games`) with actual final scores, pre-game pick accuracy across all 4 official systems + your active recipe, and a grouped 20-signal attribution table.

## 3-Repo Lineage

1. **`BenHirschy33/mm-bracket-flow` (March 2026 Prototype):** Initial March Madness bracket-flow visualization concept.
2. **`BenHirschy33/love-data-week-2027` (`v1.0.0`):** Strictly pre-game, zero-leakage SportsDataverse (`wehoop`) analytics engine and 4-tab interactive dashboard built for Purdue Love Data Week 2027 & the BTAA Data Viz Championship.
3. **`Hoops Engine` (Post-Competition Roadmap):** Portable `wehoop` (NCAAW) + `hoopR` (NCAAM) multi-season forecasting and bracket optimization engine.

## Directory Structure

```text
├── .github/        # CI workflows, PR template, and issue templates
├── app/            # Vite + React + TypeScript + ECharts static web app
│   ├── src/
│   │   ├── components/  # RankingLab, MispricingExplorer, MatchupSimulator, PurdueSpotlight
│   │   ├── utils/       # rankingEngine, matchupSimulation, analytics
│   │   └── data/        # Typed JSON contract loaders
│   └── tests/           # Vitest unit tests & Playwright E2E suite
├── data/
│   ├── raw/        # Official Box dataset (gitignored; stored locally or in Colab/Drive)
│   └── processed/  # Versioned static JSON data contracts consumed by app/
├── docs/           # Competition docs, submission packet, and showcase materials
│   ├── COMPETITION_GUIDE.md  # Live-linked guide across Purdue & BTAA stages
│   ├── PROJECT_OPTIONS.md    # Verified dataset findings and ranked project options
│   └── SUBMISSION_PACKET.md  # Ready-to-paste Purdue & BTAA submission materials
├── src/            # Reusable Python analytics pipeline
│   ├── benchmark.py  # Walk-forward evaluation & paired bootstrap tests
│   ├── efficiency.py # Possession-adjusted efficiency & SOS solver
│   ├── explore.py    # DuckDB / PyArrow schema, row count, and season profiler
│   ├── export.py     # Static JSON contract exporter
│   ├── loader.py     # Zero-leakage wehoop data loader
│   ├── ranking_lab.py # 10-ingredient simplex optimizer & preset builder
│   └── roster.py     # 2006–2026 athlete_id homegrown vs. transfer features
├── tests/          # Python unit tests (pytest)
├── pyproject.toml  # Python dependencies and project configuration (uv / pip)
└── ruff.toml       # Python lint & formatting configuration
```

## Quickstart

1. Place the official NCAA Women's Basketball dataset files in `data/raw/` (gitignored).
2. Install dependencies and run the Python checks:

   ```bash
   uv sync --dev
   uv run ruff check .
   uv run pytest -v
   ```

3. Run the frontend locally:

   ```bash
   cd app
   npm ci
   npm run typecheck
   npm run test:unit
   npm run build
   npx playwright test
   ```

## Development Workflow

- Work on feature branches and merge into `main` via Pull Request (never commit directly to `main`).
- GitHub Actions runs **CI** ([ci.yml](.github/workflows/ci.yml)) on every PR and **Deploy Pages** ([deploy-pages.yml](.github/workflows/deploy-pages.yml)) on `main`.
- Raw datasets belong in `data/raw/` locally (or Google Drive/Colab) and are excluded from git via `.gitignore`.
