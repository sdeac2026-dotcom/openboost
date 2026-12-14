# Contributing to OpenBoost

Thanks for helping build the client-side growth platform.

## Dev setup

```bash
git clone https://github.com/sdeac2026-dotcom/openboost.git
cd openboost
npm install
npm run typecheck
npm run build      # rebuilds docs/ — commit the result (Pages serves it)
```

Rust core:

```bash
cd core
cargo test
wasm-pack build --target web --out-dir ../website/src/wasm
```

## Ground rules

- **No engagement automation.** Any PR that simulates views, likes, follows or comments will be rejected. We optimize real signals and buy official ad inventory — nothing else.
- **Keep it client-side.** New features must work from a static host with no mandatory backend. The optional relay may only pass OAuth exchanges through.
- **Keep parity.** If you change the math in `core/` (budget bandit, targeting, AutoFit), mirror it in `website/src/engine.ts` — the TS build is what ships by default.
- **Don't commit build output.** CI builds and commits `docs/` automatically on merge to `main` — the Pages site updates itself. (No lockfile is committed either; deps are just esbuild + typescript.)
- Small PRs, clear descriptions, tests for new math.

## Contribution license grant

OpenBoost is dual-licensed (AGPL-3.0-only plus a commercial license — see [LICENSE-NOTICE.md](LICENSE-NOTICE.md)). By submitting a pull request you agree that:

1. your contribution is licensed under AGPL-3.0-only, and
2. you grant the project owners the non-exclusive, perpetual right to include your contribution in the commercial license offering.

This is what allows the project to fund itself while staying open source.
