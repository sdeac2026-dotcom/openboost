# Security Policy

## Design posture

OpenBoost runs entirely in your browser. Your platform API tokens live in your
IndexedDB, media files in your OPFS. There is no OpenBoost server, database or
log file for an attacker to breach. The trade-offs and rules that follow from
that:

- Never send tokens, file contents or analytics to any endpoint other than the
  official platform APIs.
- The relay stays stateless: it forwards one exchange and forgets it.
- Treat XSS as the primary threat class — the app renders no remote HTML and
  never injects user text as HTML.

## Reporting a vulnerability

Please open a GitHub security advisory
(GitHub → Security → "Report a vulnerability") or an issue labeled `security`.
Please do not open public issues for exploitable bugs.

We aim to respond within 72 hours and to ship a fix within 14 days for
anything exploitable in the app surface.

## Scope

- `website/` — the client app
- `relay/worker.js` — the optional exchange relay
- `core/` — the decision engine
- Not in scope: platform-side API behavior, GitHub Pages availability.
