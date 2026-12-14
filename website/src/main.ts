// OpenBoost app shell: routing, dashboard, demo-mode toggle, boot sequence.

import { h, clear, toast, fmtNum, fmtMoney, sparkline } from './ui';
import { engineId } from './engine';
import { idbGet, idbPut, idbGetAll, idbClear } from './storage';
import { handleRedirectCallback } from './oauth';
import { publisherView } from './publisher';
import { connectView } from './oauth';
import { boostView } from './boost';
import { insightsView, ensureDemoData, summary, InsightRow } from './insights';
import { privacyView } from './privacy';

interface Route { label: string; hash: string; render: () => HTMLElement; }
const ROUTES: Route[] = [
  { label: 'Dashboard', hash: '#dashboard', render: dashboardView },
  { label: 'Library', hash: '#library', render: publisherView },
  { label: 'Connect', hash: '#connect', render: connectView },
  { label: 'Boost', hash: '#boost', render: boostView },
  { label: 'Insights', hash: '#insights', render: insightsView },
  { label: 'Privacy', hash: '#privacy', render: privacyView },
];

async function demoMode(): Promise<boolean> {
  const row = await idbGet<{ value: boolean }>('settings', 'demoMode');
  return row ? row.value : true;
}

async function setDemoMode(v: boolean): Promise<void> {
  await idbPut('settings', { id: 'demoMode', value: v });
  if (v) await ensureDemoData();
  toast(v ? 'Demo data on — insights show a sample dataset.' : 'Demo data off — real data only.', 'ok');
}

function dashboardView(): HTMLElement {
  const host = h('div');
  void renderDashboard(host);
  return host;
}

async function renderDashboard(host: HTMLElement): Promise<void> {
  clear(host);
  const s = await summary();
  const connections = await idbGetAll<{ id: string; platform: string }>('connections');
  host.append(
    h('div', { class: 'kpi-grid' },
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Views (84d)'), h('div', { class: 'value' }, fmtNum(s.totalViews)), h('div', { class: 'sub' }, `${fmtNum(s.totalLikes)} likes earned`)),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Spend'), h('div', { class: 'value' }, fmtMoney(s.totalSpend)), h('div', { class: 'sub' }, `${s.viewsPerDollar.toFixed(0)} views per dollar`)),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Platforms connected'), h('div', { class: 'value' }, String(connections.length)), h('div', { class: 'sub' }, connections.length ? connections.map((c) => c.platform).join(', ') : 'none yet — Connect tab')),
      h('div', { class: 'kpi' }, h('div', { class: 'label' }, 'Engine'), h('div', { class: 'value' }, 'bandit'), h('div', { class: 'sub' }, `core: ${engineId()}`))),
    h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h3', { style: 'margin:0' }, 'Trend'), null),
      h('div', { innerHTML: sparkline(s.daily.slice(-42).map((d) => d.views), 640, 100, '#6d7cff') })),
    h('div', { class: 'grid grid-3' },
      h('div', { class: 'card' }, h('h3', {}, '1. Connect your APIs'), h('p', {}, 'Register developer apps on each platform, paste the client IDs, run the OAuth flows.'), h('a', { class: 'btn btn-sm', href: '#connect' }, 'Open Connect')),
      h('div', { class: 'card' }, h('h3', {}, '2. Stage & AutoFit'), h('p', {}, 'Drop a master video — get compliance reports and ffmpeg jobs per platform, then publish.'), h('a', { class: 'btn btn-sm', href: '#library' }, 'Open Library')),
      h('div', { class: 'card' }, h('h3', {}, '3. Boost what works'), h('p', {}, 'Set a budget and market — the bandit splits spend where views per dollar is highest.'), h('a', { class: 'btn btn-sm', href: '#boost' }, 'Open Boost'))),
  );
}

function renderTabs(): void {
  const nav = document.getElementById('tabs');
  if (!nav) return;
  clear(nav);
  for (const r of ROUTES) {
    const a = h('a', { href: r.hash, class: location.hash === r.hash || (!location.hash && r.hash === '#dashboard') ? 'active' : '' }, r.label);
    a.addEventListener('click', () => setTimeout(render, 0));
    nav.append(a);
  }
}

function render(): void {
  renderTabs();
  const view = document.getElementById('view');
  if (!view) return;
  const route = ROUTES.find((r) => r.hash === location.hash) ?? ROUTES[0];
  clear(view);
  view.append(route.render());
}

async function boot(): Promise<void> {
  // OAuth redirect callback first — it may consume the URL.
  const view = document.getElementById('view');
  if (view) {
    const consumed = await handleRedirectCallback(view);
    if (consumed && !document.querySelector('.panel')) render();
  }

  // engine badge (short on mobile via title tooltip for full name)
  const badge = document.getElementById('engine-badge');
  if (badge) {
    const full = engineId();
    badge.textContent = `engine: ${full.includes('wasm') ? 'wasm' : 'ts'}`;
    badge.title = `core: ${full}`;
  }

  // demo chip
  const demo = await demoMode();
  const demoBadge = document.getElementById('demo-badge');
  if (demoBadge) {
    demoBadge.textContent = demo ? 'demo data' : 'live data';
    demoBadge.className = `badge ${demo ? 'badge-warn' : 'badge-ok'}`;
    demoBadge.style.cursor = 'pointer';
    demoBadge.title = 'Toggle demo dataset';
    demoBadge.addEventListener('click', async () => {
      const next = !(await demoMode());
      if (next) await idbClear('insights');
      await setDemoMode(next);
      const b = document.getElementById('demo-badge');
      if (b) {
        b.textContent = next ? 'demo data' : 'live data';
        b.className = `badge ${next ? 'badge-warn' : 'badge-ok'}`;
      }
      render();
    });
  }

  if (demo) {
    const rows = await idbGetAll<InsightRow>('insights');
    if (rows.length === 0) {
      await ensureDemoData();
      toast('Demo mode: sample insights loaded. Connect your platforms to go live.', 'info');
    }
  }

  window.addEventListener('hashchange', render);
  render();
}

void boot();
