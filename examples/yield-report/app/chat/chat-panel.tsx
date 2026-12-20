'use client';
/**
 * The yield report page: the kit's conversation drawn by assistant-ui, and beside it the kit's
 * StepBar, PlanChecklist, DecisionCard and SourceTag, drawn from the job block the agent ends each
 * answer with (./job.ts). The connection, streaming and reconnect are the kit's; the job block and
 * this layout are the app's.
 */
import '@indx-workspace/react/styles.css';
import './yield-report.css';

import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react';
import {
  AssistantProse,
  DecisionCard,
  PlanChecklist,
  SourceTag,
  StepBar,
  assistantUiMessage,
  assistantUiStore,
  useConversation,
} from '@indx-workspace/react';
import { surfaceStrings } from '@indx-workspace/react/locale';

import { theme } from '../theme';
import { chosenOption, latestJob, withoutJob } from './job';

const strings = surfaceStrings(theme.locale);
const words = { en: { figures: 'Figures' }, ja: { figures: '数値' } }[theme.locale];

function Text({ text }: { readonly text: string }) {
  return <AssistantProse text={withoutJob(text)} />;
}

/** The project's `main` surface, as the yield report page. */
export function ChatPanel({ baseUrl }: { readonly baseUrl: string }) {
  const conversation = useConversation({ surface: 'main', baseUrl });
  const runtime = useExternalStoreRuntime(assistantUiStore(conversation));
  const messages = conversation.messages.map((message) => {
    const { id, role, content } = assistantUiMessage(message);
    return { id, role, text: content };
  });
  // Worked out from the messages, so the card stays answered after a reload, and a reply that
  // failed leaves it answered too: the person can say what they meant in the composer.
  const latest = latestJob(messages);
  const busy = conversation.status !== 'idle';

  return (
    <div className="aw-surface yield-report" data-job={latest === null ? undefined : ''}>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="yield-report-thread">
          <ThreadPrimitive.Viewport aria-live="polite">
            <ThreadPrimitive.Messages>
              {() => (
                <MessagePrimitive.Root className="yield-report-message">
                  <MessagePrimitive.Parts components={{ Text }} />
                </MessagePrimitive.Root>
              )}
            </ThreadPrimitive.Messages>
          </ThreadPrimitive.Viewport>
          <ComposerPrimitive.Root className="yield-report-composer">
            <ComposerPrimitive.Input aria-label={strings.messageLabel(conversation.agentName)} />
            <ComposerPrimitive.Send>{strings.send}</ComposerPrimitive.Send>
          </ComposerPrimitive.Root>
          {conversation.failure === null ? null : (
            <p className="aw-failure" role="alert">
              {conversation.failure.message}
            </p>
          )}
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
      {latest === null ? null : (
        <aside className="yield-report-job">
          <StepBar
            steps={latest.job.steps}
            current={latest.job.current}
            running={busy}
            strings={strings}
          />
          {latest.job.plan.length === 0 ? null : (
            <PlanChecklist items={latest.job.plan} strings={strings} />
          )}
          {latest.job.question === null ? null : (
            <DecisionCard
              question={latest.job.question.text}
              options={latest.job.question.options.map((option) => ({
                id: option.id,
                label: option.label,
                detail: option.detail,
                answer: option.answer,
                evidence:
                  option.source === undefined ? undefined : (
                    <SourceTag source={option.source} strings={strings} />
                  ),
              }))}
              pending={busy}
              chosen={chosenOption(latest)}
              onChoose={(option) => {
                conversation.send(option.answer);
              }}
            />
          )}
          {latest.job.figures.length === 0 ? null : (
            <section aria-label={words.figures}>
              <h2>{words.figures}</h2>
              <dl>
                {latest.job.figures.map((figure) => (
                  <div key={figure.label}>
                    <dt>{figure.label}</dt>
                    <dd>
                      {figure.value} <SourceTag source={figure.source} strings={strings} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </aside>
      )}
    </div>
  );
}
