import crypto from 'node:crypto';
import { rm } from 'node:fs/promises';

import { RUN_STATUSES, type RunStatus } from '@indx-workspace/contracts/runs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { resolveMigrationsDir, runMigrations } from '../migrate.js';
import { runs } from '../schema/runs.js';
import {
  CALL,
  createRunsApprovalFixture,
  type RunsApprovalFixture,
} from './runs-approval.fixture.test-support.js';
import { copyMigrationsBefore } from './testing-migrations.js';

const hasDatabase = Boolean(process.env['TEST_DATABASE_URL']?.trim());
if (!hasDatabase) {
  console.warn(
    '[repositories/runs-lease-live-only.postgres.test.ts] SKIPPED — TEST_DATABASE_URL is not set.',
  );
}

const TTL_MS = 10_000;
// By suffix: `pnpm migrations:renumber` may change the number.
const LIVE_ONLY_MIGRATION = '_add_run_lease_live_only_checks';

const lease = () => ({ token: crypto.randomUUID(), ttlMs: TTL_MS });

/** A run at `status` in a fresh session, moved there through the repository as production does. */
async function seedAt(fixture: RunsApprovalFixture, status: RunStatus): Promise<string> {
  const { repository } = fixture;
  const runId = crypto.randomUUID();
  const created = await repository.create({
    id: runId,
    sessionId: await fixture.seedSession(),
    engine: 'claude-agent-sdk',
  });
  expect(created.kind).toBe('created');
  if (status === 'queued') return runId;
  if (status === 'running') {
    expect((await repository.markRunning(runId)).kind).toBe('moved');
  } else if (status === 'awaiting_approval') {
    await repository.markRunning(runId);
    expect((await repository.awaitApproval(runId, CALL)).kind).toBe('moved');
  } else {
    expect((await repository.finish(runId, status, null)).kind).toBe('moved');
  }
  return runId;
}

/** The lease columns of a run. */
async function leaseOf(fixture: RunsApprovalFixture, runId: string) {
  const [row] = await fixture.isolated.db
    .select({ token: runs.leaseToken, expiresAt: runs.leaseExpiresAt })
    .from(runs)
    .where(eq(runs.id, runId));
  if (row === undefined) throw new Error(`run ${runId} is gone`);
  return row;
}

/** Write lease columns past the repository, as a revision before 0.6.14 or a bug would. */
function writeLease(
  fixture: RunsApprovalFixture,
  runId: string,
  columns: { readonly token: string | null; readonly expires: boolean },
) {
  return fixture.isolated.db
    .update(runs)
    .set({
      leaseToken: columns.token,
      leaseExpiresAt: columns.expires ? sql`now() + interval '10 seconds'` : null,
    })
    .where(eq(runs.id, runId));
}

/** The constraint a failed statement names, or `null` when it committed. */
async function violated(statement: PromiseLike<unknown>): Promise<string | null> {
  try {
    await statement;
    return null;
  } catch (error) {
    for (let at: unknown = error; at instanceof Error; at = at.cause) {
      const constraint = (at as { constraint?: unknown }).constraint;
      if (typeof constraint === 'string') return constraint;
    }
    throw error;
  }
}

/**
 * Migration 0112: "a lease exists only while live" (ADR-0151-FU-1440 D2 Q5, declared gap 3), the
 * check release R+1 adds over 0111's lease columns.
 */
describe.skipIf(!hasDatabase)('migration 0112: a run holds a lease only while running', () => {
  describe('the checks', () => {
    const fixture = createRunsApprovalFixture();

    it.each(RUN_STATUSES)(
      'admits a full lease on a `%s` run only if it is running',
      async (status) => {
        const runId = await seedAt(fixture, status);
        const constraint = await violated(
          writeLease(fixture, runId, { token: crypto.randomUUID(), expires: true }),
        );
        expect(constraint).toBe(status === 'running' ? null : 'runs_lease_only_while_running');
      },
    );

    it('refuses a token without an expiry, and an expiry without a token', async () => {
      const runId = await seedAt(fixture, 'running');
      expect(
        await violated(writeLease(fixture, runId, { token: crypto.randomUUID(), expires: false })),
      ).toBe('runs_lease_token_has_expiry');
      expect(await violated(writeLease(fixture, runId, { token: null, expires: true }))).toBe(
        'runs_lease_token_has_expiry',
      );
      expect(await leaseOf(fixture, runId)).toEqual({ token: null, expiresAt: null });
    });

    it('refuses a stop that keeps the lease, so the row stays running with it', async () => {
      const runId = crypto.randomUUID();
      await fixture.repository.create({
        id: runId,
        sessionId: await fixture.seedSession(),
        engine: 'claude-agent-sdk',
      });
      const claim = lease();
      await fixture.repository.markRunning(runId, claim);
      // A revision before 0.6.14 stops a run without touching the lease columns.
      const constraint = await violated(
        fixture.isolated.db
          .update(runs)
          .set({ status: 'cancelled', endedAt: sql`now()` })
          .where(eq(runs.id, runId)),
      );
      expect(constraint).toBe('runs_lease_only_while_running');
      expect((await fixture.repository.get(runId))?.status).toBe('running');
      expect((await leaseOf(fixture, runId)).token).toBe(claim.token);
    });

    it.each(['completed', 'awaiting_approval', 'cancelled', 'failed'] as const)(
      'commits the repository’s stop of a leased run to `%s`, which clears the lease',
      async (status) => {
        const runId = await seedAt(fixture, 'queued');
        const claim = lease();
        await fixture.repository.markRunning(runId, claim);
        const stopped =
          status === 'awaiting_approval'
            ? await fixture.repository.awaitApproval(runId, CALL, 10, claim.token)
            : await fixture.repository.finish(runId, status, null, 10, null, claim.token);
        expect(stopped.kind === 'moved' && stopped.run.status).toBe(status);
        expect(await leaseOf(fixture, runId)).toEqual({ token: null, expiresAt: null });
      },
    );
  });

  describe('the upgrade from 0.6.14: the backfill, then the checks validated', () => {
    let priorMigrationsDir = '';
    beforeAll(async () => {
      priorMigrationsDir = await copyMigrationsBefore(
        resolveMigrationsDir(process.env),
        LIVE_ONLY_MIGRATION,
      );
    });
    afterAll(async () => {
      if (priorMigrationsDir !== '') await rm(priorMigrationsDir, { recursive: true });
    });
    const fixture = createRunsApprovalFixture({ migrationsDir: () => priorMigrationsDir });

    it('clears every lease a stopped or half-set row holds, keeps a live holder’s, and validates', async () => {
      // The rows a database holds after 0.6.14 served beside 0.6.13: a stop by 0.6.13 leaves the
      // lease that 0.6.14's claim set.
      const live = await seedAt(fixture, 'queued');
      const claim = lease();
      await fixture.repository.markRunning(live, claim);
      const unleased = await seedAt(fixture, 'running');
      const stopped: string[] = [];
      for (const status of ['completed', 'failed', 'cancelled', 'awaiting_approval'] as const) {
        const runId = await seedAt(fixture, status);
        await writeLease(fixture, runId, { token: crypto.randomUUID(), expires: true });
        stopped.push(runId);
      }
      const tokenOnly = await seedAt(fixture, 'running');
      await writeLease(fixture, tokenOnly, { token: crypto.randomUUID(), expires: false });
      const expiryOnly = await seedAt(fixture, 'running');
      await writeLease(fixture, expiryOnly, { token: null, expires: true });
      const before = await leaseOf(fixture, live);

      await runMigrations(
        { url: fixture.isolated.url, maxConnections: 2 },
        resolveMigrationsDir(process.env),
      );

      expect(await leaseOf(fixture, live)).toEqual(before);
      expect(before.token).toBe(claim.token);
      for (const runId of [unleased, ...stopped, tokenOnly, expiryOnly]) {
        expect(await leaseOf(fixture, runId)).toEqual({ token: null, expiresAt: null });
      }
      // The holder still renews: the backfill took nothing from a live lease.
      expect(await fixture.repository.renewLease(live, claim)).toBe(true);

      const checks = await fixture.isolated.db.execute<{ name: string; validated: boolean }>(sql`
        select conname as name, convalidated as validated
        from pg_constraint
        where conrelid = 'runs'::regclass
          and conname in ('runs_lease_only_while_running', 'runs_lease_token_has_expiry')
        order by conname`);
      expect(checks.rows).toEqual([
        { name: 'runs_lease_only_while_running', validated: true },
        { name: 'runs_lease_token_has_expiry', validated: true },
      ]);
    });
  });
});
