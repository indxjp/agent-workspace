import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * The yield report's Agent on data cell is a declared gap (benchmark.ts): its chat is a surface
 * chat, whose runs act as the agent's owner rather than the visitor, so the reporter reads the
 * synthetic plant-readings skill and the app keeps no records an agent could act on. This test
 * keeps that true: it fails when `app.config.ts` declares a resource or a recipe, or the agent is
 * given the app's tools, and the gap must then become a real Agent on data test.
 */
test('the app keeps no data of its own, and the reporter has no tools on it', () => {
  const config = readFileSync(new URL('../app.config.ts', import.meta.url), 'utf8');
  assert.match(config, /resources:\s*\[\s*\]/u);
  assert.match(config, /recipes:\s*\[\s*\]/u);
  const agent = readFileSync(new URL('../agents/assistant.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(agent, /\bmcp\(/u);
  assert.doesNotMatch(agent, /\btools\s*:/u);
});
