import { z } from 'zod';

/**
 * RFC 9562 canonical textual form, any version. Every resource id the control plane issues is a
 * `uuid` column, so a path or body id is parsed before it is looked up — never passed through to a
 * store to see what happens.
 */
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** A resource identifier as the API mints it. */
export const UuidSchema = z.string().regex(UUID_PATTERN, 'must be a UUID');

/**
 * An ISO-8601 instant as every response renders it: persistence `Date` values cross the wire as
 * strings, never as epoch numbers.
 */
export const IsoDateTimeSchema = z.iso.datetime();

/**
 * Ids the type checker tells apart (refactoring part 02, steps 2 and 5). A branded id is the same string
 * at runtime and each field keeps the schema it had; only the type changes, so a `RunId` cannot be
 * passed where a `WorkspaceId` is expected.
 *
 * Only response fields carry a brand. Request fields stay plain `string`, so a caller can still pass
 * an id it holds as a string, and a branded id from a response is a string too. To make a branded id
 * yourself (a test fixture, an id read from your own store), call `WorkspaceId.parse`,
 * `RunId.parse`, `SessionId.parse`, `PrincipalId.parse` or `AgentId.parse`: each checks that the
 * value is a UUID, the form the API mints.
 */
export function asWorkspaceId<Schema extends z.ZodString>(schema: Schema) {
  return schema.brand<'WorkspaceId'>();
}

/** See {@link asWorkspaceId}. */
export function asRunId<Schema extends z.ZodString>(schema: Schema) {
  return schema.brand<'RunId'>();
}

/** See {@link asWorkspaceId}. */
export function asSessionId<Schema extends z.ZodString>(schema: Schema) {
  return schema.brand<'SessionId'>();
}

/** See {@link asWorkspaceId}. */
export function asPrincipalId<Schema extends z.ZodString>(schema: Schema) {
  return schema.brand<'PrincipalId'>();
}

/** See {@link asWorkspaceId}. */
export function asAgentId<Schema extends z.ZodString>(schema: Schema) {
  return schema.brand<'AgentId'>();
}

/** A workspace's id, as every response renders it. Make one with {@link WorkspaceId.parse}. */
export type WorkspaceId = string & z.core.$brand<'WorkspaceId'>;

/** Makes a {@link WorkspaceId} type from a string: a test fixture, an id read from your own store. */
export const WorkspaceId = Object.freeze({
  /** Checks that `value` is a UUID and brands it. Throws a `ZodError` when it is not. */
  parse: (value: unknown): WorkspaceId => asWorkspaceId(UuidSchema).parse(value),
});

/** A run's id, as every response renders it. Make one with {@link RunId.parse}. */
export type RunId = string & z.core.$brand<'RunId'>;

/** Makes a {@link RunId} type from a string: a test fixture, an id read from your own store. */
export const RunId = Object.freeze({
  /** Checks that `value` is a UUID and brands it. Throws a `ZodError` when it is not. */
  parse: (value: unknown): RunId => asRunId(UuidSchema).parse(value),
});

/** A session's id, as every response renders it. Make one with {@link SessionId.parse}. */
export type SessionId = string & z.core.$brand<'SessionId'>;

/** Makes a {@link SessionId} type from a string: a test fixture, an id read from your own store. */
export const SessionId = Object.freeze({
  /** Checks that `value` is a UUID and brands it. Throws a `ZodError` when it is not. */
  parse: (value: unknown): SessionId => asSessionId(UuidSchema).parse(value),
});

/**
 * A workspace principal's id (`workspace_principals.id`): the member or API key that owns or did
 * something. Make one with {@link PrincipalId.parse}.
 */
export type PrincipalId = string & z.core.$brand<'PrincipalId'>;

/** Makes a {@link PrincipalId} type from a string: a test fixture, an id read from your own store. */
export const PrincipalId = Object.freeze({
  /** Checks that `value` is a UUID and brands it. Throws a `ZodError` when it is not. */
  parse: (value: unknown): PrincipalId => asPrincipalId(UuidSchema).parse(value),
});

/** An agent's id (`agents.id`), as every response renders it. Make one with {@link AgentId.parse}. */
export type AgentId = string & z.core.$brand<'AgentId'>;

/** Makes an {@link AgentId} type from a string: a test fixture, an id read from your own store. */
export const AgentId = Object.freeze({
  /** Checks that `value` is a UUID and brands it. Throws a `ZodError` when it is not. */
  parse: (value: unknown): AgentId => asAgentId(UuidSchema).parse(value),
});
