/** Staging's power workflow touches staging only, and its script changes the database only when it must. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = (file: string): string => fileURLToPath(new URL(`../../../${file}`, import.meta.url));
const workflow = readFileSync(root('.github/workflows/store-staging-power.yml'), 'utf8');

// A gcloud that keeps the activation policy in a file and logs every patch.
const GCLOUD = `#!/usr/bin/env bash
case "$*" in
  *"operations list"*) ;;
  *"instances patch"*) echo "$*" >> "$FAKE/patches"; [[ "$*" =~ activation-policy=([A-Z]+) ]] && echo "\${BASH_REMATCH[1]}" > "$FAKE/policy" ;;
  *activationPolicy*) cat "$FAKE/policy" ;;
  *"value(state)"*) if [ "$(cat "$FAKE/policy")" = ALWAYS ]; then echo RUNNABLE; else echo STOPPED; fi ;;
esac
`;

let fake = '';
beforeEach(() => {
  fake = mkdtempSync(path.join(tmpdir(), 'store-power-'));
  writeFileSync(path.join(fake, 'gcloud'), GCLOUD);
  chmodSync(path.join(fake, 'gcloud'), 0o755);
  writeFileSync(path.join(fake, 'patches'), '');
});
afterEach(() => rmSync(fake, { recursive: true, force: true }));

const power = (action: string, policy: string, project = 'agent-store-staging') => {
  writeFileSync(path.join(fake, 'policy'), `${policy}\n`);
  const run = spawnSync('bash', [root('tests/store/deploy/db-power.sh'), action], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fake}${path.delimiter}${process.env['PATH'] ?? ''}`,
      FAKE: fake,
      GCP_PROJECT: project,
    },
  });
  return { ...run, patches: readFileSync(path.join(fake, 'patches'), 'utf8') };
};

describe('db-power.sh', () => {
  it('starts a stopped database and stops a running one', () => {
    const wake = power('wake', 'NEVER');
    expect(wake.stdout).toContain('agent-store-pg is awake');
    expect(wake.patches).toContain('--activation-policy=ALWAYS');
    const sleep = power('sleep', 'ALWAYS');
    expect(sleep.stdout).toContain('agent-store-pg is asleep');
    expect(sleep.patches).toContain('--activation-policy=NEVER');
  });

  it('changes nothing when the database is already in the asked state', () => {
    expect(power('wake', 'ALWAYS').patches).toBe('');
    expect(power('sleep', 'NEVER').patches).toBe('');
  });

  it('reports the state without changing it', () => {
    expect(power('state', 'NEVER').stdout.trim()).toBe('asleep');
    expect(power('state', 'ALWAYS').stdout.trim()).toBe('awake');
  });

  it('refuses a project that is not staging', () => {
    const run = power('sleep', 'ALWAYS', 'agent-store-production');
    expect(run.status).toBe(1);
    expect(run.patches).toBe('');
  });
});

describe('store-staging-power.yml', () => {
  it('runs only on main of the organisation, in the staging environment, and never for production', () => {
    expect(workflow).toContain(
      "if: github.repository_owner == 'INDXDev' && (github.ref == 'refs/heads/main' && vars.STORE_STAGING_GCP_PROJECT != '')",
    );
    expect(workflow).toContain('environment: store-staging\n');
    expect(workflow).not.toMatch(/STORE_PRODUCTION|store-production/u);
  });

  it('sleeps on the schedule, and not while a staging deploy runs', () => {
    expect(workflow).toContain("POWER: ${{ inputs.power || 'sleep' }}");
    expect(workflow.indexOf('store-deploy.yml/runs?')).toBeLessThan(
      workflow.indexOf('tests/store/deploy/db-power.sh "$POWER"'),
    );
  });
});
