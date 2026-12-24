---
changelog: cli
section: Added
---

- `aw deploy` on `gcp-cloudrun` passes `gcp.sandboxEntry` to the Terraform module, which for `vm`
  creates one `e2-micro` in place of the internal load balancer, and names it in the plan's idle cost.
