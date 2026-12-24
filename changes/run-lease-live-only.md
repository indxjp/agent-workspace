---
changelog: platform
section: Changed
---

- PostgreSQL now refuses a run lease on a run that is not `running`, and a lease token without its
  expiry (`runs_lease_only_while_running` and `runs_lease_token_has_expiry`, migration 0112). The
  migration first clears any lease that a stop by a release before 0.6.14 left on a stopped run,
  then validates both checks. Upgrade through 0.6.14: while a release before 0.6.14 still serves
  beside this one in a rolling deploy, its interrupt or stale sweep of a run this release claimed
  is refused until the old replicas are gone. The API is unchanged (ADR-0151-FU-1440 gap 3).
