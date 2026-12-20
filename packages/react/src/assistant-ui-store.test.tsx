import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type AppendMessage,
} from '@assistant-ui/react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { assistantUiMessage, assistantUiStore } from './assistant-ui-store.js';
import { plain, strong, text, type Message } from './run-model.js';
import type { Conversation, ConversationStatus } from './use-conversation.js';

const speaker = { initials: 'YR', name: 'yield-report' };

const question: Message = {
  kind: 'user',
  id: 'visitor-1',
  speaker,
  paragraphs: [plain('Make the October yield report')],
};

const answer: Message = {
  kind: 'agent',
  id: 'run-1',
  speaker,
  blocks: [
    { kind: 'prose', paragraphs: [[text('Yield was '), strong('95.4%')]] },
    {
      kind: 'activity',
      steps: [{ id: 's1', state: 'done', label: 'Read', tool: 'plant-a.xlsx', duration: '0.4 s' }],
    },
    { kind: 'prose', paragraphs: [plain('Loss: ¥1,829k')] },
  ],
};

function conversation(status: ConversationStatus, sent: string[] = []): Conversation {
  return {
    messages: [question, answer],
    status,
    runStatus: null,
    failure: null,
    turns: [],
    send: (prompt) => {
      sent.push(prompt);
    },
    rate: () => undefined,
    rated: {},
    failedRatings: new Set(),
    agentName: 'yield-report',
    agents: ['yield-report'],
    switchAgent: () => undefined,
  };
}

function appended(parts: AppendMessage['content']): AppendMessage {
  return {
    role: 'user',
    content: parts,
    parentId: null,
    sourceId: null,
    runConfig: undefined,
    attachments: [],
    metadata: { custom: {} },
    createdAt: new Date(0),
  };
}

describe('assistantUiStore (#2566)', () => {
  it('gives assistant-ui each message as its role and visible text, activity left out', () => {
    expect(assistantUiMessage(question)).toEqual({
      id: 'visitor-1',
      role: 'user',
      content: 'Make the October yield report',
    });
    expect(assistantUiMessage(answer)).toEqual({
      id: 'run-1',
      role: 'assistant',
      content: 'Yield was 95.4%\n\nLoss: ¥1,829k',
    });
  });

  it.each([
    ['idle', false, false],
    ['sending', true, false],
    ['restoring', false, true],
    ['ended', false, true],
  ] as const)('reads %s as running %s and disabled %s', (status, running, disabled) => {
    const store = assistantUiStore(conversation(status));
    expect(store.isRunning).toBe(running);
    expect(store.isDisabled).toBe(disabled);
  });

  it("sends the composer's text parts through the conversation, other parts dropped", async () => {
    const sent: string[] = [];
    const store = assistantUiStore(conversation('idle', sent));
    await store.onNew(
      appended([
        { type: 'text', text: '  Why is Plant D ' },
        { type: 'image', image: 'data:image/png;base64,AA==' },
        { type: 'reasoning', text: 'not the person’s words ' },
        { type: 'text', text: 'lower? ' },
      ]),
    );
    expect(sent).toEqual(['Why is Plant D lower?']);
  });

  it("draws the conversation through assistant-ui's own runtime and thread", () => {
    function Thread(): ReactNode {
      const runtime = useExternalStoreRuntime(assistantUiStore(conversation('idle')));
      return (
        <AssistantRuntimeProvider runtime={runtime}>
          <ThreadPrimitive.Root>
            <ThreadPrimitive.Messages>
              {({ message }) => (
                <MessagePrimitive.Root data-role={message.role}>
                  <MessagePrimitive.Parts />
                </MessagePrimitive.Root>
              )}
            </ThreadPrimitive.Messages>
          </ThreadPrimitive.Root>
        </AssistantRuntimeProvider>
      );
    }
    const html = renderToStaticMarkup(<Thread />);
    expect(html).toContain('data-role="user"');
    expect(html).toContain('Make the October yield report');
    expect(html).toContain('data-role="assistant"');
    expect(html).toContain('Loss: ¥1,829k');
  });
});
