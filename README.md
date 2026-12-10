# Love Data Week 2027 — Boiler Up, Hammer Data Challenge

Purdue University **Boiler Up, Hammer Data Challenge** (Love Data Week 2027) project exploring the official NCAA Women's Basketball dataset (`v0.2.0`).

- **Submission Deadline:** December 11, 2026 (11:59 PM)
- **Purdue Showcase:** January 22, 2027
- **BTAA Data Viz Championship:** February 8–12, 2027

## Highlights (`v0.2.0`)

- **10-Ingredient Ranking Lab:** Interactive 100%-budget simplex recipe builder with domain presets (`Ranked & Tourney Optimal`, `Overall D1`, `March Madness Optimal`, `Power 4`, `Mid-Major`) and `Solo 100%` factor benchmarks.
- **All-362-Teams Mispricing Explorer:** Live rank-shift comparison against AP/Seed priors, conference mispricing summaries, and an inline 10-year **Purdue & Big Ten** trajectory spotlight (`2017–2026`).
- **4-System Matchup Simulator:** Head-to-head pre-game win probability across 4 ranking systems with a 10-ingredient attribution breakdown.
- **Homegrown vs. Transfer Portal History:** Strictly pre-game `2006–2026` `athlete_id` tracking separating returning continuity from incoming transfer experience.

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
