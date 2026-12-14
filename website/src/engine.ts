// Decision engine — TypeScript parity build of the Rust/WASM core (core/src).
//
// Same algorithms, same math:
//   - allocateBudget(): Thompson sampling on Gamma posteriors, 15% exploration
//     reserve. Gamma(shape = 1 + views/1000, rate = 1 + spend/100).
//   - estimateReach(): views = spend / CPM * 1000 with planning CPM ranges.
//   - bestWindows(): heuristic per-platform hour curves (market-local time).
//
// When the WASM build is present (wasm-pack build --target web, see
// core/README.md), it can be registered as window.__OPENBOOST_ENGINE__ and
// takes precedence. Keep both implementations in sync — Rust is the source
// of truth.

export interface Engine {
  id: 'typescript' | 'wasm';
  allocateBudget(arms: Arm[], total: number, seed: number): Allocation[];
  estimateReach(platform: string, budget: number, market: string): ReachEstimate | null;
  bestWindows(platform: string, market: string): PublishWindow[];
}

export interface Arm { platform: string; spend: number; views: number; likes: number; }
export interface Allocation { platform: string; amount: number; weight: number; sampled_rate: number; }

export interface ReachEstimate {
  platform: string; market: string; spend: number;
  cpm_min: number; cpm_max: number;
  views_min: number; views_expected: number; views_max: number; likes_expected: number;
}

export interface PublishWindow { day: string; hour: number; score: number; }

// ---------------------------------------------------------------- PRNG

/** xorshift-based deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  let u = rng();
  if (u <= Number.EPSILON) u = Number.EPSILON;
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * rng());
}

/** Marsaglia-Tsang gamma sample with shape k and rate. */
export function gammaSample(rng: () => number, shape: number, rate: number): number {
  if (shape < 1) return gammaSample(rng, shape + 1, rate) * Math.pow(rng(), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let v: number;
    const x = normal(rng);
    v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return (d * v) / rate;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return (d * v) / rate;
  }
}

// ---------------------------------------------------------------- bandit

const EXPLORATION = 0.15;

export function allocateBudget(arms: Arm[], total: number, seed: number): Allocation[] {
  if (arms.length === 0 || total <= 0) return [];
  const rng = mulberry32(seed);
  const sampled = arms.map((a) => gammaSample(rng, 1 + a.views / 1000, 1 + a.spend / 100));
  const sum = sampled.reduce((s, x) => s + x, 0);
  const n = arms.length;
  if (sum <= 0) {
    return arms.map((a) => ({ platform: a.platform, amount: round2(total / n), weight: 1 / n, sampled_rate: 0 }));
  }
  return arms.map((a, i) => {
    const weight = EXPLORATION / n + (1 - EXPLORATION) * (sampled[i] / sum);
    return { platform: a.platform, amount: round2(total * weight), weight, sampled_rate: sampled[i] };
  });
}

function round2(x: number): number { return Math.round(x * 100) / 100; }

// ---------------------------------------------------------------- markets

export interface MarketDef {
  code: string; name: string; countries: string[];
  cpm: Record<string, [number, number]>;
  like_rate: Record<string, [number, number]>;
}

export const MARKETS: MarketDef[] = [
  {
    code: 'US', name: 'United States', countries: ['US'],
    cpm: { tiktok: [6, 12], youtube: [9, 16], youtube_shorts: [3, 8], meta: [4, 9] },
    like_rate: { tiktok: [0.04, 0.08], youtube: [0.02, 0.04], youtube_shorts: [0.03, 0.06], meta: [0.02, 0.05] },
  },
  {
    code: 'EU', name: 'European Union',
    countries: ['DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'IE', 'PL', 'SE', 'DK', 'FI', 'AT', 'PT', 'CZ', 'RO'],
    cpm: { tiktok: [4, 9], youtube: [6, 12], youtube_shorts: [2.5, 6], meta: [3, 7] },
    like_rate: { tiktok: [0.03, 0.07], youtube: [0.015, 0.03], youtube_shorts: [0.025, 0.05], meta: [0.02, 0.04] },
  },
  {
    code: 'UK', name: 'United Kingdom', countries: ['GB'],
    cpm: { tiktok: [5, 10], youtube: [7, 13], youtube_shorts: [2.5, 7], meta: [3.5, 8] },
    like_rate: { tiktok: [0.035, 0.075], youtube: [0.018, 0.035], youtube_shorts: [0.025, 0.055], meta: [0.02, 0.045] },
  },
];

export function marketDef(code: string): MarketDef | undefined {
  return MARKETS.find((m) => m.code.toUpperCase() === code.toUpperCase());
}

export function estimateReach(platform: string, spend: number, marketCode: string): ReachEstimate | null {
  const mk = marketDef(marketCode);
  const cpm = mk?.cpm[platform];
  if (!mk || !cpm) return null;
  const [lmin, lmax] = mk.like_rate[platform] ?? [0.02, 0.05];
  const cmid = (cpm[0] + cpm[1]) / 2;
  const lmid = (lmin + lmax) / 2;
  return {
    platform, market: mk.code, spend,
    cpm_min: cpm[0], cpm_max: cpm[1],
    views_min: (spend / cpm[1]) * 1000,
    views_expected: (spend / cmid) * 1000,
    views_max: (spend / cpm[0]) * 1000,
    likes_expected: ((spend / cmid) * 1000) * lmid,
  };
}

// ---------------------------------------------------------------- windows

export function bestWindows(platform: string, _market: string): PublishWindow[] {
  const curve: Array<[number, number]> =
    platform === 'tiktok'
      ? [[11, 0.5], [12, 0.7], [15, 0.6], [18, 0.9], [19, 1.0], [20, 1.0], [21, 0.9], [22, 0.8]]
      : platform === 'youtube'
        ? [[9, 0.5], [12, 0.8], [15, 0.7], [18, 0.9], [20, 1.0], [21, 0.9]]
        : platform === 'youtube_shorts'
          ? [[11, 0.7], [13, 0.9], [16, 0.7], [19, 1.0], [21, 0.9], [23, 0.6]]
          : [[12, 0.8], [13, 0.7], [18, 0.9], [19, 1.0], [20, 0.95], [21, 0.8]];
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dayW = [0.8, 0.9, 1.0, 0.95, 0.9, 0.85, 0.7];
  const out: PublishWindow[] = [];
  days.forEach((d, di) => {
    for (const [hour, w] of curve) out.push({ day: d, hour, score: w * dayW[di] });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, 6);
}

// ---------------------------------------------------------------- engine

const tsEngine: Engine = {
  id: 'typescript',
  allocateBudget,
  estimateReach,
  bestWindows,
};

type WasmEngineLike = Engine & { id: 'wasm' };

/** Uses the WASM engine if one was registered, else the TS parity build. */
export function getEngine(): Engine {
  const hook = (window as unknown as { __OPENBOOST_ENGINE__?: WasmEngineLike }).__OPENBOOST_ENGINE__;
  if (hook && typeof hook.allocateBudget === 'function') return hook;
  return tsEngine;
}

export function engineId(): string {
  const e = getEngine();
  return e.id === 'wasm' ? 'wasm (rust)' : 'typescript (parity)';
}
