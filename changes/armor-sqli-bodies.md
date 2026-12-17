---
changelog: cli
section: Fixed
---

- With `armor: true`, the Cloud Armor SQL injection rule no longer refuses requests that carry a body (`POST`, `PUT`, `PATCH`), so chat messages, skills and uploads that mention SQL go through. Requests without a body are still inspected; the server passes request values to PostgreSQL as parameters.
