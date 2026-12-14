// OpenBoost token relay — an optional, self-hosted, 60-line pass-through for
// OAuth token exchanges on platforms that block browser calls (TikTok, Meta).
//
// It holds no state, stores nothing, logs nothing. Deploy:
//   npm i -g wrangler && wrangler deploy relay/worker.js
// Then set the relay URL in the app's Connect tab.
//
// AGPL-3.0-or-later per LICENSE. (c) OpenBoost contributors.

const ALLOWED_HOSTS = new Set([
  'open-api.tiktok.com',
  'graph.facebook.com',
  'www.tiktok.com',
]);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Content-Type': 'application/json',
};

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const url = new URL(request.url);
    if (url.pathname !== '/token') {
      return new Response(JSON.stringify({ error: 'use POST /token?host=<allowed-host>&path=<endpoint>' }), { status: 400, headers: CORS });
    }

    const host = url.searchParams.get('host') ?? '';
    const path = url.searchParams.get('path') ?? '';
    if (!ALLOWED_HOSTS.has(host)) {
      return new Response(JSON.stringify({ error: `host not allowed: ${host}` }), { status: 403, headers: CORS });
    }

    const upstream = await fetch(`https://${host}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: await request.text(),
    });

    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: CORS,
    });
  },
};
