import crypto from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { runs } from '../schema/runs.js';
import { CALL, createRunsApprovalFixture } from './runs-approval.fixture.test-support.js';
import { listStaleRunIds } from './runs.js';

const hasDatabase = Boolean(process.env['TEST_DATABASE_URL']?.trim());
if (!hasDatabase) {
  console.warn(
    '[repositories/runs-lease.postgres.test.ts] SKIPPED — TEST_DATABASE_URL is not set.',
  );
}

const TTL_MS = 10_000;
const SWEEP_LIMIT = 1_000;
/** A `before` far enough in the past that the sweep's age rule picks no run made by this suite. */
const LONG_AGO = new Date('2000-01-01T00:00:00.000Z');

const lease = () => ({ token: crypto.randomUUID(), ttlMs: TTL_MS });

/**
 * Migration 0111: the run lease of ADR-0151-FU-1440 D2 (gaps 2 and 4) against PostgreSQL. The
 * port-level behaviour both stores share is the `lease` topic of the web run store's conformance
 * suite; this file pins what only the database holds: the columns, the database clock and the sweep.
 */
describe.skipIf(!hasDatabase)('migration 0111: the run lease against PostgreSQL', () => {
  const fixture = createRunsApprovalFixture();

  /** A queued run in a fresh session. */
  async function seedQueued(): Promise<string> {
    const sessionId = await fixture.seedSession();
    const runId = crypto.randomUUID();
    const created = await fixture.repository.create({
      id: runId,
      sessionId,
      engine: 'claude-agent-sdk',
    });
    expect(created.kind).toBe('created');
    return runId;
  }

  /** The lease columns, and how far `lease_expires_at` is from the database's `now()`. */
  async function leaseOf(runId: string) {
    const rows = await fixture.isolated.db
      .select({
        token: runs.leaseToken,
        expiresAt: runs.leaseExpiresAt,
        remainingMs: sql<
          number | null
        >`(extract(epoch from (${runs.leaseExpiresAt} - now())) * 1000)::float8`,
      })
      .from(runs)
      .where(eq(runs.id, runId));
    const row = rows[0];
    if (row === undefined) throw new Error(`run ${runId} is gone`);
    return row;
  }

  /** Move a leased run's expiry into the past, as a holder that stopped renewing leaves it. */
  async function lapse(runId: string): Promise<void> {
    await fixture.isolated.db
      .update(runs)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(runs.id, runId));
  }

  it('claims the lease in the update that leaves `queued`: the token, and now() + ttl', async () => {
    const runId = await seedQueued();
    const claim = lease();
    expect((await fixture.repository.markRunning(runId, claim)).kind).toBe('moved');
    const held = await leaseOf(runId);
    expect(held.token).toBe(claim.token);
    expect(held.remainingMs).toBeGreaterThan(TTL_MS - 5_000);
    expect(held.remainingMs).toBeLessThanOrEqual(TTL_MS);
  });

  it('leaves no lease on a run claimed without one (a previous revision)', async () => {
    const runId = await seedQueued();
    expect((await fixture.repository.markRunning(runId)).kind).toBe('moved');
    expect(await leaseOf(runId)).toMatchObject({ token: null, expiresAt: null });
  });

  it('a second claim moves nothing and keeps the first lease', async () => {
    const runId = await seedQueued();
    const first = lease();
    await fixture.repository.markRunning(runId, first);
    expect((await fixture.repository.markRunning(runId, lease())).kind).toBe('no-op');
    expect((await leaseOf(runId)).token).toBe(first.token);
  });

  it('renews: the holder’s guarded update sets now() + ttl again', async () => {
    const runId = await seedQueued();
    const claim = lease();
    await fixture.repository.markRunning(runId, claim);
    await lapse(runId);
    expect((await leaseOf(runId)).remainingMs).toBeLessThan(0);

    expect(await fixture.repository.renewLease(runId, claim)).toBe(true);
    const renewed = await leaseOf(runId);
    expect(renewed.token).toBe(claim.token);
    expect(renewed.remainingMs).toBeGreaterThan(TTL_MS - 5_000);
  });

  it('does not renew for another token, and leaves the lease as it was', async () => {
    const runId = await seedQueued();
    const claim = lease();
    await fixture.repository.markRunning(runId, claim);
    await lapse(runId);
    expect(await fixture.repository.renewLease(runId, lease())).toBe(false);
    const after = await leaseOf(runId);
    expect(after.token).toBe(claim.token);
    expect(after.remainingMs).toBeLessThan(0);
  });

  it('does not renew another workspace’s run, even with its token', async () => {
    const runId = await seedQueued();
    const claim = lease();
    await fixture.repository.markRunning(runId, claim);
    const other = await fixture.otherWorkspaceRepository();
    expect(await other.repository.renewLease(runId, claim)).toBe(false);
  });

  it('refuses a non-holder success, admits the holder’s, and clears the lease with it', async () => {
    const runId = await seedQueued();
    const claim = lease();
    await fixture.repository.markRunning(runId, claim);
    const refused = await fixture.repository.finish(
      runId,
      'completed',
      null,
      10,
      null,
      crypto.randomUUID(),
    );
    expect(refused.kind).toBe('no-op');
    expect((await fixture.repository.finish(runId, 'completed', null)).kind).toBe('no-op');
    expect((await fixture.repository.get(runId))?.status).toBe('running');

    const done = await fixture.repository.finish(runId, 'completed', null, 10, null, claim.token);
    expect(done.kind === 'moved' && done.run.status).toBe('completed');
    expect(await leaseOf(runId)).toMatchObject({ token: null, expiresAt: null });
  });

  it('refuses a non-holder pause, admits the holder’s, and clears the lease with it', async () => {
    const runId = await seedQueued();
    const claim = lease();
    await fixture.repository.markRunning(runId, claim);
    expect(
      (await fixture.repository.awaitApproval(runId, CALL, 10, crypto.randomUUID())).kind,
    ).toBe('no-op');
    const paused = await fixture.repository.awaitApproval(runId, CALL, 10, claim.token);
    expect(paused.kind === 'moved' && paused.run.status).toBe('awaiting_approval');
    expect(await leaseOf(runId)).toMatchObject({ token: null, expiresAt: null });
  });

  it('admits a no-token success on a run with no lease (Q5)', async () => {
    const runId = await seedQueued();
    await fixture.repository.markRunning(runId);
    const done = await fixture.repository.finish(runId, 'completed', null);
    expect(done.kind === 'moved' && done.run.status).toBe('completed');
  });

  it.each(['cancelled', 'failed'] as const)(
    'lets any caller stop a leased run as `%s`, and clears the lease',
    async (status) => {
      const runId = await seedQueued();
      await fixture.repository.markRunning(runId, lease());
      const stopped = await fixture.repository.finish(runId, status, `ended ${status}`);
      expect(stopped.kind === 'moved' && stopped.run.status).toBe(status);
      expect(await leaseOf(runId)).toMatchObject({ token: null, expiresAt: null });
    },
  );

  describe('the stale sweep (gap 4)', () => {
    it('lists a running run whose lease lapsed, though it is younger than the age bound', async () => {
      const runId = await seedQueued();
      await fixture.repository.markRunning(runId, lease());
      expect(await listStaleRunIds(fixture.isolated.db, LONG_AGO, SWEEP_LIMIT)).not.toContain(
        runId,
      );
      await lapse(runId);
      expect(await listStaleRunIds(fixture.isolated.db, LONG_AGO, SWEEP_LIMIT)).toContain(runId);
    });

    it('does not list a running run whose lease is live, nor a stopped run with a lapsed expiry', async () => {
      const live = await seedQueued();
      await fixture.repository.markRunning(live, lease());
      const paused = await seedQueued();
      const claim = lease();
      await fixture.repository.markRunning(paused, claim);
      await fixture.repository.awaitApproval(paused, CALL, 10, claim.token);
      // A previous-revision stop leaves the lease set (Q5); the sweep must still skip the row.
      await fixture.isolated.db
        .update(runs)
        .set({ leaseToken: claim.token, leaseExpiresAt: sql`now() - interval '1 second'` })
        .where(eq(runs.id, paused));
      const stale = await listStaleRunIds(fixture.isolated.db, LONG_AGO, SWEEP_LIMIT);
      expect(stale).not.toContain(live);
      expect(stale).not.toContain(paused);
    });

    it('keeps the age rule: runs with no lease and leased runs are listed by age', async () => {
      const unleased = await seedQueued();
      await fixture.repository.markRunning(unleased);
      const leased = await seedQueued();
      await fixture.repository.markRunning(leased, lease());
      const future = new Date(Date.now() + 60 * 60 * 1_000);
      const stale = await listStaleRunIds(fixture.isolated.db, future, SWEEP_LIMIT);
      expect(stale).toContain(unleased);
      expect(stale).toContain(leased);
    });
  });

  it('keeps the token out of a failed statement’s error, at every depth', async () => {
    const runId = await seedQueued();
    // Not a UUID, so PostgreSQL refuses the statement, and both drizzle's message and the
    // driver's would otherwise spell the value out.
    const secret = `lease-${crypto.randomUUID()}`;
    const failure: unknown = await fixture.repository
      .renewLease(runId, { token: secret, ttlMs: TTL_MS })
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(Error);
    const chain: string[] = [];
    for (let at: unknown = failure; at instanceof Error; at = at.cause) {
      chain.push(at.name, at.message, JSON.stringify(at));
    }
    expect(chain.join('\n')).not.toContain(secret);
    expect(chain.join('\n')).toContain('[lease token]');
  });
});
