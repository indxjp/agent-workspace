/* global process */
/**
 * examples/yield-report's journey, run by the apps lane (`tests/apps/lane.mjs`) against the app
 * under `aw dev` with the scripted model (`model-script.json`). The lane hands over a person token,
 * which the browser holds in the app's `aw_user_token` cookie, and runs the journey once with
 * `app/theme.ts` in English and once in Japanese (`APPS_E2E_LOCALE`): the kit's parts speak that
 * language, while the scripted agent always answers in English. Locators are by role and name.
 *
 * This file imports only `@playwright/test`, so the app still reaches nothing outside itself.
 */
import { expect, test } from '@playwright/test';

/** @param {string} name */
function required(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: run these journeys with node tests/apps/lane.mjs`);
  }
  return value;
}

const APP_URL = required('APPS_E2E_APP_URL');
const PERSON_TOKEN = required('APPS_E2E_PERSON_TOKEN');
const LOCALE = required('APPS_E2E_LOCALE');

/** The kit's words the journey looks for (`surfaceStrings` in `@indx-workspace/react/locale`). */
const WORDS = {
  en: {
    // `surfaceStrings().messageLabel(agentName)`; the name is the surface's until the session opens.
    message: /^Message /u,
    send: 'Send',
    progress: 'Progress',
    plan: 'Plan',
    source: 'Source: ',
    figures: 'Figures',
  },
  ja: {
    message: /へのメッセージ$/u,
    send: '送信',
    progress: '進捗',
    plan: '計画',
    source: '出典: ',
    figures: '数値',
  },
};

/** @param {import('@playwright/test').Page} page */
async function wordsOf(page) {
  await expect(page.locator('html')).toHaveAttribute('lang', LOCALE);
  if (LOCALE !== 'en' && LOCALE !== 'ja') throw new Error(`the lane set ${LOCALE}`);
  return WORDS[LOCALE];
}

test.use({ baseURL: APP_URL });

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    { name: 'aw_user_token', value: PERSON_TOKEN, url: APP_URL, httpOnly: true, sameSite: 'Lax' },
  ]);
});

test('J1: a person asks for the report, answers the decision card and gets the sourced figures', async ({
  page,
}) => {
  await page.goto('/chat');
  const words = await wordsOf(page);

  await page.getByRole('textbox', { name: words.message }).fill('Make the October yield report');
  await page.getByRole('button', { name: words.send, exact: true }).click();

  // The agent stops on a question: the step bar is at Check the units, the card offers both readings.
  const steps = page.getByRole('list', { name: words.progress });
  await expect(steps.locator('[aria-current="step"]')).toContainText('Check the units');
  await expect(page.getByRole('region', { name: words.plan })).toContainText(
    'Read the four plant sheets',
  );
  const card = page.getByRole('group', { name: "How should I read Plant D's input column?" });
  await expect(card).toBeVisible();
  await expect(card.getByText(`${words.source}plant-d.xlsx`).first()).toBeAttached();
  // The prose shows the answer without its job block.
  await expect(page.getByText("Plant D's sheet changed its layout")).toBeVisible();
  const thread = page.locator('.yield-report-thread');
  await expect(thread).not.toContainText('"steps"');

  await card.getByRole('button', { name: /As thousands/u }).click();

  // The person's pick is sent as their message, and the agent carries on to the report.
  await expect(page.getByText("Read Plant D's input column as thousands.")).toBeVisible();
  await expect(page.getByText("October's total yield is 97.0%")).toBeVisible();
  await expect(steps.locator('[aria-current="step"]')).toHaveCount(0);
  await expect(card).toHaveCount(0);
  const figures = page.getByRole('region', { name: words.figures });
  await expect(figures.getByText('97.1%')).toBeVisible();
  await expect(figures.getByText(`${words.source}plant-d.xlsx`)).toBeAttached();
});
