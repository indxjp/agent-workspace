---
changelog: cli
section: Changed
---

- `aw deploy` on `gcp-cloudrun` gives the Cloud SQL proxy beside web, the gateway and each app a
  quarter of a CPU instead of a whole one, and bills the runner manager's CPU only during requests.
