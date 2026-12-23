import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CdpEngine } from '../../../src/browser-engines/cdp-engine.ts';
import { MoliSession } from '../src/moli-session.ts';

let dir: string;
let server: ReturnType<typeof Bun.serve>;
let child: ChildProcess | null;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'prima-moli-'));
  server = Bun.serve({ port: 0, fetch: () => new Response('{}') });
  child = null;
});

afterEach(() => {
  server.stop(true);
  child?.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true });
});

describe('MoliSession.open', () => {
  test('stops the server and records nothing when the page cannot be opened', async () => {
    const engine = fakeEngine(startProcess());

    await expect(new MoliSession('default', dir).open(engine, { url: 'http://localhost:1', workspaceDir: '/work' })).rejects.toThrow();
    expect(await exited(child!)).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
  });

  test('reports why the page did not open even when the server is already gone', async () => {
    const pid = startProcess();
    child!.kill('SIGKILL');
    await exited(child!);

    const failure = await new MoliSession('default', dir).open(fakeEngine(pid), { workspaceDir: '/work' }).catch((error: Error) => error);
    expect(String(failure)).not.toContain('ESRCH');
  });

  test('keeps the profile of a session and leaves it out of a clean one', async () => {
    const asked: string[][][] = [];
    const engine = fakeEngine(undefined, asked);

    await new MoliSession('default', dir).open(engine, { profile: '/profiles/shop-moli', workspaceDir: '/work' }).catch(() => {});
    await new MoliSession('default', dir).open(engine, { workspaceDir: '/work' }).catch(() => {});
    expect(asked[0]).toContainEqual(['--profile-dir', '/profiles/shop-moli']);
    expect(asked[1].flat()).not.toContain('--profile-dir');
  });
});

describe('MoliSession.close', () => {
  test('reports nothing to close when no session is recorded', async () => {
    expect(await new MoliSession('default', dir).close()).toBe(false);
  });

  test('forgets a session whose server is gone', async () => {
    const file = record({ endpoint: 'http://127.0.0.1:1', pid: 1 });

    expect(await new MoliSession('default', dir).close()).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  test('leaves a server running that prima did not start', async () => {
    const file = record({ endpoint: endpoint() });

    expect(await new MoliSession('default', dir).close()).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect((await fetch(endpoint())).ok).toBe(true);
  });

  test('ends a server that no longer answers over CDP', async () => {
    record({ endpoint: endpoint(), pid: startProcess() });

    expect(await new MoliSession('default', dir).close()).toBe(true);
    expect(await exited(child!)).toBe(true);
  }, 20_000);

  test('closes only the session it is named after', async () => {
    const file = record({ endpoint: endpoint() });

    expect(await new MoliSession('admin', dir).close()).toBe(false);
    expect(existsSync(file)).toBe(true);
  });
});

function endpoint(): string {
  return `http://127.0.0.1:${server.port}`;
}

function record(session: Record<string, unknown>): string {
  const file = path.join(dir, 'default.json');
  writeFileSync(file, JSON.stringify({ title: 'default', engine: 'moli', ...session }));
  return file;
}

function startProcess(): number {
  child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  return child.pid!;
}

function fakeEngine(pid?: number, asked: string[][][] = []): CdpEngine {
  const serveDetached = async (args: string[][]) => {
    asked.push(args);
    return { endpoint: endpoint(), pid };
  };
  return { name: 'moli', serveDetached } as any;
}

async function exited(proc: ChildProcess): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null || proc.signalCode !== null) return true;
    await Bun.sleep(20);
  }
  return false;
}
