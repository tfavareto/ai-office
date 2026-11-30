// Finds the `claude` executable the way the plugin installer does: the PATH first, then where the native installer
// puts the CLI (often missing from the PATH of programs started outside a shell). On Windows the native install is
// `claude.exe`; an npm install is a `claude.cmd` shim, which cannot be started without a shell, so its JavaScript
// entry point is returned instead (the launcher runs it with node).
import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join, win32 } from 'node:path';

/** Home-relative locations of the native installer's `claude`, in order of preference. */
const FALLBACKS = ['.local/bin/claude', '.claude/local/claude'] as const;
const WINDOWS_FALLBACKS = ['.local\\bin\\claude.exe', '.claude\\local\\claude.exe'] as const;
/** Where npm keeps Claude Code, relative to the folder of its `.cmd` shim, and what the package may start: a JS entry
 * point (older packages) or a native binary (newer ones). */
const NPM_PACKAGE = 'node_modules\\@anthropic-ai\\claude-code';
const NPM_ENTRIES = ['cli.js', 'bin\\claude.exe', 'claude.exe'] as const;

export type IsExecutable = (path: string) => boolean;

export const isExecutableFile: IsExecutable = (path) => {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export interface ClaudeLookup {
  env: NodeJS.ProcessEnv;
  home: string;
  /** This system by default. */
  platform?: NodeJS.Platform;
  isExecutable?: IsExecutable;
}

/** Absolute PATH entries (a relative one would pick up a `claude` from whatever folder is current). */
function pathDirs(value: string | undefined, separator: string, absolute: (dir: string) => boolean): string[] {
  return (value ?? '').split(separator).filter((dir) => dir !== '' && absolute(dir));
}

function resolveOnWindows({ env, home, isExecutable = isExecutableFile }: ClaudeLookup): string | undefined {
  const dirs = pathDirs(env.PATH ?? env.Path, ';', win32.isAbsolute);
  if (env.APPDATA !== undefined && env.APPDATA !== '') dirs.push(win32.join(env.APPDATA, 'npm'));
  for (const dir of dirs) {
    const exe = win32.join(dir, 'claude.exe');
    if (isExecutable(exe)) return exe;
    if (!isExecutable(win32.join(dir, 'claude.cmd'))) continue;
    const entry = NPM_ENTRIES.map((name) => win32.join(dir, NPM_PACKAGE, name)).find((path) => isExecutable(path));
    if (entry !== undefined) return entry;
  }
  return WINDOWS_FALLBACKS.map((relative) => win32.join(home, relative)).find((candidate) => isExecutable(candidate));
}

/** Absolute path of an executable `claude` (or, for an npm install on Windows, of its entry point), or undefined. */
export function resolveClaudeExecutable(lookup: ClaudeLookup): string | undefined {
  if ((lookup.platform ?? process.platform) === 'win32') return resolveOnWindows(lookup);
  const { env, home, isExecutable = isExecutableFile } = lookup;
  const onPath = pathDirs(env.PATH, delimiter, isAbsolute)
    .map((dir) => join(dir, 'claude'))
    .find((candidate) => isExecutable(candidate));
  if (onPath !== undefined) return onPath;
  return FALLBACKS.map((relative) => join(home, relative)).find((candidate) => isExecutable(candidate));
}
