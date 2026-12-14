//! Market definitions and paid-reach estimation.
//!
//! CPM = cost per 1,000 impressions, USD. The defaults are planning-level
//! ranges from public industry benchmarks for short-form video in feed ads.
//! They are heuristics, not guarantees - tune them with your own historical
//! delivery data (the Insights module accumulates it automatically).

use crate::spec::{MarketDef, ReachEstimate};
use std::collections::HashMap;

fn m(
    code: &str,
    name: &str,
    countries: &[&str],
    cpm: &[(&str, f64, f64)],
    like: &[(&str, f64, f64)],
) -> MarketDef {
    MarketDef {
        code: code.into(),
        name: name.into(),
        countries: countries.iter().map(|s| s.to_string()).collect(),
        cpm: cpm.iter().map(|(p, a, b)| (p.to_string(), (*a, *b))).collect(),
        like_rate: like.iter().map(|(p, a, b)| (p.to_string(), (*a, *b))).collect(),
    }
}

/// Planning-level market defaults.
pub fn markets() -> Vec<MarketDef> {
    vec![
        m("US", "United States", &["US"], &[
            ("tiktok", 6.0, 12.0),
            ("youtube", 9.0, 16.0),
            ("youtube_shorts", 3.0, 8.0),
            ("meta", 4.0, 9.0),
        ], &[
            ("tiktok", 0.04, 0.08),
            ("youtube", 0.02, 0.04),
            ("youtube_shorts", 0.03, 0.06),
            ("meta", 0.02, 0.05),
        ]),
        m("EU", "European Union", &[
            "DE", "FR", "IT", "ES", "NL", "BE", "IE", "PL", "SE", "DK", "FI", "AT", "PT", "CZ", "RO",
        ], &[
            ("tiktok", 4.0, 9.0),
            ("youtube", 6.0, 12.0),
            ("youtube_shorts", 2.5, 6.0),
            ("meta", 3.0, 7.0),
        ], &[
            ("tiktok", 0.03, 0.07),
            ("youtube", 0.015, 0.03),
            ("youtube_shorts", 0.025, 0.05),
            ("meta", 0.02, 0.04),
        ]),
        m("UK", "United Kingdom", &["GB"], &[
            ("tiktok", 5.0, 10.0),
            ("youtube", 7.0, 13.0),
            ("youtube_shorts", 2.5, 7.0),
            ("meta", 3.5, 8.0),
        ], &[
            ("tiktok", 0.035, 0.075),
            ("youtube", 0.018, 0.035),
            ("youtube_shorts", 0.025, 0.055),
            ("meta", 0.02, 0.045),
        ]),
    ]
}

pub fn market(code: &str) -> Option<MarketDef> {
    markets().into_iter().find(|x| x.code.eq_ignore_ascii_case(code))
}

/// Estimate paid reach: views = spend / CPM x 1000.
pub fn estimate(platform: &str, spend: f64, code: &str) -> Option<ReachEstimate> {
    let mk = market(code)?;
    let (cmin, cmax) = *mk.cpm.get(platform)?;
    let (lmin, lmax) = *mk.like_rate.get(platform).unwrap_or(&(0.02, 0.05));
    let cmid = (cmin + cmax) / 2.0;
    let lmid = (lmin + lmax) / 2.0;
    Some(ReachEstimate {
        platform: platform.to_string(),
        market: mk.code.clone(),
        spend,
        cpm_min: cmin,
        cpm_max: cmax,
        views_min: spend / cmax * 1000.0,
        views_expected: spend / cmid * 1000.0,
        views_max: spend / cmin * 1000.0,
        likes_expected: spend / cmid * 1000.0 * lmid,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reach_scales_linearly() {
        let a = estimate("tiktok", 100.0, "US").unwrap();
        let b = estimate("tiktok", 200.0, "US").unwrap();
        assert!((a.views_expected * 2.0 - b.views_expected).abs() < 1.0);
    }

    #[test]
    fn unknown_platform_is_none() {
        assert!(estimate("myspace", 100.0, "US").is_none());
    }
}
