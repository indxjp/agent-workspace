---
changelog: contracts
section: Changed
---

- Principal ids in responses are now typed `PrincipalId`: `ownerPrincipalId` on agents, agent
  teams, connectors, projects, sessions and triggers, `createdByPrincipalId` on an agent version,
  `movedByPrincipalId` on a pointer move, `actorPrincipalId` on an audit event,
  `actsForPrincipalId` on an endpoint client, and `principalId` on a membership and on `me`. The
  type checker now refuses a principal id where a workspace id or a run id is expected. It is still
  a plain string at runtime, and the JSON on the wire does not change. Request fields stay plain
  `string`. To make a `PrincipalId` yourself, for example in a test fixture, call
  `PrincipalId.parse(value)` from `@indx-workspace/contracts`; it checks that the value is a UUID.
