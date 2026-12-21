import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { ALL_CAPABILITIES, createBrowserEngine, enableEngineForSession, type EngineConfig } from '../../src/browser-engines/browser-engine.ts';
import { LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from '../../src/browser-engines/capabilities.ts';
import { engineAlive } from '../../src/browser-engines/cdp-engine.ts';
import { ConfigParser, type ExplorbotConfig } from '../../src/config.ts';
import { Stats } from '../../src/stats.ts';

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
    const engine = createBrowserEngine(config({ name: 'moli' }));

    expect(engine.cdp).toBe(true);
    expect(engine.owned).toBe(true);
    expect(engine.capabilities).toBe(MOLI_CAPABILITIES);
  });

  it('switches off what the lightpanda engine cannot do', () => {
    const engine = createBrowserEngine(config({ name: 'lightpanda' }));

    expect(engine.cdp).toBe(true);
    expect(engine.owned).toBe(true);
    expect(engine.capabilities).toBe(LIGHTPANDA_CAPABILITIES);
    expect(engine.capabilities.screenshots).toBe(false);
    expect(engine.capabilities.newContext).toBe(true);
  });

  it('attaches without owning when an endpoint is configured', () => {
    const engine = createBrowserEngine(config({ name: 'moli', endpoint: 'http://127.0.0.1:9222' }));

    expect(engine.owned).toBe(false);
  });

  it('loads the default engine and honours EXPLORBOT_ENGINE', async () => {
    const fromFile = await loadConfig();
    expect(createBrowserEngine(fromFile).name).toBe('playwright');

    process.env.EXPLORBOT_ENGINE = 'moli';
    const fromEnv = await loadConfig();
    expect(fromEnv.engine?.name).toBe('moli');
    expect(createBrowserEngine(fromEnv).name).toBe('moli');
  });

  it('rejects an unknown EXPLORBOT_ENGINE', async () => {
    process.env.EXPLORBOT_ENGINE = 'netscape';

    await expect(loadConfig()).rejects.toThrow(/Unknown EXPLORBOT_ENGINE "netscape"/);
  });

  it('lets the session override beat the config file', () => {
    enableEngineForSession({ name: 'moli' });

    const engine = createBrowserEngine(config({ name: 'playwright' }));
    expect(engine.name).toBe('moli');

    enableEngineForSession({ name: undefined, endpoint: 'http://127.0.0.1:9222' });
    expect(createBrowserEngine(config({ name: 'moli' })).owned).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'starts the engine through its CodeceptJS helper and stops it',
    async () => {
      const dir = fakeEngineDir();
      const owned = createBrowserEngine(config({ name: 'moli', binary: join(dir, 'engine.sh') }));
      const endpoint = (await owned.resolveEndpoint())!;

      expect(await engineAlive(endpoint)).toBe(true);
      const argv: string[] = JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8'));
      expect(argv.slice(2)).toEqual(['serve', '--lazy', '--host', '127.0.0.1', '--port', new URL(endpoint).port]);

      const attached = createBrowserEngine(config({ name: 'moli', endpoint }));
      expect(await attached.resolveEndpoint()).toBe(endpoint);
      await attached.stop();
      expect(await engineAlive(endpoint)).toBe(true);

      await owned.stop();
      expect(await engineAlive(endpoint)).toBe(false);
      rmSync(dir, { recursive: true, force: true });
    },
    30_000
  );

  it('refuses to start an engine whose binary is not installed', async () => {
    const path = process.env.PATH;
    process.env.PATH = '';
    try {
      await expect(createBrowserEngine(config({ name: 'moli' })).resolveEndpoint()).rejects.toThrow(/No moli binary found/);
    } finally {
      process.env.PATH = path;
    }
  }, 30_000);

  it('refuses to attach to an endpoint that does not answer', async () => {
    const engine = createBrowserEngine(config({ name: 'moli', endpoint: 'http://127.0.0.1:1' }));

    await expect(engine.resolveEndpoint()).rejects.toThrow(/No moli server answers/);
  });

  it('refuses to drive a non-chromium browser with the moli engine', () => {
    const moli = config({ name: 'moli' });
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

function config(engine: Partial<EngineConfig>): ExplorbotConfig {
  return { engine, playwright: { browser: 'chromium' } } as ExplorbotConfig;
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
