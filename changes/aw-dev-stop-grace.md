---
changelog: aw
section: Fixed
---

- Stopping `aw dev` no longer leaves the embedded PostgreSQL running when the local runtime is slow to stop. `aw dev` now waits for the runtime's own shutdown (up to 15 s) before it kills it, so the next `aw dev` no longer reports the database port in use.
