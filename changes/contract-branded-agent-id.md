---
changelog: contracts
section: Changed
---

- Agent ids in responses are now typed `AgentId`: `AgentResource.id` and its
  `createdByAgent.agentId`, `AgentVersionResource.agentId`, `SessionResource.agentId`,
  `RunResource.agentId` (and the webhook event's run, which picks it), `ProjectResource.defaultAgentId`,
  `ProjectSessionResponse.agentId`, `SurfaceSessionResponse.agentId`, the lead and members of an
  `AgentTeamVersion`, the Builder's `draft_save` output, `DeleteModelConnectionResponse.referencedBy`,
  `EndpointClientResource.agentIds`, `EvaluationResource.agentId` and `EvaluationRunResource.agentId`,
  `PlatformExportResponse.agentId`, `RunTelemetry.agentId` and `TriggerResource.agentId`. The type
  checker now refuses an agent id where a workspace, run, session or principal id is expected. It is
  still a plain string at runtime, and the JSON on the wire does not change. Request fields stay
  plain `string`, so code that passes an agent id it holds as a string keeps compiling. If you build
  one of these response shapes yourself, for example in a test fixture, make the id with
  `AgentId.parse(value)` from `@indx-workspace/contracts`; it checks that the value is a UUID.
