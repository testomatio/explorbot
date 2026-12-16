import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { EngineProcess, engineAlive, freePort } from '../../src/browser-engines/engine-process.ts';

describe('EngineProcess', () => {
  const dir = mkdtempSync(join(tmpdir(), 'explorbot-engine-'));
  const argvFile = join(dir, 'argv.json');
  let engine: EngineProcess | null = null;

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  afterEach(async () => {
    await engine?.stop();
    engine = null;
  });

  it('spawns the engine with its serve arguments and resolves its endpoint', async () => {
    const port = await freePort();
    const endpoint = `http://127.0.0.1:${port}`;
    engine = fakeEngine(port, argvFile);

    expect(await engine.endpoint()).toBe(endpoint);

    const argv: string[] = JSON.parse(readFileSync(argvFile, 'utf8'));
    expect(argv.slice(1)).toEqual(['serve', '--lazy', '--host', '127.0.0.1', '--port', String(port)]);
    expect(await engineAlive(endpoint)).toBe(true);
  });

  it('throws when the child exits before serving', async () => {
    engine = new EngineProcess([process.execPath, '-e', 'process.exit(3)'], 'http://127.0.0.1:1');

    await expect(engine.endpoint()).rejects.toThrow(/exited with code 3/);
  });

  it('respawns when the child has exited', async () => {
    const port = await freePort();
    const endpoint = `http://127.0.0.1:${port}`;
    engine = fakeEngine(port, argvFile);
    expect(await engine.endpoint()).toBe(endpoint);

    await fetch(`${endpoint}/die`).catch(() => {});
    await Bun.sleep(300);
    expect(await engineAlive(endpoint)).toBe(false);

    expect(await engine.endpoint()).toBe(endpoint);
    expect(await engineAlive(endpoint)).toBe(true);
  });

  it('stop kills the engine process', async () => {
    const port = await freePort();
    const endpoint = `http://127.0.0.1:${port}`;
    engine = fakeEngine(port, argvFile);
    await engine.endpoint();

    await engine.stop();

    expect(await engineAlive(endpoint)).toBe(false);
  });
});

function fakeEngine(port: number, argvFile: string): EngineProcess {
  const code = `
const argvFile = ${JSON.stringify(argvFile)};
await Bun.write(argvFile, JSON.stringify(process.argv));
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
Bun.serve({
  port,
  fetch(request) {
    if (new URL(request.url).pathname === '/die') process.exit(1);
    return new Response('{}');
  },
});`;
  return new EngineProcess([process.execPath, '-e', code, 'serve', '--lazy', '--host', '127.0.0.1', '--port', String(port)], `http://127.0.0.1:${port}`);
}
