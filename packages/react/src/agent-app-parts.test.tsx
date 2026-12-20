import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  DecisionCard,
  PlanChecklist,
  SourceTag,
  sourceHref,
  StepBar,
  stepState,
  type DecisionCardProps,
  type DecisionOption,
} from './agent-app-parts.js';
import { surfaceStrings } from './locale.js';

const EN = surfaceStrings('en');
const JA = surfaceStrings('ja');
const STEPS = ['Import', 'Confirm', 'Calculate', 'Report'] as const;

/** Every element in a rendered tree, parents first; the parts hold no hooks, so a call renders them. */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => elements(child));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { type, props } = node;
  const rendered =
    typeof type === 'function'
      ? elements((type as (p: unknown) => ReactNode)(props))
      : elements(props['children'] as ReactNode);
  return typeof type === 'function' ? rendered : [node, ...rendered];
}

function buttons(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return elements(node).filter((element) => element.type === 'button');
}

function click(button: ReactElement<Record<string, unknown>>): void {
  (button.props['onClick'] as () => void)();
}

/** The text of every `<tag>` element in `html`, in order, without nested markup. */
function texts(html: string, tag: string): readonly string[] {
  const pattern = new RegExp(`<${tag}\\b[^>]*>(.*?)</${tag}>`, 'gu');
  return [...html.matchAll(pattern)].map((match) => (match[1] ?? '').replace(/<[^>]+>/gu, ''));
}

describe('StepBar (#2567)', () => {
  it('marks the steps before the current one done, the current one current and the rest upcoming', () => {
    expect([0, 1, 2, 3].map((index) => stepState(index, 2))).toEqual([
      'done',
      'done',
      'current',
      'upcoming',
    ]);
    const html = renderToStaticMarkup(<StepBar steps={STEPS} current={1} strings={EN} />);
    expect(html).toMatch(/^<ol aria-label="Progress" class="aw-steps">/u);
    expect(html.match(/data-state="(\w+)"/gu)).toEqual([
      'data-state="done"',
      'data-state="current"',
      'data-state="upcoming"',
      'data-state="upcoming"',
    ]);
    expect(html.match(/aria-current="step"/gu)).toHaveLength(1);
    expect(texts(html, 'li')).toEqual(['✓Import(done)', '2Confirm', '3Calculate', '4Report']);
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('<button');
  });

  it('says the current step is in progress while the agent runs, and every step is done at the end', () => {
    const running = renderToStaticMarkup(
      <StepBar steps={STEPS} current={1} running strings={JA} />,
    );
    expect(running.match(/role="status"/gu)).toHaveLength(1);
    expect(running).toContain('実行中');
    expect(running).toContain('aria-label="進捗"');
    const finished = renderToStaticMarkup(<StepBar steps={STEPS} current={4} strings={EN} />);
    expect(finished.match(/data-state="done"/gu)).toHaveLength(4);
    expect(finished).not.toContain('aria-current');
  });

  it('lets a person go back to a finished step, never ahead to one that has not happened', () => {
    const picked: number[] = [];
    const tree = StepBar({
      steps: STEPS,
      current: 2,
      selected: 0,
      onSelect: (index) => picked.push(index),
      strings: EN,
    });
    const found = buttons(tree);
    expect(found).toHaveLength(3);
    expect(found.map((button) => button.props['aria-pressed'])).toEqual([true, false, false]);
    for (const button of found) click(button);
    expect(picked).toEqual([0, 1, 2]);
    const html = renderToStaticMarkup(tree);
    expect(html.match(/data-shown=""/gu)).toHaveLength(1);
    expect(html).toMatch(/<li data-state="done" data-shown=""/u);
  });

  it('draws a label as text, and takes the host its own classes', () => {
    const html = renderToStaticMarkup(
      <StepBar
        steps={['<b>x</b>']}
        current={0}
        strings={EN}
        classNames={{ root: 'r', step: 's', marker: 'm' }}
      />,
    );
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toMatch(
      /<ol aria-label="Progress" class="r"><li aria-current="step"[^>]*class="s"><span aria-hidden="true" class="m">1/u,
    );
  });
});

describe('PlanChecklist (#2567)', () => {
  it('ticks the done items and says so, under the default heading', () => {
    const html = renderToStaticMarkup(
      <PlanChecklist
        items={[
          { label: 'Read the plant files', done: true },
          { label: 'Calculate the yield', done: false },
        ]}
        strings={EN}
      />,
    );
    expect(html).toMatch(
      /^<section aria-label="Plan" class="aw-plan"><p class="aw-plan-heading">Plan<\/p>/u,
    );
    expect(texts(html, 'li')).toEqual(['✓Read the plant files(done)', 'Calculate the yield']);
    expect(html.match(/data-done=""/gu)).toHaveLength(1);
  });

  it('takes the app its own heading', () => {
    const html = renderToStaticMarkup(
      <PlanChecklist heading="今月の手順" items={[]} strings={JA} />,
    );
    expect(html).toContain('aria-label="今月の手順"');
    expect(texts(html, 'p')).toEqual(['今月の手順']);
  });
});

const OPTIONS: readonly DecisionOption[] = [
  {
    id: 'thousands',
    label: 'Read as thousands',
    detail: 'Yield 97.1%, like the other plants',
    evidence: <SourceTag source="plant-d.xlsx › B3" strings={EN} />,
    answer: 'Read the input column as thousands of pieces.',
  },
  { id: 'pieces', label: 'Read as pieces', answer: 'Read the input column as pieces.' },
];

function card(props: Partial<DecisionCardProps> = {}): ReactNode {
  return DecisionCard({
    question: 'How should I read Plant D’s input column?',
    options: OPTIONS,
    pending: false,
    onChoose: () => undefined,
    ...props,
  });
}

describe('DecisionCard (#2567)', () => {
  it('names the group after the question and gives each option its button, detail and evidence', () => {
    const html = renderToStaticMarkup(card({ context: <p>The unit note says 千個.</p> }));
    expect(html).toMatch(
      /^<div role="group" aria-label="How should I read Plant D’s input column\?" class="aw-decision">/u,
    );
    expect(texts(html, 'button')).toEqual(['Read as thousands', 'Read as pieces']);
    expect(html).toContain(
      '<div class="aw-decision-context"><p>The unit note says 千個.</p></div>',
    );
    expect(html).toContain('<p class="aw-decision-detail">Yield 97.1%, like the other plants</p>');
    expect(html).toContain(
      '<div class="aw-decision-evidence"><span class="aw-source"><span class="aw-visually-hidden">Source: plant-d.xlsx › B3</span><span aria-hidden="true">plant-d.xlsx › B3</span></span></div>',
    );
    expect(html.match(/<p class="aw-decision-detail">/gu)).toHaveLength(1);
    expect(html).not.toContain('disabled');
    expect(html).not.toContain('aria-pressed');
  });

  it('hands the picked option, answer included, to onChoose', () => {
    const chosen: DecisionOption[] = [];
    const found = buttons(card({ onChoose: (option) => chosen.push(option) }));
    click(found[1] as ReactElement<Record<string, unknown>>);
    expect(chosen.map((option) => option.answer)).toEqual(['Read the input column as pieces.']);
  });

  it('disables every option while pending, and keeps the chosen one marked once answered', () => {
    expect(buttons(card({ pending: true })).map((button) => button.props['disabled'])).toEqual([
      true,
      true,
    ]);
    const answered = card({ chosen: 'thousands' });
    expect(buttons(answered).map((button) => button.props['disabled'])).toEqual([true, true]);
    expect(buttons(answered).map((button) => button.props['aria-pressed'])).toEqual([true, false]);
    expect(renderToStaticMarkup(answered).match(/data-chosen=""/gu)).toHaveLength(1);
  });

  it('draws the agent’s words as text', () => {
    const html = renderToStaticMarkup(
      card({
        question: '<img src=x onerror=alert(1)>',
        options: [{ id: 'a', label: '<script>', answer: 'a' }],
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
  });
});

describe('SourceTag (#2567)', () => {
  it('is text without a link, and a new-tab link with one; both name the source for a screen reader', () => {
    expect(renderToStaticMarkup(<SourceTag source="yield.py" detail="v3" strings={JA} />)).toBe(
      '<span title="v3" class="aw-source"><span class="aw-visually-hidden">出典: yield.py</span><span aria-hidden="true">yield.py</span></span>',
    );
    expect(
      renderToStaticMarkup(
        <SourceTag source="yield.py" href="/files/yield.py" strings={EN} className="mine" />,
      ),
    ).toBe(
      '<a href="/files/yield.py" rel="noreferrer" target="_blank" class="mine"><span class="aw-visually-hidden">Source: yield.py</span><span aria-hidden="true">yield.py</span></a>',
    );
  });

  it('links only to http and https, since a source often comes from the agent', () => {
    expect(sourceHref('https://example.com/a')).toBe('https://example.com/a');
    expect(sourceHref('http://example.com/a')).toBe('http://example.com/a');
    expect(sourceHref('files/a.xlsx')).toBe('files/a.xlsx');
    expect(sourceHref('javascript:alert(1)')).toBeUndefined();
    expect(sourceHref(' JavaScript:alert(1)')).toBeUndefined();
    expect(sourceHref('data:text/html,x')).toBeUndefined();
    expect(sourceHref('http://[')).toBeUndefined();
    const html = renderToStaticMarkup(
      <SourceTag source="x" href="javascript:alert(1)" strings={EN} />,
    );
    expect(html).not.toContain('<a');
    expect(html).not.toContain('javascript');
  });
});
