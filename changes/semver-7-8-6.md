---
changelog: sdk
section: Security
---

- New projects override `semver` to 7.8.6 or later, past GHSA-rfgr-cjwv-66j6 (ReDoS in range
  parsing). The Pi engine's `@earendil-works/pi-coding-agent` 1.4.0 pins 7.8.5 exactly.
