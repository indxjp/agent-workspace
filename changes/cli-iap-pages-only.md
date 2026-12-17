---
changelog: cli
section: Added
---

- `aw deploy` on `gcp-cloudrun` passes `gcp.iapPagesOnly` to the Terraform module, which then serves
  the paths programs call through a second load balancer backend without Identity-Aware Proxy.
