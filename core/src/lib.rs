//! openboost-core - the OpenBoost decision engine.
//!
//! Compiled to WASM for the browser with:
//!   wasm-pack build --target web --out-dir ../website/src/wasm
//!
//! The TypeScript app ships a parity implementation (website/src/engine.ts)
//! and can swap in this WASM build when present. Keep both in sync - the
//! Rust implementation is the source of truth.

use wasm_bindgen::prelude::*;

mod budget;
mod optimizer;
mod spec;
mod targeting;

#[wasm_bindgen]
pub fn allocate_budget(arms_json: String, total: f64, seed: u64) -> String {
    let arms: Vec<spec::Arm> = serde_json::from_str(&arms_json).unwrap_or_default();
    serde_json::to_string(&budget::allocate(&arms, total, seed)).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn reach_estimate(platform: String, spend: f64, market: String) -> String {
    match targeting::estimate(&platform, spend, &market) {
        Some(e) => serde_json::to_string(&e).unwrap_or_else(|_| "null".into()),
        None => "null".into(),
    }
}

#[wasm_bindgen]
pub fn markets_json() -> String {
    serde_json::to_string(&targeting::markets()).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn specs_json() -> String {
    serde_json::to_string(&optimizer::specs()).unwrap_or_else(|_| "[]".into())
}

#[wasm_bindgen]
pub fn compliance_json(platform: String, facts_json: String) -> String {
    match serde_json::from_str::<spec::VideoFacts>(&facts_json) {
        Ok(f) => match optimizer::compliance(&platform, &f) {
            Some(r) => serde_json::to_string(&r).unwrap_or_else(|_| "null".into()),
            None => "null".into(),
        },
        Err(_) => "null".into(),
    }
}

#[wasm_bindgen]
pub fn best_windows(platform: String, market: String) -> String {
    serde_json::to_string(&optimizer::best_windows(&platform, &market))
        .unwrap_or_else(|_| "[]".into())
}
