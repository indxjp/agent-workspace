/**
 * The `lease` topic of the run store conformance suite (see `store.conformance.test-support.ts`):
 * the run lease of ADR-0151-FU-1440 D2 (Q1, Q2, Q4, Q5), on both stores.
 *
 * The claim is `markRunning` with a lease; the renewal is `renewLease`, which is also how the
 * holder learns its run stopped; only the holder succeeds a `running` run, and a caller with no
 * token succeeds only a run with no lease (one a previous revision claimed); a stop in the safe
 * direction is open to anyone. The lease's expiry and its clearing on a stop are columns only the
 * PostgreSQL sweep reads, so they are pinned against the database in
 * `packages/core/src/db/repositories/runs-lease.postgres.test.ts`.
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { renderRun } from './run-resource';
import type { ApprovalCall, RunLease, RunStatus, RunStore } from './store';
import type { ConformanceHarness } from './store.test-support';

const TTL_MS = 10_000;
// Fresh tokens per run, as the launcher mints them: the values never matter, only that they differ.
const HOLDER: RunLease = { token: randomUUID(), ttlMs: TTL_MS };
const OTHER: RunLease = { token: randomUUID(), ttlMs: TTL_MS };
const CALL: ApprovalCall = { toolName: 'send_email', canonicalCall: '{"to":"a@b.c"}' };

async function statusOf(store: RunStore, runId: string): Promise<RunStatus | undefined> {
  return (await store.get(runId))?.status;
}

/** Every way a run stops, each as the caller that makes it would. */
const STOPS: readonly {
  readonly label: string;
  readonly status: RunStatus;
  readonly stop: (store: RunStore, runId: string) => Promise<void>;
}[] = [
  {
    label: 'the holder completing it',
    status: 'completed',
    stop: (store, runId) => store.finish(runId, 'completed', null, true, null, HOLDER.token),
  },
  {
    label: 'the holder pausing it for approval',
    status: 'awaiting_approval',
    stop: (store, runId) => store.awaitApproval(runId, CALL, HOLDER.token),
  },
  {
    label: 'an interrupt on any replica',
    status: 'cancelled',
    stop: (store, runId) => store.finish(runId, 'cancelled', 'interrupted', true),
  },
  {
    label: 'the stale sweep',
    status: 'failed',
    stop: (store, runId) => store.finish(runId, 'failed', 'stale', true),
  },
];

export function describeLease({ started }: ConformanceHarness): void {
  describe('the run lease (ADR-0151-FU-1440 D2)', () => {
    it('is claimed by markRunning and renewed by its holder while the run is running', async () => {
      const { store, run } = await started();
      expect(await store.markRunning(run.id, HOLDER)).toBe(true);
      expect(await store.renewLease(run.id, HOLDER)).toBe(true);
      expect(await store.renewLease(run.id, HOLDER)).toBe(true);
      expect(await statusOf(store, run.id)).toBe('running');
    });

    it('is not renewed for another token, nor on a run claimed without a lease', async () => {
      const leased = await started();
      await leased.store.markRunning(leased.run.id, HOLDER);
      expect(await leased.store.renewLease(leased.run.id, OTHER)).toBe(false);
      // The holder's lease is untouched by the refused renewal.
      expect(await leased.store.renewLease(leased.run.id, HOLDER)).toBe(true);

      const unleased = await started();
      await unleased.store.markRunning(unleased.run.id);
      expect(await unleased.store.renewLease(unleased.run.id, HOLDER)).toBe(false);
    });

    it('is not renewed on a queued run or a run that does not exist', async () => {
      const { store, run, fixture } = await started();
      expect(await store.renewLease(run.id, HOLDER)).toBe(false);
      expect(await store.renewLease(fixture.nextRun().id, HOLDER)).toBe(false);
    });

    for (const { label, status, stop } of STOPS) {
      it(`is no longer renewed once ${label} stops the run (${status})`, async () => {
        const { store, run } = await started();
        await store.markRunning(run.id, HOLDER);
        await stop(store, run.id);
        expect(await statusOf(store, run.id)).toBe(status);
        expect(await store.renewLease(run.id, HOLDER)).toBe(false);
      });
    }

    it('refuses a completion from a token that is not the holder’s, or from no token', async () => {
      const { store, run } = await started();
      await store.markRunning(run.id, HOLDER);
      await store.finish(run.id, 'completed', null, true, null, OTHER.token);
      expect(await statusOf(store, run.id)).toBe('running');
      // No token is the previous revision's call, which matches only a run with no lease.
      await store.finish(run.id, 'completed', null, true);
      expect(await statusOf(store, run.id)).toBe('running');
      expect(await store.renewLease(run.id, HOLDER)).toBe(true);

      await store.finish(
        run.id,
        'completed',
        null,
        true,
        { text: 'done', structured: null },
        HOLDER.token,
      );
      const completed = await store.get(run.id);
      expect(completed?.status).toBe('completed');
      expect(completed?.output?.text).toBe('done');
    });

    it('refuses a pause for approval from a token that is not the holder’s', async () => {
      const { store, run } = await started();
      await store.markRunning(run.id, HOLDER);
      await store.awaitApproval(run.id, CALL, OTHER.token);
      expect(await statusOf(store, run.id)).toBe('running');
      await store.awaitApproval(run.id, CALL);
      expect(await statusOf(store, run.id)).toBe('running');

      await store.awaitApproval(run.id, CALL, HOLDER.token);
      expect(await statusOf(store, run.id)).toBe('awaiting_approval');
    });

    it('admits a no-token success on a run claimed with no lease, as a previous revision does (Q5)', async () => {
      const completing = await started();
      await completing.store.markRunning(completing.run.id);
      await completing.store.finish(completing.run.id, 'completed', null, true);
      expect(await statusOf(completing.store, completing.run.id)).toBe('completed');

      const pausing = await started();
      await pausing.store.markRunning(pausing.run.id);
      await pausing.store.awaitApproval(pausing.run.id, CALL);
      expect(await statusOf(pausing.store, pausing.run.id)).toBe('awaiting_approval');
    });

    it('refuses a success with a token on a run claimed with no lease', async () => {
      const { store, run } = await started();
      await store.markRunning(run.id);
      await store.finish(run.id, 'completed', null, true, null, HOLDER.token);
      expect(await statusOf(store, run.id)).toBe('running');
    });

    it.each<RunStatus>(['cancelled', 'failed'])(
      'lets anyone stop a leased run as `%s`: no token, or another token (Q4)',
      async (status) => {
        const withoutToken = await started();
        await withoutToken.store.markRunning(withoutToken.run.id, HOLDER);
        await withoutToken.store.finish(withoutToken.run.id, status, `ended ${status}`, true);
        expect(await statusOf(withoutToken.store, withoutToken.run.id)).toBe(status);

        const otherToken = await started();
        await otherToken.store.markRunning(otherToken.run.id, HOLDER);
        await otherToken.store.finish(
          otherToken.run.id,
          status,
          `ended ${status}`,
          true,
          null,
          OTHER.token,
        );
        expect(await statusOf(otherToken.store, otherToken.run.id)).toBe(status);
      },
    );

    it('lets a decision complete a paused run, which holds no lease', async () => {
      const { store, run } = await started();
      await store.markRunning(run.id, HOLDER);
      await store.awaitApproval(run.id, CALL, HOLDER.token);
      await store.finish(run.id, 'completed', null, true);
      expect(await statusOf(store, run.id)).toBe('completed');
    });

    // Gap 3: a run holds a lease only while it runs. PostgreSQL refuses any other row
    // (`runs_lease_only_while_running`) and the memory store refuses the same write, so every way
    // out of `running` must clear the lease for the stop to commit at all.
    for (const { label, status, stop } of STOPS) {
      it(`commits ${label} (${status}) only because the stop clears the lease`, async () => {
        const { store, run } = await started();
        await store.markRunning(run.id, HOLDER);
        await expect(stop(store, run.id)).resolves.toBeUndefined();
        expect(await statusOf(store, run.id)).toBe(status);
        // Nothing can claim the run again, so no lease can come back to it.
        expect(await store.markRunning(run.id, OTHER)).toBe(false);
        expect(await store.renewLease(run.id, OTHER)).toBe(false);
      });
    }

    it('lets a decision on a paused, once-leased run create a continuation with its own lease', async () => {
      const { store, run, fixture } = await started();
      await store.markRunning(run.id, HOLDER);
      await store.awaitApproval(run.id, CALL, HOLDER.token);
      const continuation = { ...fixture.nextRun(), decides: run.id };
      await store.create(continuation);
      expect(await statusOf(store, run.id)).toBe('completed');
      expect(await store.markRunning(continuation.id, OTHER)).toBe(true);
      expect(await store.renewLease(continuation.id, OTHER)).toBe(true);
      expect(await store.renewLease(run.id, HOLDER)).toBe(false);
    });

    it('never carries the token in a run record or the rendered run resource', async () => {
      const { store, run } = await started();
      await store.markRunning(run.id, HOLDER);
      await store.renewLease(run.id, HOLDER);
      const live = await store.get(run.id);
      if (live === null) throw new Error('the run disappeared');
      expect(JSON.stringify(live)).not.toContain(HOLDER.token);
      expect(JSON.stringify(renderRun(live))).not.toContain(HOLDER.token);
      expect(Object.keys(live).filter((key) => /lease/iu.test(key))).toEqual([]);
    });
  });
}
