---
changelog: contracts
section: Added
---

- `environments.production.apps.<name>.backgroundWork` (target `gcp-cloudrun`): `false`, beside
  `alwaysOn: false`, bills an app's CPU only during requests. For an app without recipes. Unset or
  `true` keeps the CPU allocated while an instance is up, as before.
