/**
 * The staging deploy's verification refresh, after the seeding step: `PUT
 * /api/demo/verification/{workspaceId}` copies every demo template the deploy just seeded into the
 * real-model verification workspace, so R1 (`../live-verify/`), dispatched on `main` after this
 * deploy, finds each seeded entry's agent there, a coming-soon entry's too (the Agent Store
 * 100-use-case plan, section 7).
 *
 *   STORE_PLATFORM_URL=<the deployment's control plane origin> \
 *   STORE_OPERATOR_TOKEN=<AW_DEMO_OPERATOR_TOKEN> \
 *   STORE_VERIFICATION_WORKSPACE_ID=<the verification workspace id> \
 *   node tests/store/seed/verification.ts
 *
 * It sends one request per staging-seeded entry (`?entry=<slug>`), one after another in seed order,
 * each with its own timeout. One request copying every entry ran into Cloud Run's 300 s request
 * limit and came back `504`; one entry's copy is far shorter. The requests are never sent in
 * parallel: entries share folders and the workspace's `default` connection, so concurrent copies
 * into one workspace could race (`apps/web/server/demo/provision/verification.ts`).
 *
 * It prints the entries copied, and fails when a staging-seeded entry is not among them or the
 * platform refuses, stopping at the first refusal and naming its entry; never the token, the
 * address or a body. A fill brings a copy the workspace
 * already holds (the platform finds it by its agent's name) to the template as seeded now: its
 * instructions, permissions, assignments, skills, stand-ins and sample files (ADR-0171), so a
 * refill after a deploy is enough for a changed entry, a staged rebuild (`next`, ADR-0174)
 * included. Exits 0 when filled, 1 when not, 2 without settings.
 */
import { isUuid } from '@indx-workspace/contracts';
import { DemoVerificationFillSchema } from '@indx-workspace/contracts/demo-operator';

import { seededEntries } from './build.ts';
import { problemOf, readSettings as readOperatorSettings, type OperatorSettings } from './run.ts';

/**
 * One entry's copy, given longer than one seed and well under Cloud Run's 300 s request limit, so a
 * slow entry fails here with its name rather than as the platform's anonymous `504`.
 */
const REQUEST_TIMEOUT_MS = 240_000;

interface FillSettings extends OperatorSettings {
  readonly workspaceId: string;
}

/** The settings from the environment, or why there are none; the reason names the variable only. */
export function readFillSettings(
  env: Readonly<Record<string, string | undefined>>,
): FillSettings | { readonly missing: string } {
  const operator = readOperatorSettings({ ...env, STORE_SEED_ENVIRONMENT: 'staging' });
  if ('missing' in operator) return operator;
  const workspaceId = env['STORE_VERIFICATION_WORKSPACE_ID']?.trim() ?? '';
  if (!isUuid(workspaceId)) {
    return { missing: 'STORE_VERIFICATION_WORKSPACE_ID' };
  }
  return { baseUrl: operator.baseUrl, token: operator.token, workspaceId };
}

/**
 * Fills the verification workspace one entry of `expected` at a time, in order, and checks that each
 * was copied. The line names the entries, which are catalog slugs and safe to print.
 */
export async function fillVerification(
  settings: FillSettings,
  expected: readonly string[],
  send: typeof fetch = fetch,
): Promise<{ readonly line: string; readonly ok: boolean }> {
  const copied: string[] = [];
  const missing: string[] = [];
  const stopped = (reason: string) => ({
    line: `verification workspace: ${copied.length === 0 ? '' : `copied ${copied.join(', ')}; `}${reason}`,
    ok: false,
  });
  for (const entry of expected) {
    let response: Response;
    try {
      response = await send(
        `${settings.baseUrl}/api/demo/verification/${settings.workspaceId}?entry=${encodeURIComponent(entry)}`,
        {
          method: 'PUT',
          headers: { authorization: `Bearer ${settings.token}` },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
      );
    } catch {
      // A failed request has no safe text to print: it may name the address.
      return stopped(`${entry} failed`);
    }
    if (!response.ok) return stopped(`${entry} refused ${await problemOf(response)}`);
    const answer = DemoVerificationFillSchema.safeParse(await response.json().catch(() => null));
    if (!answer.success) return stopped(`${entry}: the answer is not readable`);
    if (answer.data.entries.includes(entry)) copied.push(entry);
    else missing.push(entry);
  }
  const line = `verification workspace: copied ${copied.join(', ')}`;
  return missing.length === 0
    ? { line, ok: true }
    : { line: `${line}; not copied ${missing.join(', ')}`, ok: false };
}

async function main(): Promise<number> {
  const settings = readFillSettings(process.env);
  if ('missing' in settings) {
    console.error(`${settings.missing} is not set to a valid value.`);
    return 2;
  }
  try {
    const expected = seededEntries('staging').map((entry) => entry.slug);
    const result = await fillVerification(settings, expected);
    console.log(result.line);
    return result.ok ? 0 : 1;
  } catch {
    // A failed request has no safe text to print: it may name the address.
    console.log('verification workspace: failed');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main();
