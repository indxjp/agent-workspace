import { once } from 'node:events';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill();
});

describe('deterministic E2E MCP fixture', () => {
  it('supports initialize, tools/list, and echo calls', async () => {
    const port = 24_319;
    const child = spawn(process.execPath, ['tests/e2e/mcp-fixture.mjs'], {
      env: { ...process.env, E2E_MCP_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    if (child.stdout === null) throw new Error('fixture stdout pipe was not created');
    await once(child.stdout, 'data');
    const url = `http://127.0.0.1:${String(port)}/mcp`;
    const initialize = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(initialize.status).toBe(200);
    expect(initialize.headers.get('mcp-session-id')).toBeTruthy();
    const listed = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    await expect(listed.json()).resolves.toMatchObject({ result: { tools: [{ name: 'echo' }] } });
    const called = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'echo', arguments: { text: 'violet-orchid-731' } },
      }),
    });
    await expect(called.json()).resolves.toMatchObject({
      result: { content: [{ type: 'text', text: 'violet-orchid-731' }] },
    });
  });

  it('serves HTTPS with the certificate scripts/ci/e2e-mcp-tls.sh makes (#2543)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'e2e-mcp-tls-'));
    try {
      execFileSync('bash', ['scripts/ci/e2e-mcp-tls.sh', dir], { stdio: 'ignore' });
      const port = 24_320;
      const child = spawn(process.execPath, ['tests/e2e/mcp-fixture.mjs'], {
        env: {
          ...process.env,
          E2E_MCP_PORT: String(port),
          E2E_MCP_TLS_CERT: path.join(dir, 'fixture.pem'),
          E2E_MCP_TLS_KEY: path.join(dir, 'fixture.key'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.push(child);
      if (child.stdout === null) throw new Error('fixture stdout pipe was not created');
      const [line] = (await once(child.stdout, 'data')) as [Buffer];
      expect(String(line)).toContain(`https://127.0.0.1:${String(port)}/mcp`);
      const ca = readFileSync(path.join(dir, 'ca.pem'));
      // Trusted only through the test CA, under the name the Compose network gives the fixture.
      const status = await new Promise<number | undefined>((resolve, reject) => {
        request(
          { host: '127.0.0.1', port, path: '/healthz', servername: 'localhost', ca },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        )
          .on('error', reject)
          .end();
      });
      expect(status).toBe(200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
