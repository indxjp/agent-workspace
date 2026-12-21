---
changelog: contracts
section: Added
---

- `environments.production.apps.<name>.alwaysOn` (target `gcp-cloudrun`): `false` lets an app scale
  to zero between requests. Unset or `true` keeps one instance running, as before.
- `environments.production.gcp.webAlwaysOn`: `false` lets the web service scale to zero between
  requests, for a preview. Unset or `true` keeps it running, as before.
