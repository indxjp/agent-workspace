import { describe, expect, it } from 'vitest';

import { safeNextPath } from '../../server/auth/next-path';
import { linkedAgentFrom } from '../composer/model';
import { agentLinkPath, agentLinkStrings } from './agent-link-model';

describe('the shared link to an agent (#2570)', () => {
  const AGENT = '2b1c6a8e-3f5d-4c7a-9e21-6d0f4b8a1c33';

  it('opens the workspace link route, whose next the home chat reads as that agent', () => {
    const url = new URL(agentLinkPath('beta', AGENT), 'https://console.example');
    expect(url.pathname).toBe('/api/auth/workspace');
    expect(url.searchParams.get('workspace')).toBe('beta');
    const next = safeNextPath(url.searchParams.get('next'));
    expect(next).toBe(`/?agent=${AGENT}`);
    const home = new URL(next ?? '', 'https://console.example');
    expect(linkedAgentFrom(Object.fromEntries(home.searchParams))).toBe(AGENT);
  });

  it('survives the sign-in round trip: the whole link is a safe next', () => {
    const link = agentLinkPath('team & co', AGENT);
    expect(safeNextPath(link)).toBe(link);
    expect(new URL(link, 'https://x').searchParams.get('workspace')).toBe('team & co');
  });

  it('has its words in both languages', () => {
    expect(agentLinkStrings('en').copy).toBe('Copy link to this agent');
    expect(agentLinkStrings('ja').copy).toBe('このエージェントへのリンクをコピー');
  });
});
