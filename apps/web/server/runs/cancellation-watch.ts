/**
 * The holder's cancellation watch, which is also its lease renewal (ADR-0151-FU-1440 D1 and D2 Q1,
 * issue #261).
 *
 * An interrupt can be served by any replica. It commits the run's stopped status and revokes the
 * run's tokens in one transaction (`stopIn`), so the committed status is the durable cancellation
 * request: no column says more. The replica holding the run's launch learns of it here. Each tick
 * is one guarded update that renews the holder's lease only while the run is still `running` under
 * that lease; renewing nothing means the run stopped underneath the holder, and it stops what it
 * still drives for the run.
 *
 * The watch writes only the lease's expiry. It never writes a status and never revokes a token;
 * the interrupt did both before it answered, which is what keeps "a caller never sees success for
 * a run whose credential is still live" (SDK-03-RUN-235).
 *
 * shortcut: poll, not LISTEN/NOTIFY; one renewal update per live run per interval on the replica
 * that holds it; batch the updates per process when they show up in database load (the ADR's
 * gap 5).
 */
import { publicRunFailure } from './failures';

/** How often the holder renews its run's lease. Fixed by ADR-0151-FU-1440 D1. */
export const CANCELLATION_WATCH_INTERVAL_MS = 2_000;

/**
 * How long a lease lasts unless renewed: five watch intervals, so one slow tick or a short
 * database stall does not expire a healthy lease (ADR-0151-FU-1440 D2 Q3).
 */
export const RUN_LEASE_TTL_MS = 5 * CANCELLATION_WATCH_INTERVAL_MS;

export interface CancellationWatch {
  readonly runId: string;
  /**
   * Renew the holder's lease on the run. `false` when the holder no longer drives it: the run
   * stopped (terminal or `awaiting_approval`), its lease is not the holder's, or it is gone.
   */
  readonly renew: (runId: string) => Promise<boolean>;
  /** Defaults to {@link CANCELLATION_WATCH_INTERVAL_MS}; a test passes a shorter one. */
  readonly intervalMs?: number;
  /** Called at most once, the first time a renewal finds the run no longer the holder's. */
  readonly onStopped: () => void;
}

/**
 * Renew `runId`'s lease every interval until a renewal finds it no longer the holder's, then call
 * `onStopped` once and stop. A renewal that throws is reported and the watch keeps going. A tick
 * still waiting on the store skips the next one, so renewals never overlap. The returned `stop()`
 * is idempotent and also drops a renewal already in flight: the launch calls it before it writes
 * its own stop, which must not be taken for someone else's.
 */
export function watchRunForCancellation(watch: CancellationWatch): () => void {
  let stopped = false;
  let renewing = false;
  const stop = (): void => {
    stopped = true;
    clearInterval(timer);
  };
  const tick = async (): Promise<void> => {
    if (renewing || stopped) return;
    renewing = true;
    try {
      const held = await watch.renew(watch.runId);
      if (stopped || held) return;
      stop();
      watch.onStopped();
    } catch (cause) {
      publicRunFailure(cause, {
        operation: 'watch-run-cancellation',
        publicMessage: 'The run lease could not be renewed while the run was live.',
      });
    } finally {
      renewing = false;
    }
  };
  const timer = setInterval(() => void tick(), watch.intervalMs ?? CANCELLATION_WATCH_INTERVAL_MS);
  timer.unref();
  return stop;
}
