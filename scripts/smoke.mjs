#!/usr/bin/env node
// `npm run smoke`: starts the built server the way `npm start` does, on a free port with a throwaway state folder,
// and checks that it answers /api/health and serves the office page. Run after `npm run build`; CI runs it on Linux,
// macOS and Windows. Exits 0 when everything answered, 1 otherwise (with the server log).
/* global fetch, AbortSignal */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = join(ROOT, 'packages', 'server', 'dist', 'index.js');
const START_TIMEOUT_MS = 30_000;
const POLL_MS = 250;

/** A port nothing listens on right now. */
function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

async function get(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return { status: response.status, body: await response.text() };
  } catch {
    return undefined;
  }
}

async function waitForHealth(base) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const health = await get(`${base}/api/health`);
    if (health?.status === 200) return health.body;
    await sleep(POLL_MS);
  }
  return undefined;
}

async function main() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const stateDir = mkdtempSync(join(tmpdir(), 'ai-office-smoke-state-'));
  const claudeDir = mkdtempSync(join(tmpdir(), 'ai-office-smoke-claude-'));
  let log = '';
  const server = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      AI_OFFICE_PORT: String(port),
      AI_OFFICE_STATE_DIR: stateDir,
      AI_OFFICE_CLAUDE_DIRS: claudeDir,
      AI_OFFICE_CODEX: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => (log += chunk));
  server.stderr.on('data', (chunk) => (log += chunk));
  const problems = [];
  try {
    const health = await waitForHealth(base);
    if (health === undefined) problems.push(`/api/health did not answer 200 within ${START_TIMEOUT_MS / 1000} s`);
    else if (JSON.parse(health).ok !== true) problems.push(`/api/health answered ${health}`);
    const page = await get(`${base}/`);
    if (page?.status !== 200 || !/<html/i.test(page.body) || !/<script/i.test(page.body))
      problems.push(`the office page did not load (status ${page?.status ?? 'none'})`);
  } finally {
    // Wait for the server to exit: Windows cannot delete files a running process still holds.
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((done) => server.once('exit', done));
      server.kill();
      await exited;
    }
    for (const dir of [stateDir, claudeDir]) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (problems.length > 0) {
    process.stderr.write(
      `Smoke test failed on ${process.platform}:\n- ${problems.join('\n- ')}\n\nServer log:\n${log}\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Smoke test passed on ${process.platform}: ${base}/api/health and the office page answered.\n`);
}

await main();
