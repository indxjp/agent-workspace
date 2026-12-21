---
changelog: contracts
section: Added
---

- `environments.production.gcp.iapPagesOnly` (with `iap: true`): Identity-Aware Proxy covers the
  pages only, and `/api`, `/mcp`, `/.well-known`, `/oauth/token` and `/oauth/revoke` keep the web
  app's own authentication. Unset or `false` covers every path, as before.
