/**
 * `GET /api/auth/workspace?workspace=` — the shared workspace link (#2570). It never switches a
 * session itself: a member in another workspace gets one Open button that posts the switch.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  mintSelectionToken,
  mintSignInSessionToken,
  newEmailLinkSignInSessionClaims,
  selectionCookieName,
  signInSessionCookieName,
} from '../../../../server/auth';
import { agentLinkPath } from '../../../../components/agents/agent-link-model';

import { GET } from './route';
import {
  HOST,
  SECRET,
  U1_EMAIL,
  installDirectory,
  mintSession,
  sessionCookies,
  setCookieValue,
  uninstallDirectory,
  viewer,
} from './workspace.test-support';

const AGENT = '2b1c6a8e-3f5d-4c7a-9e21-6d0f4b8a1c33';

function linkRequest(path: string, cookies: Record<string, string> = {}): Request {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return new Request(`https://${HOST}${path}`, {
    headers: { host: HOST, ...(cookie === '' ? {} : { cookie }) },
  });
}

describe('GET /api/auth/workspace?workspace= (a shared workspace link)', () => {
  let directory: ReturnType<typeof installDirectory>;

  beforeEach(async () => {
    directory = installDirectory({
      workspaces: [
        { id: 'ws-a', slug: 'acme', name: 'Acme' },
        { id: 'ws-b', slug: 'beta', name: 'Beta Inc' },
        { id: 'ws-c', slug: 'gamma', name: 'Gamma LLC' },
      ],
      users: [{ email: U1_EMAIL, name: 'U1', workspaceId: 'ws-a', role: 'admin' }],
    });
    await directory.forWorkspace('ws-b').createMembership({ email: U1_EMAIL, role: viewer });
  });

  afterEach(uninstallDirectory);

  const link = agentLinkPath('beta', AGENT);

  it('sends a caller with no session to sign in, and back to the same link after', async () => {
    const response = await GET(linkRequest(link));
    expect(response.status).toBe(303);
    const location = response.headers.get('location') ?? '';
    expect(location.startsWith('/signin?')).toBe(true);
    const query = new URLSearchParams(location.slice('/signin?'.length));
    expect(query.get('next')).toBe(link);
  });

  it('offers one Open button that posts the switch, and switches nothing itself', async () => {
    const response = await GET(linkRequest(link, sessionCookies(await mintSession())));
    expect(response.status).toBe(200);
    expect(setCookieValue(response, signInSessionCookieName())).toBeUndefined();
    const html = await response.text();
    expect(html).toContain('<h1>Open Beta Inc</h1>');
    expect(html).toContain('<form action="/api/auth/workspace" method="post">');
    expect(html).toContain('<input type="hidden" name="workspace" value="beta" />');
    expect(html).toContain(`name="next" value="/?agent=${AGENT}"`);
    expect(html.match(/<form /gu)).toHaveLength(1);
  });

  it('goes straight to next when the session is already in that workspace', async () => {
    const response = await GET(
      linkRequest(link, sessionCookies(await mintSession(U1_EMAIL, 'beta'))),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/?agent=${AGENT}`);
  });

  it.each(['gamma', 'ws-c', 'no-such-workspace', 'x'.repeat(101)])(
    'answers %s, which is not one of the caller’s workspaces, like the switch does',
    async (workspace) => {
      const response = await GET(
        linkRequest(agentLinkPath(workspace, AGENT), sessionCookies(await mintSession())),
      );
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain('That is not one of your current workspaces.');
      expect(html).not.toContain('Gamma');
    },
  );

  it('opens from a selection cookie too, the step right after signing in', async () => {
    const u1 = await directory.findUserByEmail(U1_EMAIL);
    if (u1 === null) throw new Error('seed missing u1');
    const selection = await mintSelectionToken(u1.id, U1_EMAIL, SECRET);
    const response = await GET(linkRequest(link, { [selectionCookieName()]: selection }));
    expect(await response.text()).toContain('<h1>Open Beta Inc</h1>');
  });

  it('keeps an email-link session in its own workspace', async () => {
    const guest = await mintSignInSessionToken(
      newEmailLinkSignInSessionClaims(U1_EMAIL, 'acme'),
      SECRET,
    );
    const html = await (await GET(linkRequest(link, sessionCookies(guest)))).text();
    expect(html).toContain('That is not one of your current workspaces.');
    expect(html).not.toContain('Beta Inc');
  });

  it.each([
    ['itself', () => agentLinkPath('beta', AGENT)],
    ['an API route', () => '/api/agents'],
  ])('sends a next that is %s home instead, so it cannot bounce', async (_, next) => {
    const path = `/api/auth/workspace?${new URLSearchParams({ workspace: 'beta', next: next() }).toString()}`;
    const response = await GET(
      linkRequest(path, sessionCookies(await mintSession(U1_EMAIL, 'beta'))),
    );
    expect(response.headers.get('location')).toBe('/');
  });

  it('drops an unsafe next and keeps the workspace link working', async () => {
    const path = `/api/auth/workspace?${new URLSearchParams({ workspace: 'beta', next: '//evil.example' }).toString()}`;
    const html = await (await GET(linkRequest(path, sessionCookies(await mintSession())))).text();
    expect(html).toContain('<h1>Open Beta Inc</h1>');
    expect(html).not.toContain('name="next"');
  });
});
