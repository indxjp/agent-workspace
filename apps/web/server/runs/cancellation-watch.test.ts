import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { log as webLogger } from '../telemetry/logger';
import {
  CANCELLATION_WATCH_INTERVAL_MS,
  RUN_LEASE_TTL_MS,
  watchRunForCancellation,
} from './cancellation-watch';

const RUN = '11111111-1111-4111-8111-111111111111';
const INTERVAL = 100;

describe('watchRunForCancellation (ADR-0151-FU-1440 D1 and D2 Q1, issue #261)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renews every 2 s unless a test overrides it, as the ADR fixes', () => {
    expect(CANCELLATION_WATCH_INTERVAL_MS).toBe(2_000);
  });

  it('gives the lease five intervals, 10 s, so one slow tick does not expire it (Q3)', () => {
    expect(RUN_LEASE_TTL_MS).toBe(10_000);
    expect(RUN_LEASE_TTL_MS).toBe(5 * CANCELLATION_WATCH_INTERVAL_MS);
  });

  it('renews the lease on every tick and never calls back while the renewal holds', async () => {
    const renew = vi.fn((): Promise<boolean> => Promise.resolve(true));
    const onStopped = vi.fn();
    const stop = watchRunForCancellation({ runId: RUN, renew, intervalMs: INTERVAL, onStopped });
    await vi.advanceTimersByTimeAsync(INTERVAL * 5);
    expect(renew).toHaveBeenCalledTimes(5);
    expect(renew).toHaveBeenCalledWith(RUN);
    expect(onStopped).not.toHaveBeenCalled();
    stop();
  });

  it('calls onStopped exactly once, within one interval of a renewal finding nothing to renew', async () => {
    let held = true;
    const renew = vi.fn(() => Promise.resolve(held));
    const onStopped = vi.fn();
    watchRunForCancellation({ runId: RUN, renew, intervalMs: INTERVAL, onStopped });
    await vi.advanceTimersByTimeAsync(INTERVAL * 2);
    held = false;
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(onStopped).toHaveBeenCalledTimes(1);
    // It stopped itself: no further renewal and no second callback.
    const renewals = renew.mock.calls.length;
    await vi.advanceTimersByTimeAsync(INTERVAL * 5);
    expect(renew).toHaveBeenCalledTimes(renewals);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('reports a renewal that throws and keeps renewing', async () => {
    const log = vi.spyOn(webLogger, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const renew = vi.fn((): Promise<boolean> => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('the database is unavailable'))
        : Promise.resolve(false);
    });
    const onStopped = vi.fn();
    watchRunForCancellation({ runId: RUN, renew, intervalMs: INTERVAL, onStopped });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(onStopped).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('never overlaps itself: a tick still waiting on the store skips the next one', async () => {
    let release: (held: boolean) => void = () => undefined;
    const renew = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );
    const onStopped = vi.fn();
    watchRunForCancellation({ runId: RUN, renew, intervalMs: INTERVAL, onStopped });
    await vi.advanceTimersByTimeAsync(INTERVAL * 4);
    expect(renew).toHaveBeenCalledTimes(1);
    release(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(onStopped).toHaveBeenCalledTimes(1);
  });

  it('stop() prevents any further renewal, is idempotent, and drops a renewal already in flight', async () => {
    let release: (held: boolean) => void = () => undefined;
    const renew = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );
    const onStopped = vi.fn();
    const stop = watchRunForCancellation({ runId: RUN, renew, intervalMs: INTERVAL, onStopped });
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(renew).toHaveBeenCalledTimes(1);
    // The launch is about to write its own stop: a renewal that lands after it must not be taken
    // for someone else's stop.
    stop();
    stop();
    release(false);
    await vi.advanceTimersByTimeAsync(INTERVAL * 5);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(onStopped).not.toHaveBeenCalled();
  });

  it("runs on an unref'd timer, so a live watch never holds the process open", () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const stop = watchRunForCancellation({
      runId: RUN,
      renew: () => Promise.resolve(true),
      intervalMs: INTERVAL,
      onStopped: () => undefined,
    });
    const timer = setIntervalSpy.mock.results[0]?.value as { hasRef(): boolean };
    expect(timer.hasRef()).toBe(false);
    stop();
  });
});
