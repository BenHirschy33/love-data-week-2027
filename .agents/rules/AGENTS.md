<!-- aligned-with: github-repo-template@v1.0.0 | agent-setup@v3.0.1 -->

# AGENTS.md

Repository-specific instructions for **Love Data Week 2027 — Boiler Up, Hammer Data Challenge** (`BenHirschy33/love-data-week-2027`).

## Architecture

1. **Python Analytics (`src/`)**: SportsDataverse-native analytics pipeline using `duckdb`, `polars`, `pandas`, `pyarrow`, `scikit-learn`, and `scipy` to ingest local NCAA Women's Basketball datasets (`data/raw/`, gitignored) and produce static JSON data contracts.
2. **Static Data Contracts (`data/processed/*.json`)**: Versioned, lightweight JSON outputs consumed directly by the frontend. Raw data files (`.parquet`, `.csv`, `.tsv`, `.zip`) and `.env*` secrets must never be committed.
3. **Interactive Frontend (`app/`)**: Vite + React + TypeScript + Apache ECharts static web application deployed to GitHub Pages.

## Verified Commands

### Python (`uv`, Python 3.12)

```bash
uv sync --dev
uv run ruff check .
uv run ruff format --check .
uv run pytest -v
```

### Frontend (`app/`)

```bash
npm run typecheck
npm run test:unit
npm run build
npx playwright test
```

## Statistical & Data Integrity Rules

- **Zero-Leakage Walk-Forward Validation**: All predictive or evaluative models must use strict temporal / walk-forward splits (train only on games/seasons prior to the evaluation window). Never leak future game outcomes, post-game box scores, or tournament seeding into pre-game features.
- **No Raw Data or Secrets in Git**: Keep `data/raw/` local-only and `.env*` files untracked (only `.env.example` with empty keys is permitted). CI enforces this with tracked-file checks and `gitleaks`.
