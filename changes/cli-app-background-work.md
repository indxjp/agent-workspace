---
changelog: cli
section: Added
---

- `aw deploy` on `gcp-cloudrun` passes an app's `backgroundWork` to the Terraform module, which for
  `false` bills the app's CPU only during requests.
