import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  AgentTeamResource,
  AgentTeamVersion,
  CreateAgentTeamRequest,
  CreateAgentTeamVersionRequest,
} from './agent-teams.js';
import type { AgentPointerMove, AgentVersionResource } from './agent-versions.js';
import type { AgentCreatedByAgent, AgentResource } from './agents.js';
import type { BuilderToolInputs, BuilderToolOutputs } from './builder.js';
import type { ConnectorResource } from './connectors.js';
import type {
  CreateEndpointClientRequest,
  EndpointClientResource,
  UpdateEndpointClientRequest,
} from './endpoint-clients.js';
import type { EvaluationResource, EvaluationRunResource } from './evaluations.js';
import { AgentId, PrincipalId, RunId, SessionId, WorkspaceId } from './identifiers.js';
import type { DeleteModelConnectionResponse } from './models.js';
import type { AgentCreatedAuditDetails, AuditEvent, RunTelemetry } from './observability.js';
import type { PlatformExportResponse } from './platforms.js';
import type {
  ProjectCreateInput,
  ProjectResource,
  ProjectSessionMoveResponse,
  ProjectSessionResponse,
} from './projects.js';
import type { RunDetail, RunResource, StartRunRequest } from './runs.js';
import type { SessionResource } from './sessions.js';
import type { SurfaceSessionRequest, SurfaceSessionResponse } from './surfaces.js';
import type { MembershipResource, MeResponse } from './team.js';
import type { CreateTriggerRequest, TriggerResource } from './triggers.js';
import type { WebhookEvent } from './webhooks.js';
import type { WorkspaceResource } from './workspaces.js';

const UUID = '3f2b8c1e-9d4a-4e7b-8c2d-1a5f6e7d8c9b';

type Element<List> = List extends readonly (infer Item)[] ? Item : never;

describe('branded ids (refactoring part 02, steps 2 and 5)', () => {
  it('parse brands a UUID and gives back the same string', () => {
    expect(RunId.parse(UUID)).toBe(UUID);
    expect(WorkspaceId.parse(UUID)).toBe(UUID);
    expect(SessionId.parse(UUID)).toBe(UUID);
    expect(PrincipalId.parse(UUID)).toBe(UUID);
    expect(AgentId.parse(UUID)).toBe(UUID);
  });

  it('parse refuses a value that is not a UUID', () => {
    expect(() => RunId.parse('run-1')).toThrow('must be a UUID');
    expect(() => WorkspaceId.parse('')).toThrow('must be a UUID');
    expect(() => RunId.parse(42)).toThrow();
    expect(() => SessionId.parse('session-1')).toThrow('must be a UUID');
    expect(() => PrincipalId.parse('principal-1')).toThrow('must be a UUID');
    expect(() => AgentId.parse('agent-1')).toThrow('must be a UUID');
  });

  it('response fields carry the brand', () => {
    expectTypeOf<RunResource['id']>().toEqualTypeOf<RunId>();
    expectTypeOf<RunResource['workspaceId']>().toEqualTypeOf<WorkspaceId>();
    expectTypeOf<RunResource['parentRunId']>().toEqualTypeOf<RunId | null>();
    expectTypeOf<WorkspaceResource['id']>().toEqualTypeOf<WorkspaceId>();
    expectTypeOf<SessionResource['id']>().toEqualTypeOf<SessionId>();
    expectTypeOf<RunResource['sessionId']>().toEqualTypeOf<SessionId>();
    expectTypeOf<ProjectSessionMoveResponse['sessionId']>().toEqualTypeOf<SessionId>();
    expectTypeOf<SurfaceSessionResponse['sessionId']>().toEqualTypeOf<SessionId>();
  });

  it('every principal id a response carries is a PrincipalId', () => {
    expectTypeOf<AgentResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<AgentTeamResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<AgentVersionResource['createdByPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<AgentPointerMove['movedByPrincipalId']>().toEqualTypeOf<PrincipalId | null>();
    expectTypeOf<AuditEvent['actorPrincipalId']>().toEqualTypeOf<PrincipalId | null>();
    expectTypeOf<ConnectorResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<EndpointClientResource['actsForPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<MembershipResource['principalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<MeResponse['principalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<ProjectResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<SessionResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
    expectTypeOf<TriggerResource['ownerPrincipalId']>().toEqualTypeOf<PrincipalId>();
  });

  it('every agent id a response carries is an AgentId', () => {
    expectTypeOf<AgentResource['id']>().toEqualTypeOf<AgentId>();
    expectTypeOf<
      NonNullable<AgentResource['createdByAgent']>['agentId']
    >().toEqualTypeOf<AgentId | null>();
    expectTypeOf<AgentVersionResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<AgentTeamVersion['lead']['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<Element<AgentTeamVersion['members']>['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<BuilderToolOutputs['draft_save']['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<
      Element<DeleteModelConnectionResponse['referencedBy']>['agentId']
    >().toEqualTypeOf<AgentId>();
    expectTypeOf<Element<EndpointClientResource['agentIds']>>().toEqualTypeOf<AgentId>();
    expectTypeOf<EvaluationResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<EvaluationRunResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<PlatformExportResponse['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<ProjectResource['defaultAgentId']>().toEqualTypeOf<AgentId | null>();
    expectTypeOf<ProjectSessionResponse['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<RunResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<RunDetail['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<RunTelemetry['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<SessionResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<SurfaceSessionResponse['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<TriggerResource['agentId']>().toEqualTypeOf<AgentId>();
    expectTypeOf<WebhookEvent['data']['run']['agentId']>().toEqualTypeOf<AgentId>();
  });

  it('a run id is not a workspace id, and a plain string is neither', () => {
    expectTypeOf<RunId>().not.toExtend<WorkspaceId>();
    expectTypeOf<string>().not.toExtend<RunId>();
    expectTypeOf<RunId>().toExtend<string>();
    expectTypeOf<SessionId>().not.toExtend<RunId>();
    expectTypeOf<SessionId>().not.toExtend<WorkspaceId>();
    expectTypeOf<string>().not.toExtend<SessionId>();
    expectTypeOf<PrincipalId>().not.toExtend<WorkspaceId>();
    expectTypeOf<PrincipalId>().not.toExtend<RunId>();
    expectTypeOf<string>().not.toExtend<PrincipalId>();
    expectTypeOf<AgentId>().not.toExtend<PrincipalId>();
    expectTypeOf<AgentId>().not.toExtend<SessionId>();
    expectTypeOf<AgentId>().not.toExtend<WorkspaceId>();
    expectTypeOf<AgentId>().not.toExtend<RunId>();
    expectTypeOf<string>().not.toExtend<AgentId>();
  });

  it('request fields and the agent lineage run id stay plain strings', () => {
    expectTypeOf<NonNullable<StartRunRequest['sessionId']>>().toEqualTypeOf<string>();
    expectTypeOf<
      NonNullable<SurfaceSessionRequest['resume']>['sessionId']
    >().toEqualTypeOf<string>();
    expectTypeOf<SessionResource['engineSessionId']>().toEqualTypeOf<string | null>();
    expectTypeOf<
      NonNullable<CreateAgentTeamRequest['version']>['lead']['agentId']
    >().toEqualTypeOf<string>();
    expectTypeOf<AgentCreatedByAgent['runId']>().toEqualTypeOf<string>();
    expectTypeOf<
      NonNullable<CreateAgentTeamVersionRequest['lead']>['agentId']
    >().toEqualTypeOf<string>();
    expectTypeOf<BuilderToolInputs['trial_run']['agentId']>().toEqualTypeOf<string>();
    expectTypeOf<Element<CreateEndpointClientRequest['agentIds']>>().toEqualTypeOf<string>();
    expectTypeOf<
      Element<NonNullable<UpdateEndpointClientRequest['agentIds']>>
    >().toEqualTypeOf<string>();
    expectTypeOf<NonNullable<ProjectCreateInput['defaultAgentId']>>().toEqualTypeOf<string>();
    expectTypeOf<CreateTriggerRequest['agentId']>().toEqualTypeOf<string>();
    // A stored audit detail, not a response field: the server writes it, `GET /api/audit-events`
    // does not render it.
    expectTypeOf<AgentCreatedAuditDetails['agentId']>().toEqualTypeOf<string>();
  });
});
