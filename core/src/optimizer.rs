//! AutoFit: per-platform algorithm specs, compliance checks and publish windows.
//!
//! Every platform ranks video by different inputs (completion rate on TikTok,
//! click-through x average view duration on YouTube, shares and comments on
//! Facebook). AutoFit checks the raw file against each platform's technical
//! spec and returns concrete fixes, plus an ffmpeg job to reformat.

use crate::spec::{ComplianceReport, Issue, PlatformSpec, PublishWindow, SafeZones, VideoFacts};

pub fn specs() -> Vec<PlatformSpec> {
    vec![
        PlatformSpec {
            id: "tiktok".into(),
            label: "TikTok".into(),
            aspect: (9, 16),
            min_width: 720,
            min_height: 1280,
            max_duration_sec: 600,
            recommended_duration_sec: 34,
            recommended_bitrate_mbps: 8.0,
            safe: SafeZones { top: 0.05, bottom: 0.12, left: 0.08, right: 0.08 },
            hook_sec: 3,
            notes: vec![
                "9:16 full-screen. Keep text out of the right rail (engagement icons) and the bottom third (captions, CTA).".into(),
                "Completion rate is the #1 ranking input - a strong hook in the first 3 seconds beats a perfect loop.".into(),
                "Direct Post requires an approved Content Posting API app; otherwise post manually from the optimized file.".into(),
            ],
        },
        PlatformSpec {
            id: "youtube_shorts".into(),
            label: "YouTube Shorts".into(),
            aspect: (9, 16),
            min_width: 720,
            min_height: 1280,
            max_duration_sec: 180,
            recommended_duration_sec: 45,
            recommended_bitrate_mbps: 10.0,
            safe: SafeZones { top: 0.06, bottom: 0.14, left: 0.06, right: 0.06 },
            hook_sec: 3,
            notes: vec![
                "Shorts now accepts up to 3 minutes, but sub-60s retains better swipe-through rates for most niches.".into(),
                "Shorts ranked primarily on swipe-away rate and average view percentage.".into(),
            ],
        },
        PlatformSpec {
            id: "youtube".into(),
            label: "YouTube (long-form)".into(),
            aspect: (16, 9),
            min_width: 1280,
            min_height: 720,
            max_duration_sec: 43200,
            recommended_duration_sec: 480,
            recommended_bitrate_mbps: 12.0,
            safe: SafeZones { top: 0.04, bottom: 0.08, left: 0.04, right: 0.04 },
            hook_sec: 15,
            notes: vec![
                "Ranking = thumbnail CTR x average view duration. Plan chapters for videos over 3 minutes.".into(),
                "Upload a custom thumbnail (1280x720) - never rely on an auto-frame.".into(),
            ],
        },
        PlatformSpec {
            id: "meta_reels".into(),
            label: "Facebook / Instagram Reels".into(),
            aspect: (9, 16),
            min_width: 720,
            min_height: 1280,
            max_duration_sec: 90,
            recommended_duration_sec: 30,
            recommended_bitrate_mbps: 8.0,
            safe: SafeZones { top: 0.08, bottom: 0.16, left: 0.08, right: 0.12 },
            hook_sec: 3,
            notes: vec![
                "Reels over 90s are demoted out of the Reels surface - keep to 30s or less for distribution.".into(),
                "Shares and comments outweigh likes in feed ranking - end with a real question, not engagement bait.".into(),
                "Native upload outperforms external links; put links in the first comment or bio.".into(),
            ],
        },
        PlatformSpec {
            id: "meta_feed".into(),
            label: "Facebook Feed".into(),
            aspect: (4, 5),
            min_width: 864,
            min_height: 1080,
            max_duration_sec: 240,
            recommended_duration_sec: 60,
            recommended_bitrate_mbps: 8.0,
            safe: SafeZones { top: 0.04, bottom: 0.10, left: 0.04, right: 0.04 },
            hook_sec: 5,
            notes: vec![
                "4:5 vertical takes the most feed real estate on mobile (16:9 letterboxes to a sliver).".into(),
                "Comments and shares are the strongest signals - moderate actively in the first hour.".into(),
            ],
        },
    ]
}

pub fn spec(id: &str) -> Option<PlatformSpec> {
    specs().into_iter().find(|s| s.id == id)
}

/// Compliance check of raw video facts against a platform spec.
pub fn compliance(id: &str, f: &VideoFacts) -> Option<ComplianceReport> {
    let s = spec(id)?;
    let mut issues: Vec<Issue> = Vec::new();
    let mut score = 100.0f64;

    // Aspect ratio
    let want = s.aspect.0 as f64 / s.aspect.1 as f64;
    let have = f.width as f64 / f.height as f64;
    if (have - want).abs() / want > 0.03 {
        issues.push(Issue {
            level: "error".into(),
            message: format!(
                "Aspect ratio {:.3} does not match {}:{} - reframe before publishing or reach suffers.",
                have, s.aspect.0, s.aspect.1
            ),
        });
        score -= 35.0;
    }

    // Resolution
    if f.width < s.min_width || f.height < s.min_height {
        issues.push(Issue {
            level: "error".into(),
            message: format!(
                "Resolution {}x{} is below the {}x{} minimum - upscale or re-export.",
                f.width, f.height, s.min_width, s.min_height
            ),
        });
        score -= 25.0;
    }

    // Duration
    if f.duration_sec > s.max_duration_sec as f64 {
        issues.push(Issue {
            level: "error".into(),
            message: format!(
                "Duration {:.0}s exceeds the {}s maximum for {} - trim it.",
                f.duration_sec, s.max_duration_sec, s.label
            ),
        });
        score -= 40.0;
    } else if f.duration_sec > s.recommended_duration_sec as f64 {
        issues.push(Issue {
            level: "warn".into(),
            message: format!(
                "Duration {:.0}s is above the {}s sweet spot for {} distribution.",
                f.duration_sec, s.recommended_duration_sec, s.label
            ),
        });
        score -= 10.0;
    } else if f.duration_sec < 5.0 {
        issues.push(Issue {
            level: "warn".into(),
            message: "Under 5s - too short for meaningful watch signals.".into(),
        });
        score -= 10.0;
    }

    // Bitrate (estimated from size/duration)
    if f.duration_sec > 0.0 {
        let mbps = f.size_bytes * 8.0 / f.duration_sec / 1_000_000.0;
        if mbps < s.recommended_bitrate_mbps * 0.5 {
            issues.push(Issue {
                level: "warn".into(),
                message: format!(
                    "Estimated bitrate {:.1} Mbps is soft for {} (target ~{:.0} Mbps) - expect compression artifacts after platform re-encode.",
                    mbps, s.label, s.recommended_bitrate_mbps
                ),
            });
            score -= 10.0;
        } else if mbps > s.recommended_bitrate_mbps * 2.5 {
            issues.push(Issue {
                level: "info".into(),
                message: format!(
                    "Bitrate {:.1} Mbps is generous for {} - re-export at ~{:.0} Mbps to shrink the upload without visible loss.",
                    mbps, s.label, s.recommended_bitrate_mbps
                ),
            });
        }
    }

    // Advisories
    issues.push(Issue {
        level: "info".into(),
        message: format!(
            "Hook: the first {}s decide most of the ranking signal - front-load the payoff.",
            s.hook_sec
        ),
    });
    if !s.notes.is_empty() {
        issues.push(Issue { level: "info".into(), message: s.notes[0].clone() });
    }

    let compliant = !issues.iter().any(|i| i.level == "error");
    Some(ComplianceReport {
        platform: s.label.clone(),
        score: score.clamp(0.0, 100.0) as u32,
        compliant,
        issues,
    })
}

/// Heuristic best publish windows (US/EU audience rhythm).
/// Priors to be refined per-account once insights accumulate.
/// Hours are the target market's local time.
pub fn best_windows(id: &str, market: &str) -> Vec<PublishWindow> {
    let curve: &[(u32, f64)] = match id {
        "tiktok" => &[(11, 0.5), (12, 0.7), (15, 0.6), (18, 0.9), (19, 1.0), (20, 1.0), (21, 0.9), (22, 0.8)],
        "youtube" => &[(9, 0.5), (12, 0.8), (15, 0.7), (18, 0.9), (20, 1.0), (21, 0.9)],
        "youtube_shorts" => &[(11, 0.7), (13, 0.9), (16, 0.7), (19, 1.0), (21, 0.9), (23, 0.6)],
        _ => &[(12, 0.8), (13, 0.7), (18, 0.9), (19, 1.0), (20, 0.95), (21, 0.8)],
    };
    let _ = market; // windows are market-local; market used by callers for labeling
    let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let day_w = [0.8, 0.9, 1.0, 0.95, 0.9, 0.85, 0.7];
    let mut out: Vec<PublishWindow> = Vec::new();
    for (di, d) in days.iter().enumerate() {
        for (h, w) in curve {
            out.push(PublishWindow { day: d.to_string(), hour: *h, score: w * day_w[di] });
        }
    }
    out.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    out.truncate(6);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(w: u32, h: u32, d: f64, size_mb: f64) -> VideoFacts {
        VideoFacts { width: w, height: h, duration_sec: d, size_bytes: size_mb * 1_000_000.0 }
    }

    #[test]
    fn vertical_passes_tiktok() {
        let r = compliance("tiktok", &facts(1080, 1920, 30.0, 30.0)).unwrap();
        assert!(r.compliant);
        assert!(r.score >= 90);
    }

    #[test]
    fn horizontal_fails_tiktok() {
        let r = compliance("tiktok", &facts(1920, 1080, 30.0, 30.0)).unwrap();
        assert!(!r.compliant);
    }

    #[test]
    fn too_long_for_reels() {
        let r = compliance("meta_reels", &facts(1080, 1920, 120.0, 100.0)).unwrap();
        assert!(!r.compliant);
    }

    #[test]
    fn windows_sorted_and_capped() {
        let w = best_windows("tiktok", "US");
        assert!(w.len() <= 6);
        assert!(w[0].score >= w[w.len() - 1].score);
    }
}
