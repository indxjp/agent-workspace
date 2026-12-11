/**
 * `openConnectionStore` — opens a customer's bucket or a server folder from a connection URL and a
 * credential (the storage design, §04 "One setting" and §05 Security). Read-only unless `writable`;
 * an S3 or Azure endpoint is checked against the egress policy and the client then connects only to the
 * addresses that were checked; a `file` connection stays under the operator's listed roots.
 *
 * Behind an outbound proxy (`options.proxy`, the deployment's `HTTPS_PROXY`, `HTTP_PROXY` and
 * `NO_PROXY`) the check still runs first, on the endpoint's name and every address it resolves
 * to, so a refused target never reaches the proxy. An allowed one is then tunnelled through the
 * proxy with `CONNECT` instead of being pinned: the proxy resolves the name itself, so the pinning
 * is replaced by the proxy's own resolution. A `NO_PROXY` target keeps the pinned sockets. A GCS
 * connection dials Google's fixed API host with the SDK's own transport, which follows the same
 * variables by itself.
 *
 * Every refusal to open is a {@link ConnectionStoreError} whose message is its stable code: it
 * carries no `cause`, so neither the URL nor a credential can reach a log through it. Opening an S3
 * or GCS connection sends no request, so the bucket's own refusal (a key it denies, a bucket that
 * is gone) appears at the store's first operation, as the provider's error; read only its status,
 * through `storageProviderStatus` or `storageRefusalClass` (`connection-refusal.ts`).
 *
 * A `file` connection reads the folder as it is on disk (`folder-store.ts`), not the platform's own
 * `objects/` tree. Each kind's opener is in `connection-openers.ts`, reached through its backend
 * descriptor (`backend-kinds.ts`).
 */
import {
  StorageConnectionCredentialSchema,
  type StorageConnectionProblemCode,
} from '@indx-workspace/contracts/storage-connections';
import { parseStorageUrl, type StorageLocation } from '@indx-workspace/contracts/storage-url';

import { storageBackend } from './backend-kinds.js';
import {
  ConnectionStoreError,
  type ConnectionCredential,
  type ConnectionStoreOptions,
} from './connection-openers.js';
import type { ObjectStore } from './object-store.js';

export {
  ConnectionStoreError,
  parseServiceAccount,
  resolveFileRoot,
  type ConnectionCredential,
  type ConnectionStoreOptions,
} from './connection-openers.js';

/** A read-only connection was asked to write, or to sign an upload. */
export class ReadOnlyStoreError extends Error {
  public readonly code =
    'storage_connection_write_not_allowed' satisfies StorageConnectionProblemCode;

  public constructor() {
    super('storage_connection_write_not_allowed');
    this.name = 'ReadOnlyStoreError';
  }
}

/**
 * How each `ObjectStore` member is treated by a read-only connection. A member added to the
 * interface fails `tsc` here until it is classified, and the tests walk this table.
 */
export const MEMBER_ACCESS = {
  capabilities: 'read',
  head: 'read',
  read: 'read',
  listPage: 'read',
  delete: 'write',
  copy: 'write',
  write: 'write',
  createSignedUrl: 'sign',
} as const satisfies Record<keyof ObjectStore, 'read' | 'write' | 'sign'>;

const refuseWrite = (): Promise<never> => Promise.reject(new ReadOnlyStoreError());

/** The refusal of a write, after cancelling a streamed body nobody will read. */
async function refuseStreamedWrite(body: ReadableStream<Uint8Array> | Uint8Array): Promise<never> {
  const refusal = new ReadOnlyStoreError();
  if (body instanceof ReadableStream) {
    try {
      await body.cancel(refusal);
    } catch (cancelFailure) {
      throw new AggregateError([refusal, cancelFailure], refusal.message, { cause: cancelFailure });
    }
  }
  throw refusal;
}

/** `store` with every write path refused, including a signed PUT URL. */
export function readOnlyStore(store: ObjectStore): ObjectStore {
  const sign = store.createSignedUrl?.bind(store);
  return {
    capabilities: store.capabilities,
    head: (key) => store.head(key),
    read: (key, options) => store.read(key, options),
    listPage: (prefix, options) => store.listPage(prefix, options),
    delete: refuseWrite,
    copy: refuseWrite,
    write: (_key, body) => refuseStreamedWrite(body),
    ...(sign === undefined
      ? {}
      : {
          createSignedUrl: (key, request) =>
            request.method === 'GET' ? sign(key, request) : refuseWrite(),
        }),
  };
}

async function openLocation(
  location: StorageLocation,
  credential: ConnectionCredential,
  options: ConnectionStoreOptions,
): Promise<ObjectStore> {
  if (credential.provider !== location.kind) {
    throw new ConnectionStoreError('storage_connection_url_invalid');
  }
  return storageBackend(location).openConnection(location, credential, options);
}

/**
 * Open the store `url` names with `credential`. Read-only unless `options.writable`. S3 and Azure
 * sockets are pinned to the addresses the endpoint check saw, or tunnelled through the outbound
 * proxy that applies to the endpoint once it has passed that check.
 */
// @story US-STO-12
export async function openConnectionStore(
  url: string,
  credential: ConnectionCredential,
  options: ConnectionStoreOptions,
): Promise<ObjectStore> {
  const parsed = parseStorageUrl(url);
  if (!parsed.ok) {
    throw new ConnectionStoreError(
      parsed.secret === true
        ? 'storage_connection_url_has_secret'
        : 'storage_connection_url_invalid',
    );
  }
  if (!StorageConnectionCredentialSchema.safeParse(credential).success) {
    throw new ConnectionStoreError('storage_connection_url_invalid');
  }
  options.signal?.throwIfAborted();
  const store = await openLocation(parsed.location, credential, options);
  options.signal?.throwIfAborted();
  return options.writable ? store : readOnlyStore(store);
}
