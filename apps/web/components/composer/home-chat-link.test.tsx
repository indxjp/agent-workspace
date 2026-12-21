// @vitest-environment happy-dom
/**
 * The home chat opened from a shared workspace link (#2570): `linked` picks the agent over the
 * remembered one, and a link that named no usable agent says so.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HomeChat, type HomeChatProps } from './home-chat';
import { lastAgentStorageKey, type ComposerAgent } from './model';

const runnable = (id: string, name: string): ComposerAgent => ({
  id,
  name,
  detail: '',
  files: [],
  connectors: [],
  sandbox: 'Standard Sandbox',
  runTarget: { kind: 'runnable', source: 'workspace', connectionName: 'c', model: 'm' },
  drivableProviders: ['anthropic'],
});
const RESEARCH = runnable('a', 'Research');
const REPORT = runnable('b', 'Yield Report');
const VIEWER = { workspaceId: 'ws-1', userId: 'u-1' };

const PROPS: HomeChatProps = {
  agents: { kind: 'agents', agents: [RESEARCH, REPORT], viewer: VIEWER },
  recent: [],
  user: { initials: 'A', name: 'alex@example.com' },
};

async function render(props: Partial<HomeChatProps> = {}): Promise<HTMLElement> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  const container = document.createElement('div');
  document.body.append(container);
  await act(async () => {
    createRoot(container).render(<HomeChat {...PROPS} {...props} />);
    await Promise.resolve();
  });
  return container;
}

function agentPicker(container: HTMLElement): string {
  return container.querySelector('details[data-picker="agent"] > summary')?.textContent ?? '';
}

describe('HomeChat opened from a shared workspace link', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    document.body.replaceChildren();
  });

  it('remembers the last agent without a link, and opens with the linked one over it', async () => {
    // Research is both the first agent and the remembered one; the link names the other.
    window.localStorage.setItem(
      lastAgentStorageKey(VIEWER.workspaceId, VIEWER.userId),
      RESEARCH.id,
    );
    expect(agentPicker(await render())).toContain('Research');
    document.body.replaceChildren();

    window.localStorage.setItem(
      lastAgentStorageKey(VIEWER.workspaceId, VIEWER.userId),
      RESEARCH.id,
    );
    const linked = await render({ linked: { agentId: REPORT.id } });
    expect(agentPicker(linked)).toContain('Yield Report');
    expect(linked.querySelector('[role="status"]')).toBeNull();
  });

  it('says so when the link named no agent this person can use, and opens as usual', async () => {
    const container = await render({ linked: { notice: 'The agent this link asked for…' } });
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      'The agent this link asked for…',
    );
    expect(agentPicker(container)).toContain('Research');
  });
});
