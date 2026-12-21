import type { SurfaceDefinition } from '@indx-workspace/contracts/surfaces';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AssistantChat, type AssistantChatProps } from './assistant-chat.js';
import { surfaceStrings } from './locale.js';
import { withAssistantResponse, type Run } from './run-model.js';
import {
  surfaceAgentSpeaker,
  withSurfaceFailure,
  withVisitorMessage,
  type SurfaceTurn,
} from './surface-chat-model.js';
import { TURN_LIMIT_REACHED } from './surface-chat-send.js';

/**
 * `<AssistantChat/>` read through one server render, as `<Chat/>`'s tests read it: this repository
 * has no DOM in its tests. The thread and composer are assistant-ui's own primitives, fed by
 * `assistantUiStore`; what is asserted is that the page around them is `<Chat/>`'s.
 */
const PLAIN: SurfaceDefinition = { name: 'main', agent: 'Support triage' };

const DRESSED: SurfaceDefinition = {
  name: 'main',
  agent: 'Support triage',
  title: 'Help centre',
  theme: { colour: '#0a7f5a', locale: 'ja', logo: { text: 'ACME' } },
  layout: 'side',
  parts: {
    greeting: 'Ask me about your order.',
    suggestedPrompts: ['Where is my order?', 'Talk to a person'],
    disclaimer: 'Answers may be wrong.',
  },
};

const answered = withAssistantResponse(
  withVisitorMessage(null, 'Support triage', 'visitor-1', 'Where is my **order**?'),
  surfaceAgentSpeaker('Support triage'),
  { id: 'msg_1', text: ['It **shipped**.', '| Order | Status |\n| --- | --- |\n| 42 | sent |'] },
);

const turn: SurfaceTurn = {
  runId: 'run-1',
  answerIds: ['assistant-msg_1'],
  tools: [
    {
      id: 'call_1',
      name: 'lookup_order',
      input: { order: 42 },
      output: '[{"order":42,"status":"shipped"}]',
      isError: false,
    },
  ],
  handoff: null,
};

function render(props: Partial<AssistantChatProps> & { readonly initialRun?: Run | null }): string {
  return renderToStaticMarkup(
    createElement(AssistantChat, {
      surface: 'main',
      agentName: 'Support triage',
      definition: PLAIN,
      ...props,
    }),
  );
}

describe('AssistantChat (#2566, ADR-0177)', () => {
  it("draws an empty conversation in the surface's frame, with assistant-ui's labelled composer", () => {
    const html = render({});
    expect(html).toContain('data-surface="main"');
    expect(html).toContain('<textarea');
    expect(html).toContain('aria-label="Message Support triage"');
    expect(html).toContain('>Send</button>');
  });

  it("shows the surface's title, language, layout and parts like <Chat/>", () => {
    const html = render({ definition: DRESSED });
    const ja = surfaceStrings('ja');
    expect(html).toContain('lang="ja"');
    expect(html).toContain('Help centre');
    expect(html).toContain('ACME');
    expect(html).toContain('Ask me about your order.');
    expect(html).toContain('Talk to a person');
    expect(html).toContain('Answers may be wrong.');
    expect(html).toContain(`>${ja.send}</button>`);
  });

  it("draws each message through assistant-ui: the agent's as Markdown, the person's as written", () => {
    const html = render({ initialRun: answered });
    expect(html).toContain('Where is my **order**?');
    expect(html).toContain('<strong>shipped</strong>');
    expect(html).toContain('<table');
    expect(html).toContain('aw-message aw-message-user');
  });

  it("keeps <Chat/>'s markup: the frame is the root and the transcript is a list", () => {
    const html = render({ initialRun: answered });
    expect(html.startsWith('<main class="aw-surface"')).toBe(true);
    expect(html).toContain('<ol class="aw-transcript" aria-live="polite">');
    expect(html).toContain('<li class="aw-message aw-message-user"');
  });

  it('puts the run’s tool steps before its answer and the feedback after it', () => {
    const html = render({
      definition: { ...PLAIN, parts: { toolTrace: 'full', feedback: true } },
      initialRun: answered,
      initialTurns: [turn],
    });
    const answer = html.indexOf('shipped</strong>');
    expect(html.indexOf('lookup_order')).toBeGreaterThan(-1);
    expect(html.indexOf('lookup_order')).toBeLessThan(answer);
    expect(html.indexOf('aria-label="Good answer"')).toBeGreaterThan(answer);
    expect(render({ initialRun: answered, initialTurns: [turn] })).not.toContain('Good answer');
  });

  it('shows a refusal with its code, and the turn limit in the surface language', () => {
    const refused = withSurfaceFailure(
      withVisitorMessage(null, 'Support triage', 'visitor-1', 'Where is my order?'),
      'agent "Support triage" has no runtime profile.',
      'agent_runtime_profile_missing',
    );
    expect(render({ initialRun: refused })).toContain('role="alert"');
    const ja = surfaceStrings('ja');
    const limited = withSurfaceFailure(
      withVisitorMessage(null, 'Support triage', 'visitor-1', 'One more?'),
      ja.turnLimitReached,
      TURN_LIMIT_REACHED,
    );
    expect(render({ definition: DRESSED, initialRun: limited })).toContain(ja.turnLimitReached);
  });
});
