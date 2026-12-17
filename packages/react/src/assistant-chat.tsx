'use client';

/**
 * `<AssistantChat/>`, from `@indx-workspace/react/assistant-ui` (ADR-0177, issue #2566): the
 * surface chat in one tag, with its message list and composer drawn by assistant-ui. It is the
 * default chat for a customer's React page; for more control a page builds its own thread from
 * `assistantUiStore(conversation)` and assistant-ui's primitives.
 *
 * Everything around the thread is `<Chat/>`'s: the frame, theme and language, the header and agent
 * switcher, the greeting and suggested prompts, each run's tool steps and feedback, the run status
 * and the failure notice. `@assistant-ui/react` is an optional peer of the kit: only this module
 * imports it, so a page on `<Chat/>` or `useConversation()` does not install it.
 *
 * The composer sends text only; a surface's `attachments` part is drawn by `<Chat/>`.
 */
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react';
import { useEffect, type ReactNode } from 'react';

import type { SurfaceDefinition } from '@indx-workspace/contracts/surfaces';

import { AssistantProse } from './assistant-prose.js';
import { assistantUiStore } from './assistant-ui-store.js';
import { SurfaceFrame } from './layout.js';
import { surfaceStrings } from './locale.js';
import {
  AgentSwitcher,
  FeedbackButtons,
  SuggestedPrompts,
  SurfaceDisclaimer,
  SurfaceGreeting,
  SurfaceHeader,
  ToolResult,
} from './parts.js';
import type { Message } from './run-model.js';
import { FailureNotice, TurnTools } from './surface-chat.js';
import { requestEmbedClose } from './surface-chat-embed.js';
import { answerPlacement, pendingTurn } from './surface-chat-model.js';
import { SURFACE_DEFAULTS, surfaceThemeStyle } from './theme.js';
import { useConversation, type UseConversationOptions } from './use-conversation.js';

/** `<Chat/>`'s options: the surface, its agent and definition, and where the workspace is. */
export interface AssistantChatProps extends UseConversationOptions {
  /** A row above the header, such as the deployment's runtime banner. */
  readonly notice?: ReactNode;
}

const NO_DEFINITION: Partial<SurfaceDefinition> = {};

/** The surface chat in one tag, drawn by assistant-ui; `<Chat/>`'s frame and parts around it. */
export function AssistantChat({ notice, ...options }: AssistantChatProps): ReactNode {
  const conversation = useConversation(options);
  const runtime = useExternalStoreRuntime(assistantUiStore(conversation));

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      requestEmbedClose(event, window);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const surface = options.definition ?? NO_DEFINITION;
  const locale = surface.theme?.locale ?? SURFACE_DEFAULTS.locale;
  const strings = surfaceStrings(locale);
  const { agentName, agents, status, runStatus, failure, rated, failedRatings } = conversation;
  const locked = status === 'restoring' || status === 'sending';
  const greeting = surface.parts?.greeting;
  const prompts = surface.parts?.suggestedPrompts;
  const disclaimer = surface.parts?.disclaimer;
  const empty = conversation.messages.length === 0;
  const placement = answerPlacement(conversation.turns);
  const pending = pendingTurn(conversation.turns);
  const byId = new Map<string, Message>(conversation.messages.map((each) => [each.id, each]));

  const tools = (messageId: string): ReactNode => {
    const opens = placement.first.get(messageId);
    return opens === undefined ? null : (
      <TurnTools turn={opens} surface={surface} strings={strings} Result={ToolResult} />
    );
  };
  const feedback = (messageId: string): ReactNode => {
    const closes = placement.last.get(messageId);
    return surface.parts?.feedback === true && closes !== undefined ? (
      <FeedbackButtons
        rated={rated[closes.runId] ?? null}
        failed={failedRatings.has(closes.runId)}
        strings={strings}
        onRate={(rating) => {
          conversation.rate(closes.runId, rating);
        }}
      />
    ) : null;
  };

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <SurfaceFrame
        layout={surface.layout ?? SURFACE_DEFAULTS.layout}
        style={surfaceThemeStyle(surface.theme)}
        lang={locale}
        surfaceName={options.surface}
        notice={notice}
        header={
          <>
            <SurfaceHeader logo={surface.theme?.logo} title={surface.title} agentName={agentName} />
            {agents.length > 1 ? (
              <AgentSwitcher
                agents={agents}
                current={agentName}
                label={strings.agentSwitcherLabel}
                disabled={locked}
                onSwitch={conversation.switchAgent}
              />
            ) : null}
          </>
        }
        footer={
          <>
            <ComposerPrimitive.Root className="aw-composer">
              <ComposerPrimitive.Input
                className="aw-input"
                rows={2}
                aria-label={strings.messageLabel(agentName)}
              />
              <ComposerPrimitive.Send className="aw-send">{strings.send}</ComposerPrimitive.Send>
            </ComposerPrimitive.Root>
            {disclaimer === undefined ? null : (
              <SurfaceDisclaimer text={disclaimer} label={strings.disclaimerLabel} />
            )}
          </>
        }
      >
        {empty && greeting !== undefined ? <SurfaceGreeting text={greeting} /> : null}
        {empty && prompts !== undefined ? (
          <SuggestedPrompts
            prompts={prompts}
            label={strings.suggestedPromptsLabel}
            disabled={locked}
            onPick={conversation.send}
          />
        ) : null}
        <ThreadPrimitive.Viewport asChild>
          <ol className="aw-transcript" aria-live="polite">
            <ThreadPrimitive.Messages>
              {({ message }) => {
                const own = byId.get(message.id);
                const isUser = message.role === 'user';
                return (
                  <MessagePrimitive.Root asChild>
                    <li className={isUser ? 'aw-message aw-message-user' : 'aw-message'}>
                      <div className="aw-speaker">{own?.speaker.name}</div>
                      {tools(message.id)}
                      <MessagePrimitive.Parts
                        components={{
                          Text: ({ text }) =>
                            isUser ? (
                              <p className="aw-paragraph">{text}</p>
                            ) : (
                              <AssistantProse text={text} />
                            ),
                        }}
                      />
                      {feedback(message.id)}
                    </li>
                  </MessagePrimitive.Root>
                );
              }}
            </ThreadPrimitive.Messages>
          </ol>
        </ThreadPrimitive.Viewport>
        {pending === null ? null : (
          <TurnTools turn={pending} surface={surface} strings={strings} Result={ToolResult} />
        )}
        {(conversation.turns.at(-1)?.handoff ?? null) !== null ? (
          <div className="aw-run-status" role="status">
            {strings.handedOff}
          </div>
        ) : null}
        {runStatus === null ? null : (
          <div className="aw-run-status" role="status">
            {runStatus.label}
          </div>
        )}
        {failure === null ? null : (
          <FailureNotice failure={failure} environment={options.environment} strings={strings} />
        )}
      </SurfaceFrame>
    </AssistantRuntimeProvider>
  );
}
