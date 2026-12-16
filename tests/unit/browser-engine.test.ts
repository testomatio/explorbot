import { afterEach, describe, expect, it } from 'bun:test';
import { ALL_CAPABILITIES, createBrowserEngine, enableEngineForSession, type EngineConfig } from '../../src/browser-engines/browser-engine.ts';
import { LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from '../../src/browser-engines/capabilities.ts';
import { ConfigParser, type ExplorbotConfig } from '../../src/config.ts';
import { Stats } from '../../src/stats.ts';

describe('browser engine', () => {
  afterEach(() => {
    enableEngineForSession({ name: undefined, endpoint: undefined });
    unsetEnv('EXPLORBOT_ENGINE');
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

  it('refuses to drive a non-chromium browser with the moli engine', () => {
    const moli = config({ name: 'moli' });
    moli.playwright.browser = 'firefox';

    expect(() => createBrowserEngine(moli)).toThrow(/drives Chromium only/);
  });
});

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
