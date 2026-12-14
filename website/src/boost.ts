// Boost: the paid amplification planner.
// Budget -> per-platform reach projection (CPM model) -> bandit allocation
// (views-per-dollar) -> campaign spec JSON in each Marketing API's shape.

import { h, clear, toast, fmtMoney, fmtNum, progress } from './ui';
import { MARKETS, estimateReach, allocateBudget, bestWindows, Arm, ReachEstimate, MarketDef } from './engine';
import { idbGetAll, idbPut } from './storage';
import { SPECS } from './optimizer';

interface InsightRow { id: string; platform: string; date: string; spend: number; views: number; likes: number; shares: number; }

export interface CampaignPlan {
  app: 'openboost';
  version: 1;
  createdAt: string;
  objective: 'views' | 'engagement' | 'traffic';
  market: string;
  totalBudget: number;
  dailyBudget: number;
  days: number;
  platforms: Array<{
    platform: string;
    budget: number;
    estimatedViews: number;
    estimatedLikes: number;
    targeting: {
      geo: string[];
      ageMin: number;
      ageMax: number;
      placements: string;
      objective: string;
    };
  }>;
}

async function armsFromInsights(): Promise<Arm[]> {
  const rows = await idbGetAll<InsightRow>('insights');
  const by = new Map<string, Arm>();
  for (const r of rows) {
    const key = r.platform;
    const arm = by.get(key) ?? { platform: key, spend: 0, views: 0, likes: 0 };
    arm.spend += r.spend;
    arm.views += r.views;
    arm.likes += r.likes;
    by.set(key, arm);
  }
  return [...by.values()];
}

export function boostView(): HTMLElement {
  const host = h('div');
  void renderBoost(host);
  return host;
}

async function renderBoost(host: HTMLElement): Promise<void> {
  clear(host);
  const arms = await armsFromInsights();

  const marketSel = h('select', { id: 'b-market' },
    ...MARKETS.map((m) => h('option', { value: m.code }, `${m.name} (${m.countries.length} ${m.countries.length === 1 ? 'country' : 'countries'})`))) as HTMLSelectElement;
  const objectiveSel = h('select', { id: 'b-objective' },
    h('option', { value: 'views' }, 'Views — maximize reach'),
    h('option', { value: 'engagement' }, 'Engagement — likes & comments'),
    h('option', { value: 'traffic' }, 'Traffic — link clicks')) as HTMLSelectElement;
  const budgetInput = h('input', { type: 'number', id: 'b-budget', min: '10', step: '10', value: '500' }) as HTMLInputElement;
  const daysInput = h('input', { type: 'number', id: 'b-days', min: '1', max: '90', value: '7' }) as HTMLInputElement;
  const ageMin = h('input', { type: 'number', id: 'b-agemin', min: '13', max: '65', value: '18' }) as HTMLInputElement;
  const ageMax = h('input', { type: 'number', id: 'b-agemax', min: '13', max: '65', value: '54' }) as HTMLInputElement;

  const platformChecks = SPECS.map((s) =>
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', class: 'b-platform', value: s.id, checked: s.id !== 'youtube' }),
      s.label));

  const result = h('div', { id: 'b-result' });

  const compute = () => {
    const market = marketSel.value;
    const budget = Math.max(0, Number(budgetInput.value) || 0);
    const days = Math.max(1, Number(daysInput.value) || 1);
    const objective = objectiveSel.value as CampaignPlan['objective'];
    const picked = [...host.querySelectorAll<HTMLInputElement>('.b-platform:checked')].map((c) => c.value);
    clear(result);
    if (picked.length === 0 || budget <= 0) return;

    // 1) bandit split across picked platforms (falls back to even when no data)
    const pickedArms: Arm[] = picked.map((p) => {
      const base = arms.find((a) => a.platform === p);
      const simpleId = p === 'youtube' ? 'youtube' : p.includes('youtube') ? 'youtube_shorts' : p.includes('meta') ? 'meta' : 'tiktok';
      const match = arms.find((a) => a.platform === simpleId);
      return base ?? match ?? { platform: p, spend: 0, views: 0, likes: 0 };
    });
    const allocations = allocateBudget(pickedArms, budget, 1337);

    const rows: Array<{ platform: string; est: ReachEstimate | null; amount: number }> = allocations.map((a) => ({
      platform: a.platform,
      est: estimateReach(a.platform, a.amount, market),
      amount: a.amount,
    }));

    const plan: CampaignPlan = {
      app: 'openboost', version: 1, createdAt: new Date().toISOString(),
      objective, market, totalBudget: budget, dailyBudget: Math.round((budget / days) * 100) / 100, days,
      platforms: rows.map((r) => ({
        platform: r.platform,
        budget: r.amount,
        estimatedViews: r.est ? Math.round(r.est.views_expected) : 0,
        estimatedLikes: r.est ? Math.round(r.est.likes_expected) : 0,
        targeting: {
          geo: MARKETS.find((m) => m.code === market)?.countries ?? [market],
          ageMin: Number(ageMin.value), ageMax: Number(ageMax.value),
          placements: r.platform.includes('meta') ? 'Reels, Feed, Stories' : r.platform.includes('shorts') ? 'Shorts feed' : 'In-feed',
          objective,
        },
      })),
    };

    const totalViews = plan.platforms.reduce((s, p) => s + p.estimatedViews, 0);
    const totalLikes = plan.platforms.reduce((s, p) => s + p.estimatedLikes, 0);

    result.append(
      h('div', { class: 'kpi-grid' },
        h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Projected views'), h('div', { class: 'value' }, fmtNum(totalViews)), h('div', { class: 'sub' }, `range ${fmtNum(plan.platforms.reduce((s, p) => s + (estimateReach(p.platform, p.budget, market)?.views_min ?? 0), 0))}–${fmtNum(plan.platforms.reduce((s, p) => s + (estimateReach(p.platform, p.budget, market)?.views_max ?? 0), 0))}`)),
        h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Projected likes'), h('div', { class: 'value' }, fmtNum(totalLikes)), h('div', { class: 'sub' }, 'engagement uplift compounding range applies')),
        h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Daily budget'), h('div', { class: 'value' }, fmtMoney(plan.dailyBudget)), h('div', { class: 'sub' }, `${days} days pacing, even`)),
        h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Views per $'), h('div', { class: 'value' }, (totalViews / budget).toFixed(0)), h('div', { class: 'sub' }, 'improves nightly via bandit'))),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h3', { style: 'margin:0' }, 'Suggested split (Thompson-sampling bandit)'),
          h('span', { class: 'badge badge-accent' }, arms.length ? 'calibrated on your insights' : 'no history yet — exploring evenly')),
        ...plan.platforms.map((p) => {
          const est = estimateReach(p.platform, p.budget, market);
          return h('div', { style: 'margin-bottom:12px' },
            h('div', { class: 'row spread' },
              h('span', { style: 'font-weight:600' }, p.platform.replace(/_/g, ' '), ' ', h('span', { class: 'badge' }, fmtMoney(p.budget))),
              h('span', { class: 'muted small' }, est ? `${fmtNum(est.views_expected)} views · ${fmtNum(est.likes_expected)} likes · CPM $${est.cpm_min}–$${est.cpm_max}` : 'no CPM model for this platform/market')),
            progress((p.budget / budget) * 100));
        }),
        h('p', { class: 'small muted', style: 'margin:0' },
          'Allocation = 85% proportional to sampled views-per-dollar + 15% exploration reserve. A platform that starts converting better automatically earns more of the next budget round.')),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h3', { style: 'margin:0' }, 'Best publish windows (target-market local time)'), null),
        h('div', { class: 'chips' },
          ...bestWindows(picked[0], market).map((w) => h('span', { class: 'chip' }, `${w.day} ${String(w.hour).padStart(2, '0')}:00`)))),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn btn-primary', onClick: async () => {
            await idbPut('settings', { id: `plan:${plan.createdAt}`, plan });
            const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `openboost-plan-${market}-${budget}.json`;
            a.click();
            toast('Campaign spec exported — import into your ads manager or wire to the Marketing APIs.', 'ok');
          },
        }, 'Export campaign JSON'),
        h('a', { class: 'btn btn-ghost', href: './docs.html#boost', target: '_blank' }, 'How the auction works')),
      h('p', { class: 'small muted', style: 'margin-top:14px' },
        'Estimates use planning CPM ranges per market and platform. They are heuristics — the bandit recalibrates them against your actual delivery every night of the campaign.'),
    );
  };

  for (const el of [budgetInput, daysInput, marketSel, objectiveSel]) el.addEventListener('input', compute);
  for (const el of platformChecks) el.addEventListener('change', compute);

  host.append(
    h('div', { class: 'panel' },
      h('h3', {}, 'Plan a boost'),
      h('div', { class: 'form-row' },
        h('label', { class: 'field' }, h('span', {}, 'Total budget (USD)'), budgetInput),
        h('label', { class: 'field' }, h('span', {}, 'Days'), daysInput)),
      h('div', { class: 'form-row' },
        h('label', { class: 'field' }, h('span', {}, 'Target market'), marketSel),
        h('label', { class: 'field' }, h('span', {}, 'Objective'), objectiveSel)),
      h('div', { class: 'form-row' },
        h('label', { class: 'field' }, h('span', {}, 'Age range'), h('div', { class: 'row' }, ageMin, '–', ageMax)),
        h('div' as 'div', {}, h('label', { class: 'field' }, h('span', {}, 'Platforms'), h('div', { class: 'row' }, ...platformChecks)))),
    ),
    result,
  );
  compute();
}

export function marketNames(): string { return MARKETS.map((m: MarketDef) => m.code).join('/'); }
