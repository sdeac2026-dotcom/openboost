# openboost-core (Rust / WASM)

The decision engine: budget bandit, market targeting, paid-reach estimation and AutoFit compliance checks. Same algorithms as the TypeScript fallback in `website/src/engine.ts` - Rust is the source of truth, TS is the parity build that ships by default so the static site works without a compile step.

## Build for the browser

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
wasm-pack build --target web --out-dir ../website/src/wasm
```

The compiled module exports:

| export | purpose |
| --- | --- |
| `allocate_budget(arms_json, total, seed)` | Thompson-sampling split of a budget across platforms |
| `reach_estimate(platform, spend, market)` | views / likes projection from CPM ranges |
| `markets_json()` / `specs_json()` | market and platform spec tables |
| `compliance_json(platform, facts_json)` | AutoFit compliance report for a video file |
| `best_windows(platform, market)` | ranked publish windows |

## Test

```bash
cargo test
```

## Parity

`budget::allocate` and the TS `allocateBudget` must agree statistically: same Gamma(shape = 1 + views/1000, rate = 1 + spend/100) posteriors, same 15% exploration reserve, same proportional split. A parity test suite is on the roadmap (`core/tests/parity.rs` compares against fixtures generated from the TS engine).
