# Optional token relay

TikTok and Meta do not send CORS headers on their OAuth token endpoints, so a
pure client-side app cannot finish the code-to-token exchange in the browser.
Google does, which is why YouTube connects fully in-browser.

This relay is the minimal fix: a stateless pass-through you deploy yourself
(your domain, your Cloudflare free tier). It:

- accepts `POST /token?host=graph.facebook.com&path=/v21.0/oauth/access_token`
- forwards the body verbatim to the allow-listed host
- returns the response with CORS headers
- stores nothing, logs nothing, has no database

## Deploy

```bash
npm install -g wrangler
wrangler deploy worker.js --name openboost-relay
```

Then paste `https://openboost-relay.<your-subdomain>.workers.dev` into the
relay URL field in the app's Connect tab (or exchange tokens with any HTTP
client and paste the access token manually — both work).

## Why not just use a backend?

Because the entire product premise is that your API credentials and content
never touch anyone else's server, including ours. The relay sees one
short-lived authorization code per connection and nothing else — no tokens at
rest, no content, no analytics.
