import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { LAUNCHER_EXIT_MARGIN_MS, LOCAL_RUNTIME_STOP_GRACE_MS } from './supervisor.js';

/**
 * The runtime's own stop grace, read from its source: `aw` starts `@indx-workspace/embedded` as a
 * separate process and does not depend on it, so the value cannot be imported.
 */
function launcherStopGraceMs(): number {
  const source = readFileSync(
    fileURLToPath(new URL('../../../embedded/src/launcher-lifecycle.ts', import.meta.url)),
    'utf8',
  );
  const match = /export const DEFAULT_STOP_GRACE_MS = ([\d_]+);/u.exec(source);
  if (match?.[1] === undefined) throw new Error('DEFAULT_STOP_GRACE_MS is gone from the launcher');
  return Number(match[1].replaceAll('_', ''));
}

describe("aw dev's stop of the local runtime", () => {
  it("kills the runtime only after the runtime's own grace, so its exit can stop the embedded PostgreSQL", () => {
    // Equal graces raced: `aw dev`'s SIGKILL could land before the runtime's own exit, which is
    // what signals the detached postmaster, and left PostgreSQL holding its port.
    expect(launcherStopGraceMs()).toBe(10_000);
    expect(LOCAL_RUNTIME_STOP_GRACE_MS).toBeGreaterThanOrEqual(
      launcherStopGraceMs() + LAUNCHER_EXIT_MARGIN_MS,
    );
  });
});
