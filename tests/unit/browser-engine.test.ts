import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { ALL_CAPABILITIES, createBrowserEngine, enableEngineForSession, type EngineOptions, validateEngineConfig } from '../../src/browser-engines/browser-engine.ts';
import { LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from '../../src/browser-engines/capabilities.ts';
import { type CdpEngine, engineAlive } from '../../src/browser-engines/cdp-engine.ts';
import { ConfigParser, type ExplorbotConfig } from '../../src/config.ts';
import { Stats } from '../../src/stats.ts';

const ENDPOINT = 'http://127.0.0.1:9222';

describe('browser engine', () => {
  afterEach(() => {
    enableEngineForSession({ name: undefined, endpoint: undefined });
    unsetEnv('EXPLORBOT_ENGINE');
    unsetEnv('MOLI_PATH');
    Stats.capabilities = ALL_CAPABILITIES;
  });

  it('defaults to the playwright engine with every capability', () => {
    const engine = createBrowserEngine({ playwright: {} } as ExplorbotConfig);

    expect(engine.name).toBe('playwright');
    expect(engine.cdp).toBe(false);
    expect(engine.owned).toBe(false);
    expect(engine.capabilities).toBe(ALL_CAPABILITIES);
  });

  it('connects over CDP and owns its server with the moli engine', () => {
    const engine = createBrowserEngine(config('moli'));

    expect(engine.cdp).toBe(true);
    expect(engine.owned).toBe(true);
    expect(engine.capabilities).toBe(MOLI_CAPABILITIES);
  });

  it('switches off what the lightpanda engine cannot do', () => {
    const engine = createBrowserEngine(config('lightpanda'));

    expect(engine.cdp).toBe(true);
    expect(engine.owned).toBe(true);
    expect(engine.capabilities).toBe(LIGHTPANDA_CAPABILITIES);
    expect(engine.capabilities.screenshots).toBe(false);
    expect(engine.capabilities.newContext).toBe(true);
  });

  it('attaches without owning when an endpoint is configured', () => {
    const engine = createBrowserEngine(config('moli', { endpoint: 'http://127.0.0.1:9222' }));

    expect(engine.owned).toBe(false);
  });

  it('loads the default engine and honours EXPLORBOT_ENGINE', async () => {
    const fromFile = await loadConfig();
    expect(createBrowserEngine(fromFile).name).toBe('playwright');

    process.env.EXPLORBOT_ENGINE = 'moli';
    const fromEnv = await loadConfig();
    expect(fromEnv.defaultEngine).toBe('moli');
    expect(createBrowserEngine(fromEnv).name).toBe('moli');
  });

  it('rejects an unknown EXPLORBOT_ENGINE', async () => {
    process.env.EXPLORBOT_ENGINE = 'netscape';

    await expect(loadConfig()).rejects.toThrow(/Unknown EXPLORBOT_ENGINE "netscape"/);
  });

  it('lets the session override beat the config file', () => {
    enableEngineForSession({ name: 'moli' });

    const engine = createBrowserEngine(config('playwright'));
    expect(engine.name).toBe('moli');

    enableEngineForSession({ name: undefined, endpoint: 'http://127.0.0.1:9222' });
    expect(createBrowserEngine(config('moli')).owned).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'starts the engine through its CodeceptJS helper and stops it',
    async () => {
      const dir = fakeEngineDir();
      const owned = createBrowserEngine(config('moli', { binary: join(dir, 'engine.sh') }));
      const endpoint = (await owned.resolveEndpoint())!;

      expect(await engineAlive(endpoint)).toBe(true);
      const argv: string[] = JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'));
      expect(argv.slice(2)).toEqual(['serve', '--realtime', '--host', '127.0.0.1', '--port', new URL(endpoint).port]);

      const attached = createBrowserEngine(config('moli', { endpoint }));
      expect(await attached.resolveEndpoint()).toBe(endpoint);
      await attached.stop();
      expect(await engineAlive(endpoint)).toBe(true);

      await owned.stop();
      expect(await engineAlive(endpoint)).toBe(false);
      rmSync(dir, { recursive: true, force: true });
    },
    30_000
  );

  it.skipIf(process.platform === 'win32')(
    'starts a detached server that outlives the engine, without repeating configured arguments',
    async () => {
      const dir = fakeEngineDir();
      const engine = createBrowserEngine(config('moli', { binary: join(dir, 'engine.sh'), args: ['--realtime', '--resource'] })) as CdpEngine;
      const server = await engine.serveDetached([['--resource'], ['--profile-dir', '/tmp/profile']]);
      await engine.stop();

      expect(await engineAlive(server.endpoint)).toBe(true);
      const argv: string[] = JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'));
      expect(argv.slice(2)).toEqual(['serve', '--realtime', '--resource', '--profile-dir', '/tmp/profile', '--host', '127.0.0.1', '--port', new URL(server.endpoint).port]);

      process.kill(server.pid!, 'SIGKILL');
      rmSync(dir, { recursive: true, force: true });
    },
    30_000
  );

  it('fails at once when the detached server cannot start', async () => {
    const engine = createBrowserEngine(config('moli', { binary: '/nonexistent/moli' })) as CdpEngine;

    await expect(engine.serveDetached([])).rejects.toThrow(/Failed to start moli at \/nonexistent\/moli/);
  });

  it('refuses to start an engine whose binary is not installed', async () => {
    const path = process.env.PATH;
    process.env.PATH = '';
    try {
      await expect(createBrowserEngine(config('moli')).resolveEndpoint()).rejects.toThrow(/No moli binary found/);
    } finally {
      process.env.PATH = path;
    }
  }, 30_000);

  it('refuses to attach to an endpoint that does not answer', async () => {
    const engine = createBrowserEngine(config('moli', { endpoint: 'http://127.0.0.1:1' }));

    await expect(engine.resolveEndpoint()).rejects.toThrow(/No moli server answers/);
  });

  it('refuses an unknown engine section and an unknown defaultEngine', () => {
    expect(() => validateEngineConfig({ engine: { netscape: {} } })).toThrow(/Unknown engine "netscape" in the engine config/);
    expect(() => validateEngineConfig({ defaultEngine: 'netscape' })).toThrow(/Unknown defaultEngine "netscape"/);
    expect(() => validateEngineConfig({ defaultEngine: 'moli', engine: { moli: { endpoint: ENDPOINT } } })).not.toThrow();
  });

  it('takes the engine options of the engine it drives', () => {
    const engine = createBrowserEngine(config('moli', { endpoint: ENDPOINT, args: ['--realtime'] }));

    expect(engine.owned).toBe(false);
    expect(createBrowserEngine(config('moli')).owned).toBe(true);
  });

  it('watches popups only for an engine that supports them', async () => {
    const calls: { url: string; title: string }[] = [];
    const handlers: ((page: any) => void)[] = [];
    const context = { on: (_event: string, handler: (page: any) => void) => handlers.push(handler) };
    const popup = { url: () => 'https://app.example.com/child', waitForLoadState: async () => {}, title: async () => 'Child' };

    createBrowserEngine(config('lightpanda')).watchPopups(context, {}, (tab) => calls.push(tab));
    expect(handlers).toHaveLength(0);

    const main = { url: () => 'about:blank' };
    createBrowserEngine(config('moli')).watchPopups(context, main, (tab) => calls.push(tab));
    await handlers[0](main);
    expect(calls).toHaveLength(0);

    await handlers[0](popup);
    expect(calls).toEqual([{ url: 'https://app.example.com/child', title: 'Child' }]);
  });

  it('refuses to drive a non-chromium browser with the moli engine', () => {
    const moli = config('moli');
    moli.playwright.browser = 'firefox';

    expect(() => createBrowserEngine(moli)).toThrow(/drives Chromium only/);
  });
});

function fakeEngineDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'explorbot-engine-'));
  const script = join(dir, 'fake-engine.ts');
  writeFileSync(
    script,
    `
const argvFile = ${JSON.stringify(join(dir, 'argv.json'))};
await Bun.write(argvFile, JSON.stringify(process.argv));
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
Bun.serve({ port, fetch: () => new Response('{}') });`
  );
  writeFileSync(
    join(dir, 'engine.sh'),
    `#!/bin/sh
exec "${process.execPath}" "${script}" "$@"
`,
    { mode: 0o755 }
  );
  return dir;
}

function unsetEnv(name: string): void {
  delete process.env[name];
}

function config(defaultEngine: string, options: EngineOptions = {}): ExplorbotConfig {
  return { defaultEngine, engine: { [defaultEngine]: options }, playwright: { browser: 'chromium' } } as ExplorbotConfig;
}

async function loadConfig(): Promise<ExplorbotConfig> {
  const parser = ConfigParser.getInstance();
  const originalLoadConfigModule = (parser as any).loadConfigModule;
  const originalFindConfigFile = (parser as any).findConfigFile;
  (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
  (parser as any).loadConfigModule = async () => ({
    default: {
      playwright: { url: 'https://file.example.com', browser: 'chromium' },
      ai: { model: { modelId: 'test-model', provider: 'test' } },
    },
  });

  try {
    return await parser.loadConfig();
  } finally {
    (parser as any).loadConfigModule = originalLoadConfigModule;
    (parser as any).findConfigFile = originalFindConfigFile;
    ConfigParser.resetForTesting();
  }
}
