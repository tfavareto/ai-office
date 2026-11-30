import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { UnquotableError } from './command';
import { WINDOWS_LAUNCHER_FILE, buildWindowsLauncherScript } from './windows-launcher';

// A stand-in for Claude Code's npm entry point: it records what it was started with.
const FAKE_CLAUDE = `
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.AI_OFFICE_TEST_OUT, JSON.stringify({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  configDir: process.env.CLAUDE_CONFIG_DIR ?? null,
}));
`;

const created: string[] = [];

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Run {
  status: number | null;
  stdout: string;
  workDirLeft: boolean;
  seen: { argv: string[]; cwd: string; configDir: string | null } | undefined;
}

/** Writes the launcher like the hire service does and runs it with this node, as the new console window would. */
function runLauncher(options: {
  projectPath?: string;
  configDir?: string;
  prompt?: string;
  instructions?: string;
}): Run {
  const tools = tempDir('ai-office-test-tools-');
  const project = options.projectPath ?? tempDir('ai-office-test-project-');
  const workDir = tempDir('ai-office-hire-');
  const out = join(tools, 'seen.json');
  const claudePath = join(tools, 'cli.js');
  writeFileSync(claudePath, FAKE_CLAUDE);
  const script = buildWindowsLauncherScript({
    projectPath: project,
    claudePath,
    configDir: options.configDir,
    prompt: options.prompt,
    instructions: options.instructions,
    model: 'sonnet',
    permissionMode: 'plan',
    locale: 'en',
    workDir,
  });
  const scriptPath = join(workDir, WINDOWS_LAUNCHER_FILE);
  writeFileSync(scriptPath, script);
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: tools,
    env: { ...process.env, AI_OFFICE_TEST_OUT: out, CLAUDE_CONFIG_DIR: '/somewhere/else' },
    input: '\n',
    encoding: 'utf8',
    timeout: 20_000,
  });
  return {
    status: result.status,
    stdout: result.stdout,
    workDirLeft: existsSync(workDir),
    seen: existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as Run['seen']) : undefined,
  };
}

describe('buildWindowsLauncherScript', () => {
  test('embeds every value as JSON, so quotes, newlines and shell characters stay plain text', () => {
    const script = buildWindowsLauncherScript({
      projectPath: 'C:\\Users\\ana\\R&D "x"',
      claudePath: 'C:\\Users\\ana\\.local\\bin\\claude.exe',
      prompt: "it's `$(rm -rf /)` & %PATH%\nnext line",
      locale: 'pt-BR',
      workDir: 'C:\\Temp\\ai-office-hire-1',
    });

    expect(script).toContain(JSON.stringify("it's `$(rm -rf /)` & %PATH%\nnext line"));
    expect(script).toContain(JSON.stringify('C:\\Users\\ana\\R&D "x"'));
  });

  test('refuses a NUL byte', () => {
    expect(() =>
      buildWindowsLauncherScript({
        projectPath: 'C:\\x',
        claudePath: 'C:\\c.exe',
        prompt: 'a\0b',
        locale: 'en',
        workDir: 'C:\\t',
      }),
    ).toThrow(UnquotableError);
  });
});

describe('the generated launcher', () => {
  test('deletes its folder, enters the project and runs Claude Code with the arguments as an array', () => {
    const project = tempDir('ai-office-test-project with space & more-');
    const prompt = 'Fix the "login" bug; then run `npm test` & report %USERNAME%';

    const run = runLauncher({ projectPath: project, prompt, instructions: 'Your role here is QA.' });

    expect(run.status).toBe(0);
    expect(run.workDirLeft).toBe(false);
    expect(run.seen?.cwd).toBe(project);
    expect(run.seen?.argv).toEqual([
      '--model',
      'sonnet',
      '--permission-mode',
      'plan',
      '--append-system-prompt',
      'Your role here is QA.',
      prompt,
    ]);
  });

  test('clears CLAUDE_CONFIG_DIR for the default account and sets it for another one', () => {
    expect(runLauncher({}).seen?.configDir).toBeNull();
    expect(runLauncher({ configDir: '/home/ana/.claude-work' }).seen?.configDir).toBe('/home/ana/.claude-work');
  });

  test('says the folder is gone and waits for Enter instead of running anything', () => {
    const run = runLauncher({ projectPath: join(tmpdir(), 'ai-office-test-missing-folder') });

    expect(run.status).toBe(1);
    expect(run.seen).toBeUndefined();
    expect(run.stdout).toContain('the project folder no longer exists');
    expect(run.stdout).toContain('Press Enter');
  });
});
