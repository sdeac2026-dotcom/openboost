//! Multi-armed bandit budget allocator (Thompson sampling on Gamma posteriors).
//!
//! Model: each platform is an arm. Its efficiency is "views per $100".
//! Posterior: rate_i ~ Gamma(shape = 1 + views_i / 1000, rate = 1 + spend_i / 100).
//!
//! Each allocation round we *sample* one efficiency per arm, then split the
//! total budget proportionally to the samples, keeping a 15% exploration
//! reserve spread evenly so no arm fully starves while it could still learn.
//! This keeps spend flowing to whatever platform currently converts budget
//! into views most efficiently, while still exploring alternatives - the
//! classic explore/exploit trade-off for ad spend.

use crate::spec::{Allocation, Arm};

const EXPLORATION: f64 = 0.15;

/// Small, deterministic PRNG (xorshift64*) so allocations are reproducible per seed.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed })
    }

    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    pub fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    fn normal(&mut self) -> f64 {
        // Box-Muller transform
        let mut u = self.next_f64();
        if u <= f64::EPSILON {
            u = f64::EPSILON;
        }
        let v = self.next_f64();
        (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
    }

    /// Marsaglia-Tsang gamma sample with the given shape and *rate*.
    pub fn gamma(&mut self, shape: f64, rate: f64) -> f64 {
        if shape < 1.0 {
            let u = self.next_f64();
            return self.gamma(shape + 1.0, rate) * u.powf(1.0 / shape);
        }
        let d = shape - 1.0 / 3.0;
        let c = 1.0 / (9.0 * d).sqrt();
        loop {
            let x = self.normal();
            let mut v = 1.0 + c * x;
            if v <= 0.0 {
                continue;
            }
            v = v * v * v;
            let u = self.next_f64();
            if u < 1.0 - 0.0331 * x * x * x * x {
                return d * v / rate;
            }
            if u.ln() < 0.5 * x * x + d * (1.0 - v + v.ln()) {
                return d * v / rate;
            }
        }
    }
}

/// Allocate `total` USD across arms using one Thompson-sampling round.
pub fn allocate(arms: &[Arm], total: f64, seed: u64) -> Vec<Allocation> {
    let mut rng = Rng::new(seed);
    if arms.is_empty() || total <= 0.0 {
        return Vec::new();
    }

    let sampled: Vec<f64> = arms
        .iter()
        .map(|a| {
            let shape = 1.0 + a.views / 1000.0;
            let rate = 1.0 + a.spend / 100.0;
            rng.gamma(shape, rate)
        })
        .collect();

    let sum: f64 = sampled.iter().sum();
    let n = arms.len() as f64;

    if sum <= 0.0 {
        // No signal yet: explore evenly.
        return arms
            .iter()
            .map(|a| Allocation {
                platform: a.platform.clone(),
                amount: (total / n * 100.0).round() / 100.0,
                weight: 1.0 / n,
                sampled_rate: 0.0,
            })
            .collect();
    }

    arms.iter()
        .enumerate()
        .map(|(i, a)| {
            let weight = EXPLORATION / n + (1.0 - EXPLORATION) * sampled[i] / sum;
            Allocation {
                platform: a.platform.clone(),
                amount: (total * weight * 100.0).round() / 100.0,
                weight,
                sampled_rate: sampled[i],
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arm(platform: &str, spend: f64, views: f64) -> Arm {
        Arm { platform: platform.into(), spend, views, likes: 0.0 }
    }

    #[test]
    fn deterministic_per_seed() {
        let arms = vec![arm("tiktok", 500.0, 120_000.0), arm("meta", 300.0, 40_000.0)];
        let a = allocate(&arms, 100.0, 42);
        let b = allocate(&arms, 100.0, 42);
        assert_eq!(a.len(), b.len());
        for (x, y) in a.iter().zip(b.iter()) {
            assert_eq!(x.platform, y.platform);
            assert!((x.amount - y.amount).abs() < 1e-9);
        }
    }

    #[test]
    fn winner_gets_more() {
        // tiktok converts spend to views 5x better than meta
        let arms = vec![arm("tiktok", 500.0, 500_000.0), arm("meta", 500.0, 100_000.0)];
        let out = allocate(&arms, 1000.0, 7);
        let tiktok = out.iter().find(|x| x.platform == "tiktok").unwrap();
        let meta = out.iter().find(|x| x.platform == "meta").unwrap();
        assert!(tiktok.amount > meta.amount);
        // exploration reserve keeps the loser funded
        assert!(meta.amount > 0.0);
    }

    #[test]
    fn empty_is_empty() {
        assert!(allocate(&[], 100.0, 1).is_empty());
    }
}
