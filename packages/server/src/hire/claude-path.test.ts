import { describe, expect, test } from 'vitest';
import { resolveClaudeExecutable } from './claude-path';

const HOME = '/home/ana';
const executables =
  (...paths: string[]) =>
  (path: string): boolean =>
    paths.includes(path);

describe('resolveClaudeExecutable', () => {
  test('prefers the first claude on the PATH', () => {
    const found = resolveClaudeExecutable({
      env: { PATH: '/usr/local/bin:/opt/bin' },
      home: HOME,
      platform: 'linux',
      isExecutable: executables('/opt/bin/claude', '/usr/local/bin/claude', `${HOME}/.local/bin/claude`),
    });

    expect(found).toBe('/usr/local/bin/claude');
  });

  test('falls back to where the native installer puts the CLI, in order', () => {
    expect(
      resolveClaudeExecutable({
        env: { PATH: '/usr/bin' },
        home: HOME,
        platform: 'linux',
        isExecutable: executables(`${HOME}/.local/bin/claude`, `${HOME}/.claude/local/claude`),
      }),
    ).toBe(`${HOME}/.local/bin/claude`);
    expect(
      resolveClaudeExecutable({
        env: { PATH: '/usr/bin' },
        home: HOME,
        platform: 'linux',
        isExecutable: executables(`${HOME}/.claude/local/claude`),
      }),
    ).toBe(`${HOME}/.claude/local/claude`);
  });

  test('returns undefined when there is none', () => {
    expect(
      resolveClaudeExecutable({
        env: { PATH: '/usr/bin' },
        home: HOME,
        platform: 'linux',
        isExecutable: executables(),
      }),
    ).toBeUndefined();
    expect(
      resolveClaudeExecutable({ env: {}, home: HOME, platform: 'linux', isExecutable: executables() }),
    ).toBeUndefined();
  });

  test('ignores relative PATH entries, so a claude in the current folder is never picked up', () => {
    const found = resolveClaudeExecutable({
      env: { PATH: '.:bin::/usr/bin' },
      home: HOME,
      platform: 'linux',
      isExecutable: executables('./claude', 'bin/claude', '/claude'),
    });

    expect(found).toBeUndefined();
  });
});

describe('resolveClaudeExecutable on Windows', () => {
  const WIN_HOME = 'C:\\Users\\ana';
  const lookup = (env: NodeJS.ProcessEnv, ...paths: string[]) =>
    resolveClaudeExecutable({ env, home: WIN_HOME, platform: 'win32', isExecutable: executables(...paths) });

  test('finds claude.exe on the PATH (separated by semicolons, named Path or PATH)', () => {
    expect(lookup({ Path: 'C:\\Windows;C:\\Tools' }, 'C:\\Tools\\claude.exe')).toBe('C:\\Tools\\claude.exe');
    expect(lookup({ PATH: 'C:\\Tools' }, 'C:\\Tools\\claude.exe')).toBe('C:\\Tools\\claude.exe');
  });

  test('turns an npm claude.cmd shim into the entry point node can run', () => {
    const npm = 'C:\\Users\\ana\\AppData\\Roaming\\npm';
    const entry = `${npm}\\node_modules\\@anthropic-ai\\claude-code\\cli.js`;

    expect(lookup({ Path: npm }, `${npm}\\claude.cmd`, entry)).toBe(entry);
    expect(lookup({ Path: '', APPDATA: 'C:\\Users\\ana\\AppData\\Roaming' }, `${npm}\\claude.cmd`, entry)).toBe(entry);
    expect(lookup({ Path: npm }, `${npm}\\claude.cmd`)).toBeUndefined();
    // Newer npm packages ship a native binary instead of cli.js.
    const binary = `${npm}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    expect(lookup({ Path: npm }, `${npm}\\claude.cmd`, binary)).toBe(binary);
  });

  test('falls back to where the native installer puts claude.exe', () => {
    expect(lookup({ Path: 'C:\\Windows' }, `${WIN_HOME}\\.local\\bin\\claude.exe`)).toBe(
      `${WIN_HOME}\\.local\\bin\\claude.exe`,
    );
  });

  test('ignores relative PATH entries', () => {
    expect(lookup({ Path: '.;bin' }, '.\\claude.exe', 'bin\\claude.exe')).toBeUndefined();
  });
});
