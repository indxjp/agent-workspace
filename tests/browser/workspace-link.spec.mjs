/* global fetch, URL, URLSearchParams */

/**
 * The shared workspace link through the real UI (#2570): `GET /api/auth/workspace?workspace=` with
 * a `next` that opens the home chat on an agent (`/?agent=`).
 *
 * What a component test cannot reach is the whole trip: the sign-in that comes back to the link,
 * the one Open button that posts the switch under a freshly minted session, and the notice on the
 * home chat. The agent a link names is an id no workspace holds, so the notice shows on any
 * deployment; picking a real, runnable agent is covered by `home-chat-link.test.tsx`.
 *
 * One journey, not one test per case: every browser spec signs in as the same bootstrap Owner from
 * the same address, under one budget of SIGN_IN_ATTEMPTS_PER_MINUTE (`server/auth/sign-in-limit.ts`).
 * This spends two sign-ins, the second being the signed-out case itself.
 */
import { expect, test } from '@playwright/test';

import { bootstrapAdminCredentials, signInAsBootstrapAdmin } from './harness.mjs';

const credentials = bootstrapAdminCredentials();

test.skip(
  credentials === null,
  'BOOTSTRAP_ADMIN/BOOTSTRAP_ADMIN_PASSWORD are not configured, so no account can sign in.',
);

/** An agent id no workspace holds. */
const NO_SUCH_AGENT = '00000000-0000-4000-8000-00000000a570';
const NOTICE = 'The agent this link asked for is not one you can use in this workspace';

function linkTo(workspace) {
  const next = `/?${new URLSearchParams({ agent: NO_SUCH_AGENT }).toString()}`;
  return `/api/auth/workspace?${new URLSearchParams({ workspace, next }).toString()}`;
}

function runTag(testInfo) {
  return `${testInfo.project.name}-${String(Date.now())}-${String(
    Math.floor(Math.random() * 10000),
  )}`.toLowerCase();
}

async function createWorkspace(page, testInfo) {
  const tag = runTag(testInfo);
  const created = await page.evaluate(
    async ({ name, slug }) => {
      const response = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ name, slug }),
      });
      return { status: response.status, body: await response.json() };
    },
    { name: `Link ${tag}`, slug: `link-${tag}` },
  );
  expect(created.status).toBe(201);
  return created.body.workspace;
}

/** The sidebar's workspace switcher, whose name is the current workspace's. */
function workspaceSwitcher(page) {
  return page.locator('button[aria-haspopup="menu"]');
}

test('a shared workspace link opens another of my workspaces, and only mine', async ({
  page,
}, testInfo) => {
  await signInAsBootstrapAdmin(page, credentials);
  const workspace = await createWorkspace(page, testInfo);
  const link = linkTo(workspace.slug);
  await page.goto('/');
  // textContent, as toHaveText compares it (innerText would add the layout's line breaks).
  const before = ((await workspaceSwitcher(page).textContent()) ?? '').trim();
  expect(before).not.toBe('');

  await test.step('opening the link switches nothing until Open', async () => {
    await page.goto(link);
    await expect(
      page.getByRole('heading', { level: 1, name: `Open ${workspace.name}` }),
    ).toBeVisible();
    await page.goto('/');
    await expect(workspaceSwitcher(page)).toHaveText(before);
  });

  await test.step('Open lands in the workspace, with the link’s notice', async () => {
    await page.goto(link);
    await page.getByRole('button', { name: `Open ${workspace.name}` }).click();
    await expect(page).toHaveURL(new RegExp(`/\\?agent=${NO_SUCH_AGENT}$`, 'u'));
    await expect(workspaceSwitcher(page)).toContainText(workspace.name);
    await expect(page.getByRole('status').filter({ hasText: NOTICE })).toBeVisible();
  });

  await test.step('already there, the same link goes straight to the chat', async () => {
    await page.goto(link);
    await expect(page).toHaveURL(new RegExp(`/\\?agent=${NO_SUCH_AGENT}$`, 'u'));
  });

  await test.step('a workspace I am not in says so, without saying whether it exists', async () => {
    await page.goto(linkTo(`no-such-workspace-${runTag(testInfo)}`));
    await expect(page.getByRole('alert')).toContainText(
      'That is not one of your current workspaces.',
    );
  });

  await test.step('signed out, the link signs in first and comes back', async () => {
    await page.context().clearCookies();
    await page.goto(link);
    await expect(page).toHaveURL(/\/signin\?/u);
    const signin = new URL(page.url());
    expect(signin.searchParams.get('next')).toBe(link);

    // Sign-in lands in the deployment's own workspace, then back on the link to the new one.
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Password').fill(credentials.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: `Open ${workspace.name}` }).click();
    await expect(page).toHaveURL(new RegExp(`/\\?agent=${NO_SUCH_AGENT}$`, 'u'));
    await expect(page.getByRole('status').filter({ hasText: NOTICE })).toBeVisible();
  });
});
