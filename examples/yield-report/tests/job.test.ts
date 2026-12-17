import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chosenOption, jobOf, latestJob, withoutJob } from '../app/chat/job.ts';

const job = {
  steps: ['Read the readings', 'Check the units', 'Calculate', 'Report'],
  current: 1,
  plan: [{ label: 'Read the four plant sheets', done: true }],
  question: {
    text: "How should I read Plant D's input column?",
    options: [
      { id: 'thousands', label: 'As thousands', source: 'plant-d.xlsx', answer: 'Thousands.' },
      { id: 'pieces', label: 'As pieces', answer: 'Pieces.' },
    ],
  },
  figures: [],
};
const answer = (value: unknown): string =>
  `Plant D's sheet changed.\n\n\`\`\`job\n${JSON.stringify(value)}\n\`\`\``;

test('reads the job an answer ends with, and leaves it out of the prose', () => {
  const read = jobOf(answer(job));
  assert.equal(read?.current, 1);
  assert.deepEqual(read?.steps, job.steps);
  assert.equal(read?.question?.options[0]?.source, 'plant-d.xlsx');
  assert.equal(read?.question?.options[1]?.source, undefined);
  assert.equal(withoutJob(answer(job)), "Plant D's sheet changed.");
});

test('a finished job has no question and names where each figure comes from', () => {
  const done = {
    ...job,
    current: 4,
    question: null,
    figures: [{ label: 'Plant D', value: '97.1%', source: 'plant-d.xlsx' }],
  };
  assert.equal(jobOf(answer(done))?.question, null);
  assert.equal(jobOf(answer(done))?.figures[0]?.source, 'plant-d.xlsx');
});

test('an answer with no job, or a job that breaks its shape, draws nothing', () => {
  assert.equal(jobOf('No block here.'), null);
  assert.equal(jobOf('```job\nnot json\n```'), null);
  for (const broken of [
    { ...job, steps: [] },
    { ...job, current: 5 },
    { ...job, current: -1 },
    { ...job, current: 1.5 },
    { ...job, plan: [{ label: 'x' }] },
    { ...job, figures: [{ label: 'Plant D', value: '97.1%' }] },
    { ...job, question: { text: 'Which?', options: [] } },
    { ...job, question: { text: 'Which?', options: [{ id: 'a', label: 'A' }] } },
    {
      ...job,
      question: { ...job.question, options: [job.question.options[0], job.question.options[0]] },
    },
    {
      ...job,
      figures: [
        { label: 'Plant D', value: '97.1%', source: 'plant-d.xlsx' },
        { label: 'Plant D', value: '96.0%', source: 'plant-d.xlsx' },
      ],
    },
  ]) {
    assert.equal(jobOf(answer(broken)), null, JSON.stringify(broken));
  }
});

test('two job blocks: the last one counts, and neither shows in the prose', () => {
  const text = `${answer({ ...job, current: 0 })}\n\nThen:\n\n\`\`\`job\r\n${JSON.stringify(job)}\n\`\`\``;
  assert.equal(jobOf(text)?.current, 1);
  assert.equal(withoutJob(text).includes('"steps"'), false);
});

const asked = { id: 'a1', role: 'assistant' as const, text: answer(job) };
const opening = { id: 'u1', role: 'user' as const, text: 'Make the October yield report' };

test("the page draws the latest answer's job, and the reply picks its option", () => {
  const waiting = latestJob([opening, asked]);
  assert.equal(waiting?.id, 'a1');
  assert.equal(waiting === null ? 'none' : chosenOption(waiting), undefined);
  const picked = latestJob([opening, asked, { id: 'u2', role: 'user', text: 'Thousands. ' }]);
  assert.equal(picked === null ? 'none' : chosenOption(picked), 'thousands');
  const ownWords = latestJob([opening, asked, { id: 'u2', role: 'user', text: 'Ask me later.' }]);
  assert.equal(ownWords === null ? 'none' : chosenOption(ownWords), '');
});

test('an answer without a job draws nothing, and an empty answer in progress is skipped', () => {
  const reply = { id: 'u2', role: 'user' as const, text: 'Ask me later.' };
  assert.equal(
    latestJob([opening, asked, reply, { id: 'a2', role: 'assistant', text: 'OK.' }]),
    null,
  );
  assert.equal(
    latestJob([opening, asked, reply, { id: 'a2', role: 'assistant', text: ' ' }])?.id,
    'a1',
  );
  assert.equal(latestJob([opening]), null);
});
