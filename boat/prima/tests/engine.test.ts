import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { globalDir } from '../../../src/global-config.ts';
import { EngineServer, engineFrom } from '../src/engine.ts';

let home = '';
let homedir: ReturnType<typeof spyOn>;
let server: ReturnType<typeof Bun.serve> | null = null;

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'prima-engine-'));
  homedir = spyOn(os, 'homedir').mockReturnValue(home);
  if (!globalDir().startsWith(home)) throw new Error('global dir is not isolated, refusing to write');
  process.env.PRIMA_CLI_ENGINE = '';
});

afterEach(() => {
  server?.stop(true);
  server = null;
  homedir.mockRestore();
  rmSync(home, { recursive: true, force: true });
});

function fakeEngine(): string {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => (new URL(request.url).pathname === '/json/version' ? Response.json({ Browser: 'Moli/1.0' }) : new Response('ok')),
  });
  return `http://127.0.0.1:${server.port}`;
}

function stateOf(server_: EngineServer, endpoint: string) {
  mkdirSync(server_.dir, { recursive: true });
  writeFileSync(path.join(server_.dir, 'state.json'), JSON.stringify({ pid: process.pid, endpoint }), 'utf8');
}

describe('engineFrom', () => {
  it('takes --engine, then PRIMA_CLI_ENGINE, then playwright', () => {
    expect(engineFrom({})).toBe('playwright');
    process.env.PRIMA_CLI_ENGINE = 'lightpanda';
    expect(engineFrom({})).toBe('lightpanda');
    expect(engineFrom({ engine: 'moli' })).toBe('moli');
  });

  it('refuses an unknown engine and names the ones there are', () => {
    expect(() => engineFrom({ engine: 'netscape' })).toThrow('Unknown engine "netscape". Use one of: playwright, moli, lightpanda');
  });
});

describe('EngineServer', () => {
  it('keeps one server per working directory, session and engine', () => {
    const work = path.join(home, 'app');
    expect(new EngineServer('moli', work, 'default').dir).toBe(new EngineServer('moli', work, 'default').dir);
    expect(new EngineServer('moli', work, 'other').dir).not.toBe(new EngineServer('moli', work, 'default').dir);
    expect(new EngineServer('lightpanda', work, 'default').dir).not.toBe(new EngineServer('moli', work, 'default').dir);
    expect(new EngineServer('moli', path.join(home, 'other'), 'default').dir).not.toBe(new EngineServer('moli', work, 'default').dir);
    expect(existsSync(new EngineServer('moli', work, 'default').dir)).toBe(false);
  });

  it('uses the endpoint it is given when a server answers there, and says so when none does', async () => {
    const alive = fakeEngine();
    const server_ = new EngineServer('moli', path.join(home, 'app'));

    expect(await server_.endpoint(alive)).toBe(alive);
    expect(existsSync(server_.dir)).toBe(false);
    await expect(server_.endpoint('http://127.0.0.1:9')).rejects.toThrow('No moli server answers at http://127.0.0.1:9');
  });

  it('reuses the running server of the directory without asking for settings, and forgets one that no longer answers', async () => {
    const alive = fakeEngine();
    const server_ = new EngineServer('moli', path.join(home, 'app'));
    stateOf(server_, alive);
    let asked = 0;

    expect(
      await server_.endpoint(undefined, () => {
        asked++;
        return {};
      })
    ).toBe(alive);
    expect(asked).toBe(0);
    expect(readFileSync(path.join(server_.dir, 'state.json'), 'utf8')).toContain(alive);

    stateOf(server_, 'http://127.0.0.1:9');
    expect(await server_.running()).toBeNull();
    expect(existsSync(server_.dir)).toBe(false);
  });

  it('asks a server to end by removing its state, and claims nothing when there is none', async () => {
    const server_ = new EngineServer('moli', path.join(home, 'app'));
    expect(await server_.stop()).toBe(false);

    stateOf(server_, 'http://127.0.0.1:9');
    expect(await server_.stop()).toBe(true);
    expect(existsSync(server_.dir)).toBe(false);
  });
});
