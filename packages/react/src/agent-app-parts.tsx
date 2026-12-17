'use client';

/**
 * The parts every agent app repeats around its chat (#2567): where the job is (`StepBar`), what
 * the agent will do (`PlanChecklist`), the question it stops on (`DecisionCard`) and where a number
 * came from (`SourceTag`). Like `ApprovalPrompt`, each one only draws: the app reads the steps,
 * options and sources from its agent's output and passes them in, and a pick goes back through the
 * app's handler, usually `conversation.send()`. Text is always a text node, so an agent's words
 * cannot inject markup; `classNames` replaces the default `aw-` classes for a host that styles the
 * part itself. They hold no state and no hooks, so they sit in `<Chat/>`, `<AssistantChat/>` or
 * any page alike.
 */
import type { ReactNode } from 'react';

/** The parts' own words; `surfaceStrings(locale)` from `@indx-workspace/react/locale` has them. */
export interface AgentAppPartsStrings {
  /** The accessible name of the step bar. */
  readonly stepsLabel: string;
  /** Read out after the label of a finished step. */
  readonly stepDone: string;
  /** Read out after the label of the current step while the agent works on it. */
  readonly stepRunning: string;
  /** The plan checklist's heading when the app gives none. */
  readonly planHeading: string;
  /** The accessible name of a source tag, naming the source. */
  readonly sourceLabel: (source: string) => string;
}

/** Where a step stands: before, at or after the current one. */
export type StepState = 'done' | 'current' | 'upcoming';

/** The state of step `index` when `current` is the step the job is at. */
export function stepState(index: number, current: number): StepState {
  return index < current ? 'done' : index === current ? 'current' : 'upcoming';
}

export interface StepBarProps {
  /** The steps' labels, in order. */
  readonly steps: readonly string[];
  /** The index of the step the job is at; `steps.length` once every step is done. */
  readonly current: number;
  /** The agent is working on the current step: it shows a spinner and says so. */
  readonly running?: boolean | undefined;
  /** The step whose screen is shown, when it is not the current one. */
  readonly selected?: number | undefined;
  /**
   * Makes the finished steps and the current one buttons that pick a screen. Upcoming steps are
   * never picked: nothing has happened there yet. Left out, the bar is a plain list.
   */
  readonly onSelect?: ((index: number) => void) | undefined;
  readonly strings: Pick<AgentAppPartsStrings, 'stepsLabel' | 'stepDone' | 'stepRunning'>;
  readonly classNames?:
    | {
        readonly root?: string | undefined;
        readonly step?: string | undefined;
        readonly button?: string | undefined;
        readonly marker?: string | undefined;
      }
    | undefined;
}

/**
 * Where the agent is in the job, as an ordered list: a tick on finished steps, the current one
 * marked `aria-current="step"`, and a spinner on it while `running`.
 */
export function StepBar({
  steps,
  current,
  running = false,
  selected,
  onSelect,
  strings,
  classNames = {},
}: StepBarProps): ReactNode {
  const stepClass = classNames.step ?? 'aw-step';
  return (
    <ol aria-label={strings.stepsLabel} className={classNames.root ?? 'aw-steps'}>
      {steps.map((label, index) => {
        const state = stepState(index, current);
        const shown = index === (selected ?? current);
        const content = (
          <>
            <span aria-hidden="true" className={classNames.marker ?? 'aw-step-marker'}>
              {state === 'done' ? '✓' : String(index + 1)}
            </span>
            {label}
            {state === 'done' ? (
              <span className="aw-visually-hidden">{strings.stepDone}</span>
            ) : null}
            {state === 'current' && running ? (
              <span className="aw-step-spinner" role="status">
                <span className="aw-visually-hidden">{strings.stepRunning}</span>
              </span>
            ) : null}
          </>
        );
        return (
          <li
            key={`${String(index)}:${label}`}
            aria-current={state === 'current' ? 'step' : undefined}
            data-state={state}
            data-shown={shown ? '' : undefined}
            className={stepClass}
          >
            {onSelect === undefined || state === 'upcoming' ? (
              content
            ) : (
              <button
                type="button"
                aria-pressed={shown}
                className={classNames.button ?? 'aw-step-button'}
                onClick={() => {
                  onSelect(index);
                }}
              >
                {content}
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** One line of the plan. */
export interface PlanItem {
  readonly label: string;
  readonly done: boolean;
}

export interface PlanChecklistProps {
  readonly items: readonly PlanItem[];
  /** The heading; `strings.planHeading` when left out. */
  readonly heading?: string | undefined;
  readonly strings: Pick<AgentAppPartsStrings, 'planHeading' | 'stepDone'>;
  readonly classNames?:
    | {
        readonly root?: string | undefined;
        readonly heading?: string | undefined;
        readonly list?: string | undefined;
        readonly item?: string | undefined;
      }
    | undefined;
}

/** What the agent will do, as a checklist it ticks as it goes. */
export function PlanChecklist({
  items,
  heading,
  strings,
  classNames = {},
}: PlanChecklistProps): ReactNode {
  const title = heading ?? strings.planHeading;
  return (
    <section aria-label={title} className={classNames.root ?? 'aw-plan'}>
      <p className={classNames.heading ?? 'aw-plan-heading'}>{title}</p>
      <ul className={classNames.list ?? 'aw-plan-list'}>
        {items.map((item, index) => (
          <li
            key={`${String(index)}:${item.label}`}
            data-done={item.done ? '' : undefined}
            className={classNames.item ?? 'aw-plan-item'}
          >
            <span aria-hidden="true" className="aw-plan-check">
              {item.done ? '✓' : ''}
            </span>
            {item.label}
            {item.done ? <span className="aw-visually-hidden">{strings.stepDone}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One answer the agent offers. */
export interface DecisionOption {
  /** Unique within the card. */
  readonly id: string;
  /** The button's text. */
  readonly label: string;
  /** One line under the label, such as what the choice leads to. */
  readonly detail?: string | undefined;
  /** What backs the option: a preview, a figure, a `SourceTag`. The app's own markup. */
  readonly evidence?: ReactNode;
  /** What the app sends the agent when this option is picked. */
  readonly answer: string;
}

export interface DecisionCardProps {
  /** What the agent asks; the card's heading and accessible name. */
  readonly question: string;
  /** Shown under the question: why the agent stopped. */
  readonly context?: ReactNode;
  readonly options: readonly DecisionOption[];
  /** An answer is on its way, or the agent is busy: every option is disabled. */
  readonly pending: boolean;
  /** The option already picked, shown as chosen; the options stay disabled. */
  readonly chosen?: string | undefined;
  /** Called with the picked option; usually `(option) => conversation.send(option.answer)`. */
  readonly onChoose: (option: DecisionOption) => void;
  readonly classNames?:
    | {
        readonly root?: string | undefined;
        readonly question?: string | undefined;
        readonly context?: string | undefined;
        readonly options?: string | undefined;
        readonly option?: string | undefined;
        readonly button?: string | undefined;
        readonly detail?: string | undefined;
        readonly evidence?: string | undefined;
      }
    | undefined;
}

/**
 * The agent stopped and asks: the question, why, and one button per option with what backs it.
 * Picking one hands it to `onChoose` once; after that, `chosen` keeps the card as a record of the
 * answer.
 */
export function DecisionCard({
  question,
  context,
  options,
  pending,
  chosen,
  onChoose,
  classNames = {},
}: DecisionCardProps): ReactNode {
  const closed = pending || chosen !== undefined;
  return (
    <div role="group" aria-label={question} className={classNames.root ?? 'aw-decision'}>
      <p className={classNames.question ?? 'aw-decision-question'}>{question}</p>
      {context === undefined ? null : (
        <div className={classNames.context ?? 'aw-decision-context'}>{context}</div>
      )}
      <ul className={classNames.options ?? 'aw-decision-options'}>
        {options.map((option) => (
          <li
            key={option.id}
            data-chosen={option.id === chosen ? '' : undefined}
            className={classNames.option ?? 'aw-decision-option'}
          >
            <button
              type="button"
              aria-pressed={chosen === undefined ? undefined : option.id === chosen}
              disabled={closed}
              className={classNames.button ?? 'aw-decision-button'}
              onClick={() => {
                onChoose(option);
              }}
            >
              {option.label}
            </button>
            {option.detail === undefined ? null : (
              <p className={classNames.detail ?? 'aw-decision-detail'}>{option.detail}</p>
            )}
            {option.evidence === undefined ? null : (
              <div className={classNames.evidence ?? 'aw-decision-evidence'}>{option.evidence}</div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface SourceTagProps {
  /** The source, as the reader knows it: a file, a script, a sheet. */
  readonly source: string;
  /** Where it opens: an `http:` or `https:` URL, absolute or relative; otherwise the tag is text. */
  readonly href?: string | undefined;
  /** More on the source, shown on hover: a row, a cell, a version. */
  readonly detail?: string | undefined;
  readonly strings: Pick<AgentAppPartsStrings, 'sourceLabel'>;
  readonly className?: string | undefined;
}

/**
 * The link a source tag may open: an `http:`/`https:` URL, absolute or relative to the page. A
 * source often comes from an agent's output, so any other scheme (`javascript:`, `data:`) makes the
 * tag plain text instead of a link React 18 would still follow.
 */
export function sourceHref(href: string): string | undefined {
  try {
    const { protocol } = new URL(href, 'https://base.invalid/');
    return protocol === 'https:' || protocol === 'http:' ? href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where a number came from: a small tag naming its source, a link when it can be opened. A screen
 * reader hears "Source: …" from hidden text, since a label on a plain `<span>` is not read out.
 */
export function SourceTag({
  source,
  href,
  detail,
  strings,
  className = 'aw-source',
}: SourceTagProps): ReactNode {
  const content = (
    <>
      <span className="aw-visually-hidden">{strings.sourceLabel(source)}</span>
      <span aria-hidden="true">{source}</span>
    </>
  );
  const link = href === undefined ? undefined : sourceHref(href);
  return link === undefined ? (
    <span title={detail} className={className}>
      {content}
    </span>
  ) : (
    <a href={link} title={detail} rel="noreferrer" target="_blank" className={className}>
      {content}
    </a>
  );
}
