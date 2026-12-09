## Summary

<!-- Briefly describe what this PR changes and why. -->

## Linked Issue

Closes #

## Why This Design

<!-- Explain key architectural choices, trade-offs, and alternatives considered. -->

## Verification

- [ ] No `.env`, secrets, or raw datasets (`data/raw/*`, `.parquet`, `.csv`, `.tsv`, `.zip`) committed
- [ ] Local checks pass (`uv run ruff check .`, `uv run ruff format --check .`, `uv run pytest -v`, and frontend checks if applicable)
- [ ] All CI checks pass (`Markdown Lint`, `Secret Scan`, `Python Lint & Test`, `Frontend CI`)
- [ ] Browser / end-to-end verification completed (when UI or frontend behavior is changed)
