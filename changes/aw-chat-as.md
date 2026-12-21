---
changelog: aw
section: Added
---

- `aw chat [agent] --as <customer-id>` sends the value as the run's `subject` (ADR-0142 D2) on every
  turn, so an agent whose tool opts in to the identity assertion can be tried on a local `aw dev`
  runtime as a test customer instead of being refused with `connector_identity_unsupported`. The
  value follows `subject`'s contract (1 to 256 characters, else exit 2), and `--as` is refused
  (exit 1) when the target is not this machine; in production a backend names its users with its
  own API key and `runs.start({ subject })`.
