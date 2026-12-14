# OpenBoost

<p>
  <img alt="license" src="https://img.shields.io/badge/license-AGPL--3.0-blue">
  <img alt="language" src="https://img.shields.io/badge/core-Rust%20%2F%20WASM-orange">
  <img alt="app" src="https://img.shields.io/badge/app-TypeScript-3178c6">
  <img alt="backend" src="https://img.shields.io/badge/backend-none-34d399">
  <img alt="PRs" src="https://img.shields.io/badge/PRs-welcome-brightgreen">
</p>

**Publish everywhere. Boost what performs.** OpenBoost is the open-source, client-side growth platform for marketing agencies: publish to TikTok, YouTube and Facebook from one place, auto-fit every video to each platform's algorithm, and let a bandit allocate your paid-boost budget to whatever is converting — all from the browser, with **no login and no backend**.

- **Live app:** https://sdeac2026-dotcom.github.io/openboost/app.html
- **Docs:** https://sdeac2026-dotcom.github.io/openboost/docs.html
- **Landing:** https://sdeac2026-dotcom.github.io/openboost/

## Why

Running client content across three networks means three browsers, three upload flows, three analytics tabs and a spreadsheet that lies about which platform deserves next week's budget. OpenBoost replaces that with one static page that connects directly to the six platform APIs and keeps every byte — files, tokens, metrics — on the operator's device.

| The pitch | The reality |
| --- | --- |
| No accounts, no server | OAuth 2.0 straight from the browser; tokens live in IndexedDB |
| 240 MB uploads from a static page | Files stage to OPFS and upload as resumable 8 MB chunks — never fully in memory |
| Algorithm-aware publishing | AutoFit checks each video against each platform's spec and emits the ffmpeg job to fix it |
| Budget that spends itself well | Thompson-sampling bandit shifts dollars toward the platform with the best views-per-dollar |
| Deletable by design | One-click local wipe; remote deletion via each platform's official API |

## The six APIs

Three for publishing, three for paid amplification:

| Purpose | API | Browser-direct |
| --- | --- | --- |
| TikTok publishing | TikTok Content Posting API | chunked direct post (token exchange needs the relay) |
| YouTube publishing | YouTube Data API v3 | resumable upload, fully in-browser |
| FB/IG publishing | Meta Graph API | resumable transfer (token exchange needs the relay) |
| TikTok ads | TikTok Marketing API | via Business Center |
| YouTube ads | Google Ads API | needs developer-token approval |
| FB/IG ads | Meta Marketing API | browser-direct once a page token exists |

Exact scopes per platform (and how to get each app approved): **[docs — scopes & permissions](https://sdeac2026-dotcom.github.io/openboost/docs.html#scopes)**.

## Architecture

```
┌────────────────────────────── your browser ──────────────────────────────┐
│  website/src (TypeScript, no framework)                                   │
│  ├─ Connect   OAuth 2.0 PKCE  ──▶ TikTok / Google / Meta authorize URLs   │
│  ├─ Library   OPFS staging ──▶ chunked resumable uploads (8 MB slices)   │
│  ├─ AutoFit   Rust/WASM + TS parity ──▶ compliance reports, ffmpeg jobs  │
│  ├─ Boost     bandit + CPM model ──▶ Marketing API campaign specs         │
│  └─ Privacy   OPFS + IndexedDB wipe, remote delete endpoints             │
│  storage: IndexedDB (records) · OPFS (media) · localStorage (prefs)      │
└───────────────────────────────────────────────────────────────────────────┘
        no OpenBoost server — the browser talks to platform APIs directly
```

- `core/` — Rust crate compiled to WASM: the budget bandit (`budget.rs`), market/CPM targeting (`targeting.rs`), AutoFit specs and compliance (`optimizer.rs`). Unit-tested, `wasm-pack build --target web`.
- `website/src/` — TypeScript app with a parity implementation of the same math (`engine.ts`), so the static site works before any WASM compile step.
- `docs/` — the compiled static site (what GitHub Pages serves); rebuild with `npm run build`.
- `relay/` — optional 60-line Cloudflare Worker for OAuth token exchanges on the CORS-strict platforms.

## Quick start

**Just use it:** open the [app](https://sdeac2026-dotcom.github.io/openboost/app.html) — it starts in demo mode with sample insights. Then register your developer apps, paste the client IDs in Connect, approve the scopes, and you're live.

**Self-host:**

```bash
git clone https://github.com/sdeac2026-dotcom/openboost.git
cd openboost
npm install
npm run build   # rebuilds docs/ (the Pages site)
```

Deploy like the docs describe: fork → Settings → Pages → deploy from branch `main` `/docs`. Point each platform app's OAuth redirect URI at your own app URL. Optional: `wrangler deploy relay/worker.js`.

## The boost engine in one paragraph

You pay a platform; every impression is an auction between your bid (budget) and your predicted engagement rate (the platform's machine-learned estimate, seeded by your organic performance). OpenBoost projects reach as `spend / eCPM × 1000` using planning CPM ranges per market, then a Thompson-sampling bandit models each platform's views-per-dollar as a Gamma posterior and reallocates every round — 85% proportional to sampled efficiency, 15% exploration reserve. Platforms that convert budget into views earn more of tomorrow's budget; the rest get exactly enough to stay measurable. Full mechanism: **[docs — boost engine](https://sdeac2026-dotcom.github.io/openboost/docs.html#boost)**.

## Growth ethics

OpenBoost optimizes the signals the platforms genuinely rank on (completion rate, swipe-through, watch time, shares) and buys reach only through the official ad APIs. There are **no bots, no purchased likes, no engagement farms** — platforms detect them, demote them, and ban the accounts. Growth here is compounding and real, or it isn't growth.

## How this project makes money (and stays open source)

Dual licensing, the proven Grafana / MinIO / iText / Qt model:

1. **AGPL-3.0-only** — everyone may use, modify and self-host, including commercially. If you run a modified version as a network service, AGPL §13 requires sharing that source with your users.
2. **Commercial license** — for agencies and products that want to embed OpenBoost without AGPL obligations: per-team/per-company terms, warranty, support. Open an issue labeled [`commercial-inquiry`](https://github.com/sdeac2026-dotcom/openboost/issues/new?labels=commercial-inquiry).
3. **Managed tier (roadmap)** — hosted relay, multi-client workspaces, scheduled reports. Convenience revenue; the core stays free.

Permissive licenses (MIT/Apache) would let anyone close the code and resell it. AGPL keeps improvements public and makes enterprise embedding the paid product. Contributors grant the project owners the right to include their contributions in the commercial offering — that grant is what makes dual licensing legally workable (see `LICENSE-NOTICE.md` and `CONTRIBUTING.md`).

## Status & roadmap

v0.1.0 — working app shell: demo insights, OPFS staging + AutoFit analysis, boost planner with bandit allocation, OAuth flows (manual exchange assistant for TikTok/Meta), remote-deletion plumbing, full docs.

Next: in-browser transcode via ffmpeg.wasm · live campaign creation through all three Marketing APIs · learned per-account publish windows · WASM engine as default · client workspaces.

See [docs — roadmap](https://sdeac2026-dotcom.github.io/openboost/docs.html#roadmap).

## Contributing

Issues and PRs welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) (it includes the short contribution license grant that keeps dual licensing possible). By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Copyright (c) 2026 OpenBoost contributors.

Licensed under **[AGPL-3.0-only](LICENSE)** with a commercial option — see [LICENSE-NOTICE.md](LICENSE-NOTICE.md). The name "OpenBoost" and its logo are reserved by the project owners.
