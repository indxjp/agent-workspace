---
changelog: cli
section: Added
---

- `aw deploy` on `gcp-cloudrun` passes an app's `alwaysOn` to the Terraform module, which sets the
  minimum number of instances to 0 for `alwaysOn: false`.
- `aw deploy` on `gcp-cloudrun` passes `gcp.webAlwaysOn` to the Terraform module, which for `false`
  sets the web minimum to 0 and creates no uptime check.
