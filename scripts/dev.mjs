#!/usr/bin/env node
// `npm run dev`: the server (tsx watch) and the web dev server (Vite) side by side, on macOS, Linux and Windows.
// (A `cmd1 & cmd2` npm script runs them one after the other under cmd.exe, so Windows never reached the second one.)
// When one of them stops, or on Ctrl+C, the other is stopped too and the exit code of the first one is kept.
import { spawn, spawnSync } from 'node:child_process';

const WORKSPACES = ['@ai-office/server', '@ai-office/web'];
const isWindows = process.platform === 'win32';

/** Starts `npm run dev` in a workspace. Through npm's own JS entry point when npm gave it, so no shell is needed. */
function startWorkspace(workspace) {
  const npmCli = process.env.npm_execpath;
  const options = { stdio: 'inherit', env: process.env };
  if (npmCli !== undefined && /\.[cm]?js$/i.test(npmCli))
    return spawn(process.execPath, [npmCli, 'run', 'dev', '-w', workspace], options);
  // Fixed text only: npm on Windows is npm.cmd, which needs a shell to start.
  return spawn(`npm run dev -w ${workspace}`, { ...options, shell: true });
}

/** Stops a child and, on Windows, the processes it started (npm, tsx, vite and their node). */
function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

const children = WORKSPACES.map(startWorkspace);
let stopping = false;
/** Ctrl+C reaches the children too, and they exit with an error code; stopping on purpose still ends with 0. */
let interrupted = false;

function stopAll(code) {
  if (!stopping) {
    stopping = true;
    process.exitCode = code;
    for (const child of children) stop(child);
  }
  if (interrupted) process.exitCode = 0;
}

function interrupt() {
  interrupted = true;
  stopAll(0);
}

for (const child of children) {
  child.once('error', (error) => {
    process.stderr.write(`Could not start the dev server: ${error.message}\n`);
    stopAll(1);
  });
  child.once('exit', (code, signal) => stopAll(code ?? (signal === null ? 0 : 1)));
}
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
