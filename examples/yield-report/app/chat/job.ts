/**
 * The job block: how the reporter agent tells the page where the job is. The agent ends each answer
 * with a fenced `job` block of JSON (agents/assistant.ts asks for it); the page draws the kit's
 * StepBar, PlanChecklist, DecisionCard and SourceTag from it, and shows the rest of the answer as
 * prose. A block that is missing or does not parse draws nothing: the chat still works.
 */

/** One answer the agent offers when it stops on a question. */
export interface JobOption {
  readonly id: string;
  readonly label: string;
  readonly detail?: string | undefined;
  /** Where the option's figure comes from, shown as a source tag. */
  readonly source?: string | undefined;
  /** What the person's click sends back as their message. */
  readonly answer: string;
}

/** A figure the agent reports, with where it came from. */
export interface JobFigure {
  readonly label: string;
  readonly value: string;
  readonly source: string;
}

export interface Job {
  readonly steps: readonly string[];
  /** The index of the step the job is at; `steps.length` once every step is done. */
  readonly current: number;
  readonly plan: readonly { readonly label: string; readonly done: boolean }[];
  readonly question: { readonly text: string; readonly options: readonly JobOption[] } | null;
  readonly figures: readonly JobFigure[];
}

const BLOCKS = /```job[^\S\n]*\r?\n([\s\S]*?)```/gu;

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether no value repeats: option ids and figure labels key the page's elements. */
const distinct = (values: readonly unknown[]): boolean => new Set(values).size === values.length;

const optionalText = (value: unknown): string | undefined => (isText(value) ? value : undefined);

function optionOf(value: unknown): JobOption | null {
  if (!isRecord(value) || !isText(value['id']) || !isText(value['label'])) return null;
  if (!isText(value['answer'])) return null;
  return {
    id: value['id'],
    label: value['label'],
    detail: optionalText(value['detail']),
    source: optionalText(value['source']),
    answer: value['answer'],
  };
}

function questionOf(value: unknown): Job['question'] | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || !isText(value['text']) || !Array.isArray(value['options']))
    return undefined;
  const options = value['options'].map(optionOf);
  if (options.length === 0 || options.some((option) => option === null)) return undefined;
  if (!distinct(options.map((option) => option?.id))) return undefined;
  return { text: value['text'], options: options as JobOption[] };
}

/**
 * The job an agent's answer ends with (its last job block), or `null` when it has none or it is
 * not a job. A JSON string holding three backticks ends the block early, so the agent must not
 * write one.
 */
export function jobOf(text: string): Job | null {
  const block = [...text.matchAll(BLOCKS)].at(-1)?.[1];
  if (block === undefined) return null;
  let value: unknown;
  try {
    value = JSON.parse(block);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const { steps, current, plan = [], figures = [] } = value;
  if (!Array.isArray(steps) || steps.length === 0 || !steps.every(isText)) return null;
  if (typeof current !== 'number' || !Number.isInteger(current)) return null;
  if (current < 0 || current > steps.length) return null;
  if (!Array.isArray(plan) || !Array.isArray(figures)) return null;
  const items = plan.map((item) =>
    isRecord(item) && isText(item['label']) && typeof item['done'] === 'boolean'
      ? { label: item['label'], done: item['done'] }
      : null,
  );
  const shown = figures.map((figure) =>
    isRecord(figure) &&
    isText(figure['label']) &&
    isText(figure['value']) &&
    isText(figure['source'])
      ? { label: figure['label'], value: figure['value'], source: figure['source'] }
      : null,
  );
  const question = questionOf(value['question']);
  if (items.includes(null) || shown.includes(null) || question === undefined) return null;
  if (!distinct(shown.map((figure) => figure?.label))) return null;
  return {
    steps,
    current,
    plan: items as Job['plan'][number][],
    question,
    figures: shown as JobFigure[],
  };
}

/** The answer without its job blocks, for the prose. */
export function withoutJob(text: string): string {
  return text.replace(BLOCKS, '').trimEnd();
}

/** One message of the conversation, as the page reads it. */
export interface JobMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

/** The latest answer's job, and the person's reply to it once they sent one. */
export interface LatestJob {
  /** The id of the answer the job belongs to. */
  readonly id: string;
  readonly job: Job;
  /** The person's first message after that answer, or `null` while they have not replied. */
  readonly reply: string | null;
}

/**
 * The job the page draws: the latest agent answer with any text, if it carries a valid job. An
 * answer without one draws nothing, so an older question is never offered again. While the
 * person's reply is on its way, the answer they replied to stays drawn, with that reply.
 */
export function latestJob(messages: readonly JobMessage[]): LatestJob | null {
  const at = messages.findLastIndex((each) => each.role === 'assistant' && each.text.trim() !== '');
  const answer = messages[at];
  if (answer === undefined) return null;
  const job = jobOf(answer.text);
  if (job === null) return null;
  const reply = messages.slice(at + 1).find((each) => each.role === 'user');
  return { id: answer.id, job, reply: reply?.text.trim() ?? null };
}

/**
 * The option the person's reply picked, `''` when they replied in their own words (the card is
 * answered, with no option pressed), or `undefined` while they have not replied.
 */
export function chosenOption(latest: LatestJob): string | undefined {
  if (latest.reply === null) return undefined;
  const options = latest.job.question?.options ?? [];
  return options.find((option) => option.answer.trim() === latest.reply)?.id ?? '';
}
