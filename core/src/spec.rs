//! Shared data types for the OpenBoost decision engine.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// One "arm" of the budget bandit: a platform's historical performance.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Arm {
    pub platform: String,
    /// Total USD spent on this arm.
    pub spend: f64,
    /// Total views observed for that spend.
    pub views: f64,
    /// Total likes observed for that spend.
    pub likes: f64,
}

/// A suggested budget allocation for one arm.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Allocation {
    pub platform: String,
    /// USD to spend on this arm.
    pub amount: f64,
    /// Normalized weight (sums to 1 across all allocations).
    pub weight: f64,
    /// Thompson-sampled efficiency (views per $100) for this round.
    pub sampled_rate: f64,
}

/// A target market with planning-level CPM / engagement ranges.
/// Ranges are planning heuristics from public industry benchmarks - tune them
/// with your own historical data before trusting a projection.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketDef {
    pub code: String,
    pub name: String,
    pub countries: Vec<String>,
    /// platform -> (min CPM USD, max CPM USD)
    pub cpm: HashMap<String, (f64, f64)>,
    /// platform -> (min like-rate, max like-rate) as a fraction of views
    pub like_rate: HashMap<String, (f64, f64)>,
}

/// Reach estimate for a paid boost.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReachEstimate {
    pub platform: String,
    pub market: String,
    pub spend: f64,
    pub cpm_min: f64,
    pub cpm_max: f64,
    pub views_min: f64,
    pub views_expected: f64,
    pub views_max: f64,
    pub likes_expected: f64,
}

/// Raw facts about a video file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoFacts {
    pub width: u32,
    pub height: u32,
    pub duration_sec: f64,
    pub size_bytes: f64,
}

/// Safe-zone insets as fractions of width/height (UI overlays, captions, CTA).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SafeZones {
    pub top: f64,
    pub bottom: f64,
    pub left: f64,
    pub right: f64,
}

/// Per-platform algorithmic spec the AutoFit engine checks against.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformSpec {
    pub id: String,
    pub label: String,
    pub aspect: (u32, u32),
    pub min_width: u32,
    pub min_height: u32,
    pub max_duration_sec: u32,
    pub recommended_duration_sec: u32,
    pub recommended_bitrate_mbps: f64,
    pub safe: SafeZones,
    /// Seconds before most drop-off happens - the "hook" window.
    pub hook_sec: u32,
    pub notes: Vec<String>,
}

/// A compliance finding for one spec.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Issue {
    pub level: String, // "error" | "warn" | "info"
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComplianceReport {
    pub platform: String,
    /// 0..100
    pub score: u32,
    pub compliant: bool,
    pub issues: Vec<Issue>,
}

/// Suggested publish window. Hours are the target market's local time.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublishWindow {
    pub day: String,
    pub hour: u32,
    pub score: f64,
}
