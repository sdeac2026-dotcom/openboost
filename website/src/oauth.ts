// OAuth 2.0 connection flows for the three publishing platforms.
//
// Google supports browser-direct token exchange (CORS on the token endpoint).
// TikTok and Meta do not — their token endpoints refuse browser calls, so the
// app offers a manual paste flow or a self-hosted relay (see /relay). After
// the exchange, every API call itself runs browser-direct.

import { h, toast, clear } from './ui';
import { idbGet, idbPut, idbDelete, idbGetAll, idbClear } from './storage';

export interface PlatformCfg {
  id: string;
  label: string;
  authUrl: string;
  tokenUrl: string;
  scopes: string[];
  adsScopes: string[];
  pkce: boolean;
  corsExchange: boolean;
  color: string;
  docsUrl: string;
  notes: string[];
}

export const PLATFORMS: PlatformCfg[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
    ],
    adsScopes: ['https://www.googleapis.com/auth/adwords'],
    pkce: true,
    corsExchange: true,
    color: '#ff4d4d',
    docsUrl: 'https://developers.google.com/youtube/v3/guides/uploading_a_video',
    notes: [
      'Register a Web-application OAuth client in Google Cloud Console and add this app URL as an authorized redirect URI.',
      'Consent screen in "Testing" mode covers up to 100 test users — enough for one agency team.',
    ],
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    authUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open-api.tiktok.com/v2/oauth/token/',
    scopes: ['user.info.basic', 'video.upload', 'video.publish', 'video.list'],
    adsScopes: [],
    pkce: false,
    corsExchange: false,
    color: '#25f4ee',
    docsUrl: 'https://developers.tiktok.com/doc/content-posting-api-get-started',
    notes: [
      'Direct Post requires an approved Content Posting API app (audit).',
      'Token exchange is CORS-blocked in browsers: paste the token manually once, or deploy the open relay.',
    ],
  },
  {
    id: 'meta',
    label: 'Meta (FB / IG)',
    authUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'read_insights', 'business_management'],
    adsScopes: ['ads_management', 'ads_read'],
    pkce: false,
    corsExchange: false,
    color: '#4d7cff',
    docsUrl: 'https://developers.facebook.com/docs/video-api/guides/facebook-direct-publishing',
    notes: [
      'Page publishing + insights scopes; add instagram_content_publish to cross-post Reels.',
      'Marketing (boost) scopes require app review and business verification.',
      'Token exchange is CORS-blocked in browsers: paste a long-lived page token, or deploy the relay.',
    ],
  },
];

export interface Connection {
  id: string;
  platform: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  connectedAt: number;
  accountLabel?: string;
}

// ---------------------------------------------------------------- PKCE

async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = base64Url(bytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

function base64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function redirectUri(): string {
  return `${location.origin}${location.pathname}`;
}

// ---------------------------------------------------------------- connect

export async function connectPlatform(cfg: PlatformCfg): Promise<void> {
  const clientId = await getClientId(cfg.id);
  if (!clientId) {
    toast(`Add your ${cfg.label} OAuth client ID first — register a developer app, then paste its ID.`, 'warn');
    return;
  }
  const state = `${cfg.id}:${crypto.randomUUID().slice(0, 8)}`;
  sessionStorage.setItem('ob_state', state);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: cfg.scopes.join(' '),
    state,
  });
  if (cfg.id === 'youtube') {
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
  }
  if (cfg.pkce) {
    const { verifier, challenge } = await pkce();
    sessionStorage.setItem('ob_verifier', verifier);
    params.set('code_challenge', challenge);
    params.set('code_challenge_method', 'S256');
  }
  location.assign(`${cfg.authUrl}?${params.toString()}`);
}

/** Handle the OAuth redirect on page load. Returns true if the URL was consumed. */
export async function handleRedirectCallback(host: HTMLElement): Promise<boolean> {
  const q = new URLSearchParams(location.search);
  const code = q.get('code');
  const state = q.get('state');
  if (!code || !state) return false;
  const platformId = state.split(':')[0];
  const cfg = PLATFORMS.find((p) => p.id === platformId);
  if (!cfg) return false;

  // clean the URL
  history.replaceState(null, '', location.pathname);

  if (cfg.corsExchange) {
    const clientId = await getClientId(cfg.id);
    const verifier = sessionStorage.getItem('ob_verifier');
    if (!clientId) return false;
    const body = new URLSearchParams({
      client_id: clientId,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri(),
      ...(verifier ? { code_verifier: verifier } : {}),
    });
    try {
      const res = await fetch(cfg.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      const data = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
      if (!res.ok || !data.access_token) throw new Error('token exchange failed');
      await saveConnection({
        id: cfg.id, platform: cfg.id, accessToken: data.access_token,
        refreshToken: data.refresh_token, expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
        scope: data.scope, connectedAt: Date.now(),
      });
      sessionStorage.removeItem('ob_verifier');
      toast(`${cfg.label} connected — tokens stored in this browser only.`, 'ok');
    } catch {
      toast(`${cfg.label} token exchange failed. Try again.`, 'danger');
    }
    return true;
  }

  // CORS-blocked platforms: manual exchange assistant
  renderManualExchange(host, cfg, code);
  return true;
}

function renderManualExchange(host: HTMLElement, cfg: PlatformCfg, code: string): void {
  clear(host);
  host.append(
    h('div', { class: 'panel' },
      h('h3', {}, `Connect ${cfg.label} — finish the exchange`),
      h('p', { class: 'muted' },
        `${cfg.label}'s token endpoint does not accept browser calls (CORS). Copy the authorization code below and exchange it once — via the `,
        h('a', { href: 'https://github.com/sdeac2026-dotcom/openboost/tree/main/relay', target: '_blank', rel: 'noreferrer' }, 'self-hosted relay'),
        ` or any HTTP client — then paste the resulting access token here.`),
      h('label', { class: 'field' }, h('span', {}, 'Authorization code'),
        h('input', { type: 'text', readonly: true, value: code, onClick: (e: Event) => (e.target as HTMLInputElement).select() })),
      h('label', { class: 'field' }, h('span', {}, 'Access token'),
        h('input', { type: 'text', placeholder: 'paste the access_token here', id: 'manual-token' } as Record<string, unknown>)),
      h('button', {
        class: 'btn btn-primary', onClick: async () => {
          const token = (document.getElementById('manual-token') as HTMLInputElement).value.trim();
          if (!token) { toast('Paste the access token first.', 'warn'); return; }
          await saveConnection({ id: cfg.id, platform: cfg.id, accessToken: token, connectedAt: Date.now() });
          toast(`${cfg.label} connected.`, 'ok');
          location.hash = '#connect';
          location.reload();
        },
      }, 'Save token'),
      h('p', { class: 'small muted', style: 'margin-top:14px' },
        `curl -X POST ${cfg.tokenUrl} -d code=<code> -d client_id=<your_client_id> -d grant_type=authorization_code -d redirect_uri=${redirectUri()}`),
    )
  );
}

// ---------------------------------------------------------------- connections

export async function saveConnection(c: Connection): Promise<void> {
  await idbPut('connections', c as unknown as Record<string, unknown>);
}

export async function getConnection(id: string): Promise<Connection | undefined> {
  return idbGet<Connection>('connections', id);
}

export async function allConnections(): Promise<Connection[]> {
  return idbGetAll<Connection>('connections');
}

export async function disconnectPlatform(id: string): Promise<void> {
  const cfg = PLATFORMS.find((p) => p.id === id);
  const conn = await getConnection(id);
  if (cfg && conn && id === 'youtube') {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(conn.accessToken)}`, { method: 'POST' }); } catch { /* offline is fine */ }
  }
  await idbDelete('connections', id);
  toast(`${cfg?.label ?? id} disconnected.`, 'ok');
}

export async function getClientId(platformId: string): Promise<string> {
  const row = await idbGet<{ id: string; value: string }>('settings', `client_id:${platformId}`);
  return row?.value ?? '';
}

export async function setClientId(platformId: string, value: string): Promise<void> {
  await idbPut('settings', { id: `client_id:${platformId}`, value });
}

export async function clearAllClientIdCache(): Promise<void> {
  await idbClear('settings');
}

// ---------------------------------------------------------------- view

export function connectView(): HTMLElement {
  const host = h('div');
  renderConnectView(host);
  return host;
}

async function renderConnectView(host: HTMLElement): Promise<void> {
  clear(host);
  for (const cfg of PLATFORMS) {
    const conn = await getConnection(cfg.id);
    const clientId = await getClientId(cfg.id);
    const card = h('div', { class: 'panel' },
      h('div', { class: 'panel-head' },
        h('h3', { style: `margin:0;color:${cfg.color}` }, cfg.label, ' ',
          conn ? h('span', { class: 'badge badge-ok' }, 'connected') : h('span', { class: 'badge' }, 'not connected')),
        conn ? h('button', { class: 'btn btn-danger btn-sm', onClick: async () => { await disconnectPlatform(cfg.id); renderConnectView(host); } }, 'Disconnect') : null),
      h('p', { class: 'small muted', style: 'margin:0 0 10px' }, ...cfg.notes.map((n) => [n, h('br')] as (Node | string)[]).flat()),
      h('div', { class: 'chips', style: 'margin-bottom:12px' },
        ...cfg.scopes.map((s) => h('span', { class: 'chip scope-chip' }, s))),
      cfg.adsScopes.length
        ? h('div', { class: 'chips', style: 'margin-bottom:12px' }, ...cfg.adsScopes.map((s) => h('span', { class: 'chip scope-chip' }, `ads: ${s}`)))
        : null,
      h('div', { class: 'row' },
        h('input', {
          type: 'text', placeholder: 'OAuth client ID', value: clientId, style: 'flex:1',
          onchange: async (e: Event) => { await setClientId(cfg.id, (e.target as HTMLInputElement).value.trim()); toast('Client ID saved locally.', 'ok'); },
        } as Record<string, unknown>),
        h('button', { class: 'btn btn-primary', onClick: () => connectPlatform(cfg) }, conn ? 'Reconnect' : 'Connect')),
    );
    host.append(card);
  }
  host.append(
    h('p', { class: 'small muted' },
      'Scope names match platform documentation at the time of writing. Register your developer apps at ',
      h('a', { href: 'https://console.cloud.google.com/', target: '_blank', rel: 'noreferrer' }, 'Google Cloud'),
      ', ',
      h('a', { href: 'https://developers.tiktok.com/', target: '_blank', rel: 'noreferrer' }, 'TikTok for Developers'),
      ', ',
      h('a', { href: 'https://developers.facebook.com/', target: '_blank', rel: 'noreferrer' }, 'Meta for Developers'),
      '.')
  );
}
