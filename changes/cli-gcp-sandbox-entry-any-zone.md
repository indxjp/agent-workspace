---
changelog: cli
section: Fixed
---

- `aw deploy` on `gcp-cloudrun` with `sandboxEntry: vm` lets the VM start in any zone of the region, so
  a zone without `e2-micro` capacity no longer leaves the sandboxes without an entry.
