---
changelog: platform
section: Fixed
---

- `PUT /api/demo/verification/{workspaceId}` (Agent Store operator route) takes an optional `?entry=<slug>` that copies that one entry into the verification workspace, with the same workspace checks (`400 invalid_entry` for a value that is not a slug, `404 verification_entry_not_found` for an entry the deployment holds no template for). The staging deploy's verification refresh now sends one request per seeded entry, one after another, instead of one request copying every entry, which ran past Cloud Run's 300 s request limit and failed with `504`. Without `entry` the route copies every entry as before.
