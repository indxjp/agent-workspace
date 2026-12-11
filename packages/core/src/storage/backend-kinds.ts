/**
 * One descriptor per storage backend kind: how the platform opens its own store there
 * (`open.ts`), how a customer connection opens one (`connection-store.ts`), and which deployment
 * settings it reads from the environment (`apps/web`'s composition root). The table is typed by
 * `StorageLocation['kind']`, so a kind added to the contracts fails `tsc` here until it has a
 * descriptor.
 *
 * Every backend module and every connection opener is reached through a dynamic `import()` (the
 * storage design, §02): a local-disk install never loads the AWS, Azure or Google Cloud libraries,
 * and `connection-openers.ts` can stay below `connection-store.ts`, which reads this table, with
 * no import cycle. This is not `backends.ts`: that module is the test-only entry for the emulator
 * stores and loads every cloud library at once.
 */
import type { StorageLocation } from '@indx-workspace/contracts/storage-url';

import type { ConnectionCredential, ConnectionStoreOptions } from './connection-openers.js';
import type { ObjectStore } from './object-store.js';
import type { OpenObjectStoreOptions } from './open.js';

type StorageKind = StorageLocation['kind'];
type LocationOf<K extends StorageKind> = Extract<StorageLocation, { kind: K }>;

interface StorageBackend<K extends StorageKind> {
  /** The platform's own store at `location`, every key under `keyPrefix`. */
  open(
    location: LocationOf<K>,
    keyPrefix: string,
    options: OpenObjectStoreOptions,
  ): Promise<ObjectStore>;
  /** A customer connection, once its credential is known to be for this kind. */
  openConnection(
    location: LocationOf<K>,
    credential: Extract<ConnectionCredential, { provider: K }>,
    options: ConnectionStoreOptions,
  ): Promise<ObjectStore>;
  /**
   * The deployment's credentials and readiness options for the platform's own store; `read`
   * returns a trimmed environment value, or null when it is unset or blank.
   */
  environmentOptions(read: (name: string) => string | null): OpenObjectStoreOptions;
  /** Whether the deployment may provision the bucket on first boot (`AW_STORAGE_CREATE_BUCKET`). */
  readonly createsBucketOnBoot: boolean;
}

/** The total retry deadline of each GCS operation while the platform's own store opens. */
const GCS_READINESS_TIMEOUT_MS = 10_000;

const STORAGE_BACKENDS: { readonly [K in StorageKind]: StorageBackend<K> } = {
  file: {
    async open(location) {
      const { createLocalFilesystemObjectStore } = await import('./local-fs-store.js');
      // A `file` root is the directory itself (callers pass a per-area root for an area store).
      return createLocalFilesystemObjectStore(location.root);
    },
    async openConnection(location, _credential, options) {
      const { openFile } = await import('./connection-openers.js');
      return openFile(location, options);
    },
    environmentOptions: () => ({}),
    createsBucketOnBoot: false,
  },
  s3: {
    async open(location, keyPrefix, options) {
      const { createS3ObjectStoreFromConfig } = await import('./s3-store.js');
      const { accessKeyId, secretAccessKey, sessionToken } = options.credentials ?? {};
      return createS3ObjectStoreFromConfig({
        bucket: location.bucket,
        region: location.region ?? 'us-east-1',
        ...(location.endpoint === undefined ? {} : { endpoint: location.endpoint }),
        ...(location.publicEndpoint === undefined
          ? {}
          : { publicEndpoint: location.publicEndpoint }),
        ...(accessKeyId === undefined ? {} : { accessKeyId }),
        ...(secretAccessKey === undefined ? {} : { secretAccessKey }),
        ...(sessionToken === undefined ? {} : { sessionToken }),
        forcePathStyle: location.forcePathStyle,
        ...(options.createBucketIfMissing === undefined
          ? {}
          : { createBucketIfMissing: options.createBucketIfMissing }),
        keyPrefix,
      });
    },
    async openConnection(location, credential, options) {
      const { openS3 } = await import('./connection-openers.js');
      return openS3(location, credential, options);
    },
    environmentOptions(read) {
      const accessKeyId = read('AWS_ACCESS_KEY_ID');
      const secretAccessKey = read('AWS_SECRET_ACCESS_KEY');
      // Temporary credentials are unusable without their token, which the explicit pair would drop.
      const sessionToken = read('AWS_SESSION_TOKEN');
      return {
        credentials: {
          ...(accessKeyId === null ? {} : { accessKeyId }),
          ...(secretAccessKey === null ? {} : { secretAccessKey }),
          ...(sessionToken === null ? {} : { sessionToken }),
        },
      };
    },
    createsBucketOnBoot: true,
  },
  gcs: {
    async open(location, keyPrefix, options) {
      const { createGcsObjectStoreFromConfig } = await import('./gcs-store.js');
      return createGcsObjectStoreFromConfig({
        bucket: location.bucket,
        keyPrefix,
        ...(location.projectId === undefined ? {} : { projectId: location.projectId }),
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      });
    },
    async openConnection(location, credential, options) {
      const { openGcs } = await import('./connection-openers.js');
      return openGcs(location, credential, options);
    },
    environmentOptions: () => ({ timeoutMs: GCS_READINESS_TIMEOUT_MS }),
    createsBucketOnBoot: false,
  },
  azblob: {
    async open(location, keyPrefix, options) {
      const { createAzureBlobObjectStoreFromConfig } = await import('./azure-blob-store.js');
      return createAzureBlobObjectStoreFromConfig({
        serviceUrl: location.serviceUrl,
        container: location.container,
        keyPrefix,
        ...(options.managedIdentityClientId === undefined
          ? {}
          : { managedIdentityClientId: options.managedIdentityClientId }),
      });
    },
    async openConnection(location, credential, options) {
      const { openAzblob } = await import('./connection-openers.js');
      return openAzblob(location, credential, options);
    },
    environmentOptions(read) {
      const managedIdentityClientId = read('AZURE_CLIENT_ID');
      return managedIdentityClientId === null ? {} : { managedIdentityClientId };
    },
    createsBucketOnBoot: false,
  },
};

/**
 * The descriptor of `location`'s kind. A caller holding any `StorageLocation` infers `K` as the
 * whole union, because TypeScript cannot correlate a union value with its own kind, so the
 * descriptor it gets accepts every kind's location. Pass it only the same `location` (and, for a
 * connection, a credential already checked to be for `location.kind`).
 */
export function storageBackend<K extends StorageKind>(location: {
  readonly kind: K;
}): StorageBackend<K> {
  return STORAGE_BACKENDS[location.kind];
}
