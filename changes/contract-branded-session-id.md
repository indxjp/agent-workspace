---
changelog: contracts
section: Changed
---

- Session ids in responses are now typed `SessionId`: `SessionResource.id`, `RunResource.sessionId`
  (and the webhook event's run, which picks it), `ProjectSessionMoveResponse.sessionId` and
  `SurfaceSessionResponse.sessionId`. The type checker now refuses a session id where a run id or
  a workspace id is expected. It is still a plain string at runtime, and the JSON on the wire does
  not change. Request fields stay plain `string`, so code that passes a session id it holds as a
  string keeps compiling. To make a `SessionId` yourself, for example in a test fixture, call
  `SessionId.parse(value)` from `@indx-workspace/contracts`; it checks that the value is a UUID.
