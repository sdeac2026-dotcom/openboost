// Insights: demo dataset, real pull adapters, summaries that feed the bandit.

import { h, clear, toast, fmtNum, fmtMoney, fmtPct, sparkline, table } from './ui';
import { idbGetAll, idbPut } from './storage';
import { getConnection } from './oauth';

export interface InsightRow {
  id: string;
  platform: string;
  date: string; // YYYY-MM-DD
  spend: number;
  views: number;
  likes: number;
  shares: number;
}

const PLATFORMS = ['tiktok', 'youtube_shorts', 'meta'];
const DAYS = 84;

/** Deterministic pseudo-data so the demo looks identical on every device. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDemoData(): InsightRow[] {
  const out: InsightRow[] = [];
  const r = rng(42);
  const base: Record<string, { views: number; cpm: number; like: number }> = {
    tiktok: { views: 520, cpm: 8.5, like: 0.055 },
    youtube_shorts: { views: 380, cpm: 5.5, like: 0.042 },
    meta: { views: 300, cpm: 6.2, like: 0.03 },
  };
  for (let d = DAYS - 1; d >= 0; d--) {
    const date = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    const dow = new Date(date).getUTCDay();
    const weekend = dow === 0 || dow === 6 ? 0.75 : 1;
    for (const p of PLATFORMS) {
      const b = base[p];
      const trend = 1 + (DAYS - d) * 0.006; // slow growth
      const noise = 0.85 + r() * 0.3;
      const views = Math.round(b.views * trend * weekend * noise);
      const spend = Math.round((views / 1000) * b.cpm * (0.9 + r() * 0.2) * 100) / 100;
      const likes = Math.round(views * b.like * (0.9 + r() * 0.2));
      const shares = Math.round(likes * (0.08 + r() * 0.06));
      out.push({ id: `${p}:${date}`, platform: p, date, spend, views, likes, shares });
    }
  }
  return out;
}

export async function ensureDemoData(force = false): Promise<void> {
  const existing = await idbGetAll<InsightRow>('insights');
  if (force || existing.length === 0) {
    const rows = generateDemoData();
    for (const row of rows) await idbPut('insights', row as unknown as Record<string, unknown>);
  }
}

export interface Summary {
  totalSpend: number;
  totalViews: number;
  totalLikes: number;
  viewsPerDollar: number;
  likeRate: number;
  daily: Array<{ date: string; views: number }>;
  byPlatform: Array<{ platform: string; spend: number; views: number; likes: number; vpd: number; likeRate: number }>;
}

export async function summary(): Promise<Summary> {
  const rows = await idbGetAll<InsightRow>('insights');
  const byDate = new Map<string, number>();
  const by = new Map<string, { spend: number; views: number; likes: number }>();
  for (const r of rows) {
    const agg = by.get(r.platform) ?? { spend: 0, views: 0, likes: 0 };
    agg.spend += r.spend; agg.views += r.views; agg.likes += r.likes;
    by.set(r.platform, agg);
    byDate.set(r.date, (byDate.get(r.date) ?? 0) + r.views);
  }
  const totalSpend = rows.reduce((s, r) => s + r.spend, 0);
  const totalViews = rows.reduce((s, r) => s + r.views, 0);
  const totalLikes = rows.reduce((s, r) => s + r.likes, 0);
  return {
    totalSpend, totalViews, totalLikes,
    viewsPerDollar: totalSpend > 0 ? totalViews / totalSpend : 0,
    likeRate: totalViews > 0 ? totalLikes / totalViews : 0,
    daily: [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, views]) => ({ date, views })),
    byPlatform: [...by.entries()].map(([platform, a]) => ({
      platform, ...a, vpd: a.spend > 0 ? a.views / a.spend : 0, likeRate: a.views > 0 ? a.likes / a.views : 0,
    })).sort((a, b) => b.vpd - a.vpd),
  };
}

/** YouTube Analytics — real pull, browser-direct (CORS OK). */
export async function fetchYouTubeAnalytics(): Promise<number> {
  const conn = await getConnection('youtube');
  if (!conn) throw new Error('Connect YouTube first.');
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - 83 * 86400000).toISOString().slice(0, 10);
  const url = `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel%3D%3DMINE&metrics=views%2Clikes&dimensions=day&sort=day&startDate=${start}&endDate=${end}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${conn.accessToken}` } });
  if (!res.ok) throw new Error(`YouTube Analytics ${res.status}`);
  const data = (await res.json()) as { rows?: number[][] };
  let saved = 0;
  for (const row of data.rows ?? []) {
    const date = String(row[0]);
    await idbPut('insights', { id: `youtube:${date}`, platform: 'youtube', date, spend: 0, views: row[1] ?? 0, likes: row[2] ?? 0, shares: 0 });
    saved += 1;
  }
  return saved;
}

// ---------------------------------------------------------------- view

export function insightsView(): HTMLElement {
  const host = h('div');
  void renderInsights(host);
  return host;
}

async function renderInsights(host: HTMLElement): Promise<void> {
  clear(host);
  const s = await summary();
  const last28 = s.daily.slice(-28);
  host.append(
    h('div', { class: 'kpi-grid' },
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Total views'), h('div', { class: 'value' }, fmtNum(s.totalViews)), h('div', { class: 'sub' }, `84 days · ${fmtNum(s.totalLikes)} likes`)),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Total spend'), h('div', { class: 'value' }, fmtMoney(s.totalSpend)), h('div', { class: 'sub' }, 'tracked across platforms')),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Views per $'), h('div', { class: 'value' }, s.viewsPerDollar.toFixed(0)), h('div', { class: 'sub' }, 'the number the bandit maximizes')),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Like rate'), h('div', { class: 'value' }, fmtPct(s.likeRate)), h('div', { class: 'sub' }, 'likes / views'))),
    h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h3', { style: 'margin:0' }, 'Daily views (last 28 days)'), null),
      h('div', { innerHTML: sparkline(last28.map((d) => d.views), 640, 90) })),
    h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h3', { style: 'margin:0' }, 'Per-platform efficiency'),
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-sm', onClick: async () => { try { const n = await fetchYouTubeAnalytics(); toast(`Pulled ${n} days of YouTube Analytics.`, 'ok'); await renderInsights(host); } catch (e) { toast(e instanceof Error ? e.message : 'Pull failed', 'danger'); } } }, 'Pull YouTube'),
          h('button', { class: 'btn btn-ghost btn-sm', onClick: async () => { await ensureDemoData(true); toast('Demo dataset regenerated.', 'ok'); await renderInsights(host); } }, 'Reload demo data'))),
      table(
        ['Platform', 'Spend', 'Views', 'Likes', 'Views / $', 'Like rate'],
        s.byPlatform.map((p) => [
          p.platform.replace(/_/g, ' '),
          fmtMoney(p.spend),
          fmtNum(p.views),
          fmtNum(p.likes),
          p.vpd.toFixed(0),
          fmtPct(p.likeRate),
        ])),
      h('p', { class: 'small muted', style: 'margin:14px 0 0' }, 'This table is what the bandit maximizes: the next boost budget flows to the top row, with a 15% exploration reserve for the others.')),
  );
}
