// Tiny DOM helpers + shared UI primitives. No framework, no dependencies.

export type Child = Node | string | null | undefined;
type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'dataset') Object.assign(el.dataset, v as Record<string, string>);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el: HTMLElement, children: Child[]): void {
  for (const c of children) {
    if (c == null) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

const nf = new Intl.NumberFormat('en-US');
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export function fmtNum(n: number): string { return nf.format(Math.round(n)); }
export function fmtMoney(n: number): string { return money.format(n); }
export function fmtPct(n: number): string { return `${(n * 100).toFixed(1)}%`; }
export function fmtBytes(n: number): string {
  if (n > 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n > 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${(n / 1e3).toFixed(0)} KB`;
}

export function toast(message: string, kind: 'info' | 'ok' | 'warn' | 'danger' = 'info'): void {
  const host = document.getElementById('toasts');
  if (!host) return;
  const t = h('div', { class: `toast ${kind === 'info' ? '' : kind}` }, message);
  host.append(t);
  setTimeout(() => t.remove(), 4200);
}

export function progress(pct: number): HTMLDivElement {
  return h('div', { class: 'progress' }, h('span', { style: `width:${Math.max(0, Math.min(100, pct))}%` }));
}

export function sparkline(values: number[], w = 220, h = 44, stroke = '#2dd4bf'): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1 || 1)) * (w - 4) + 2;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${pts.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
    <polygon points="2,${h - 2} ${pts.join(' ')} ${w - 2},${h - 2}" fill="${stroke}" opacity="0.12"/>
  </svg>`;
}

export function table(headers: string[], rows: (string | HTMLElement)[][]): HTMLDivElement {
  const thead = h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', {}, x))));
  const tbody = h('tbody');
  for (const row of rows) {
    tbody.append(h('tr', {}, ...row.map((cell) => h('td', {}, cell instanceof HTMLElement ? cell : String(cell)))));
  }
  return h('div', { class: 'table-wrap' }, h('table', {}, thead, tbody));
}

export function modal(title: string, body: HTMLElement, actions: { label: string; kind?: 'primary' | 'danger'; onClick: () => void }[]): { open: () => void; close: () => void } {
  const overlay = h('div', { class: 'modal-overlay', style: 'display:none' });
  const close = () => overlay.remove();
  const actionBtns = actions.map((a) =>
    h('button', { class: `btn ${a.kind === 'primary' ? 'btn-primary' : a.kind === 'danger' ? 'btn-danger' : ''}`, onClick: () => { a.onClick(); close(); } }, a.label)
  );
  const card = h('div', { class: 'modal' }, h('h3', {}, title), body, h('div', { class: 'modal-actions' }, ...actionBtns, h('button', { class: 'btn btn-ghost', onClick: close }, 'Cancel')));
  overlay.append(card);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  const open = () => document.body.append(overlay);
  return { open, close };
}

export function confirmModal(title: string, message: string, confirmLabel = 'Confirm'): Promise<boolean> {
  return new Promise((resolve) => {
    const m = modal(title, h('p', { class: 'muted' }, message), [
      { label: confirmLabel, kind: 'danger', onClick: () => resolve(true) },
    ]);
    // the built-in Cancel resolves false via monkey-patching close
    const overlay = document.querySelector('.modal-overlay:last-of-type');
    if (overlay) {
      const orig = (overlay as HTMLElement).remove.bind(overlay);
      (overlay as HTMLElement).remove = () => { orig(); };
    }
    // resolve false when overlay is removed without confirming (cancel / backdrop)
    const observer = new MutationObserver(() => {
      if (!document.contains(overlay)) { observer.disconnect(); resolve(false); }
    });
    observer.observe(document.body, { childList: true });
    m.open();
  });
}
