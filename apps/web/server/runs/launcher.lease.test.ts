import { afterEach, describe, expect, it, vi } from 'vitest';

import { counterIds } from '../ids';
import { RUN_LEASE_TTL_MS } from './cancellation-watch';
import { resetLiveRuns } from './interrupt';
import { createRunnerLauncher } from './launcher';
import { STOPPED_WHILE_LIVE } from './launcher-cancellation';
import { InMemoryRunStore } from './memory-store';
import { renderRun } from './run-resource';
import {
  buildRunRequest,
  context,
  latch,
  newRun,
  RUN,
  RUN_DONE,
  settle,
  silenceErrorLog,
  sse,
  sseStream,
  urlOf,
} from './launcher.test-support';

const WATCH_MS = 10;
/** The first token `counterIds()` mints: the lease the launch claims. */
const TOKEN = '00000000-0000-4000-8000-000000000001';
/** Long enough that the watch never ticks during the test. */
const NO_WATCH_MS = 60_000;

/** A runtime that holds the run's stream open until the test ends it with `run-done`. */
function heldRuntime() {
  const opened = latch();
  let finish: () => void = () => undefined;
  const interrupts: string[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = urlOf(input);
    if (url.endsWith('/interrupt')) {
      interrupts.push(url);
      return Promise.resolve(Response.json({ interrupted: true }, { status: 202 }));
    }
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        finish = () => {
          controller.enqueue(new TextEncoder().encode(RUN_DONE));
          controller.close();
        };
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), {
          once: true,
        });
      },
    });
    opened.notify();
    return Promise.resolve(sseStream(body));
  };
  return { fetch, opened, interrupts, end: () => finish() };
}

describe('createRunnerLauncher holds its run under a lease (ADR-0151-FU-1440 D2)', () => {
  afterEach(() => {
    resetLiveRuns();
    vi.restoreAllMocks();
  });

  it('claims with a fresh token and the 10 s TTL, renews with it, and completes as its holder', async () => {
    const store = new InMemoryRunStore();
    const run = await newRun(store);
    const markRunning = vi.spyOn(store, 'markRunning');
    const renewLease = vi.spyOn(store, 'renewLease');
    const finish = vi.spyOn(store, 'finish');
    const runtime = heldRuntime();
    const launch = createRunnerLauncher({
      baseUrl: 'http://runner:8080',
      store,
      buildRunRequest,
      ids: counterIds(),
      cancellationWatchIntervalMs: WATCH_MS,
      fetch: runtime.fetch,
    });
    launch(context(run));
    await runtime.opened.reached;
    await vi.waitFor(() => expect(renewLease.mock.calls.length).toBeGreaterThanOrEqual(2));

    // Live: the run record and its rendered resource carry no lease token.
    const live = await store.get(RUN);
    if (live === null) throw new Error('the run disappeared');
    expect(live.status).toBe('running');
    expect(JSON.stringify(renderRun(live))).not.toContain(TOKEN);

    runtime.end();
    const settled = await settle(store);
    expect(settled.status).toBe('completed');
    const lease = { token: TOKEN, ttlMs: RUN_LEASE_TTL_MS };
    expect(markRunning).toHaveBeenCalledWith(RUN, lease);
    for (const call of renewLease.mock.calls) expect(call).toEqual([RUN, lease]);
    expect(finish.mock.calls.at(-1)?.[5]).toBe(TOKEN);
    expect(runtime.interrupts).toEqual([]);
    expect(JSON.stringify(renderRun(settled))).not.toContain(TOKEN);
  });

  it('stops the runtime once when a renewal finds the run no longer under its lease', async () => {
    const store = new InMemoryRunStore();
    const run = await newRun(store);
    // The renewal's answer when the lease is another claim's or was cleared, with the run still
    // `running` as far as this replica's last read went.
    const renewLease = vi.spyOn(store, 'renewLease').mockResolvedValue(false);
    const runtime = heldRuntime();
    const finished: string[] = [];
    const settledLaunch = latch();
    const log = silenceErrorLog();
    const launch = createRunnerLauncher({
      baseUrl: 'http://runner:8080',
      store,
      buildRunRequest,
      ids: counterIds(),
      cancellationWatchIntervalMs: WATCH_MS,
      fetch: runtime.fetch,
      onRunFinished: (measurement) => finished.push(measurement.status),
      onLaunchSettled: () => settledLaunch.notify(),
    });
    launch(context(run));
    await settledLaunch.reached;

    expect(renewLease).toHaveBeenCalledTimes(1);
    expect(runtime.interrupts).toEqual(['http://runner:8080/interrupt']);
    expect(finished).toEqual(['cancelled']);
    const settled = await store.get(RUN);
    expect(settled?.status).toBe('cancelled');
    expect(settled?.error).toBe(STOPPED_WHILE_LIVE);
    log.mockRestore();
  });

  it('cannot complete a run whose lease is not the one it claimed', async () => {
    const store = new InMemoryRunStore();
    const run = await newRun(store);
    // The run is under another claim's lease, as after a stale holder lost it.
    const claim = store.markRunning.bind(store);
    vi.spyOn(store, 'markRunning').mockImplementation((runId) =>
      claim(runId, { token: '00000000-0000-4000-8000-0000000000ff', ttlMs: RUN_LEASE_TTL_MS }),
    );
    const settledLaunch = latch();
    const launch = createRunnerLauncher({
      baseUrl: 'http://runner:8080',
      store,
      buildRunRequest,
      ids: counterIds(),
      cancellationWatchIntervalMs: NO_WATCH_MS,
      fetch: () => Promise.resolve(sse(RUN_DONE)),
      onLaunchSettled: () => settledLaunch.notify(),
    });
    launch(context(run));
    await settledLaunch.reached;

    // The success is refused; the run is left to its holder, or to the sweep.
    expect((await store.get(RUN))?.status).toBe('running');
  });
});
