import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { ALL_CAPABILITIES, type EngineCapabilities } from '../../src/browser-engines/browser-engine.ts';
import Explorer from '../../src/explorer.ts';
import { Stats } from '../../src/stats.ts';

const ENDPOINT = 'http://127.0.0.1:9333';

describe('Explorer browser engine', () => {
  let sessionFile: string;
  let sessionDir: string;

  beforeEach(() => {
    sessionDir = mkdtempSync(join(tmpdir(), 'explorbot-session-'));
    sessionFile = join(sessionDir, 'session.json');
    writeFileSync(sessionFile, '{}');
  });

  afterEach(() => {
    rmSync(sessionDir, { recursive: true, force: true });
    Stats.visionDisabled = false;
    Stats.capabilities = ALL_CAPABILITIES;
  });

  it('connects a cdp engine over its endpoint before starting the browser', async () => {
    const { explorer, events, playwrightHelper } = buildExplorer({ owned: true });

    await (explorer as any).connectOrLaunchBrowser();

    expect(playwrightHelper.options.chromium.browserWSEndpoint).toBe(ENDPOINT);
    expect(playwrightHelper.options.chromium.cdpConnection).toBe(true);
    expect(events.indexOf('_setConfig')).toBeLessThan(events.indexOf('_startBrowser'));
    expect((explorer as any).isSharedBrowser).toBe(false);
  });

  it('shares an engine it does not own and stops the one it does', async () => {
    const owned = buildExplorer({ owned: true });
    await (owned.explorer as any).connectOrLaunchBrowser();
    await owned.explorer.stop();
    expect(owned.events).toContain('engine.stop');

    const attached = buildExplorer({ owned: false, cdp: true });
    await (attached.explorer as any).connectOrLaunchBrowser();
    expect((attached.explorer as any).isSharedBrowser).toBe(true);
  });

  it('launches the browser itself when the engine has no endpoint', async () => {
    const { explorer, events } = buildExplorer({ endpoint: null });

    await (explorer as any).connectOrLaunchBrowser();

    expect(events).toEqual(['_startBrowser']);
    expect((explorer as any).isSharedBrowser).toBe(false);
  });

  it('adds the debug port for a launched browser but not for a cdp engine', async () => {
    const ci = process.env.CI;
    const ciKey = 'CI';
    delete process.env[ciKey];
    try {
      const launched = buildExplorer({ name: 'playwright', cdp: false });
      (launched.explorer as any).options = { headless: true };
      const cdp = buildExplorer({ cdp: true });
      (cdp.explorer as any).options = { headless: true };

      expect(JSON.stringify((launched.explorer as any).convertToCodeceptConfig(launched.explorer.config))).toContain('--remote-debugging-port=9222');
      expect(JSON.stringify((cdp.explorer as any).convertToCodeceptConfig(cdp.explorer.config))).not.toContain('--remote-debugging-port');
    } finally {
      if (ci) process.env.CI = ci;
    }
  });

  it('disables vision when the engine takes no screenshots or coordinate clicks', async () => {
    const plain = buildExplorer({ capabilities: { ...ALL_CAPABILITIES, screenshots: false } });
    (plain.explorer as any).applyCapabilities();
    expect(Stats.visionDisabled).toBe(true);

    Stats.visionDisabled = false;
    const full = buildExplorer({});
    (full.explorer as any).applyCapabilities();
    expect(Stats.visionDisabled).toBe(false);
  });

  it('drops the storage state of a session the engine cannot restore', async () => {
    const { explorer } = buildExplorer({ capabilities: { ...ALL_CAPABILITIES, storageState: false } });
    (explorer as any).options = { session: sessionFile };

    const options = (explorer as any).createBrowserContextOptions();
    expect(options.storageState).toBeUndefined();

    const capable = buildExplorer({});
    (capable.explorer as any).options = { session: sessionFile };
    expect((capable.explorer as any).createBrowserContextOptions().storageState).toBe(sessionFile);
  });

  it('adopts the default context and its page when the engine has no newContext', async () => {
    const { explorer, events, playwrightHelper, context, page } = buildExplorer({ capabilities: { ...ALL_CAPABILITIES, newContext: false } });
    (explorer as any).config = { playwright: { viewport: { width: 700, height: 500 } } };

    await (explorer as any).openContextPage();

    expect(events).not.toContain('_createContextPage');
    expect(events).not.toContain('context.newPage');
    expect(playwrightHelper.browserContext).toBe(context);
    expect(playwrightHelper.page).toBe(page);
    expect(page.viewport).toEqual({ width: 700, height: 500 });

    await (explorer as any).closeBrowserContext();
    expect(events).not.toContain('context.close');
    expect(playwrightHelper.browserContext).toBeNull();
  });

  it('creates its own context when the engine supports it', async () => {
    const { explorer, events, playwrightHelper } = buildExplorer({ cdp: false });

    await (explorer as any).openContextPage();

    expect(events).toContain('_createContextPage');
    expect(playwrightHelper.page).toBeNull();
  });
});

function buildExplorer(engine: Partial<EngineFixture>) {
  const events: string[] = [];
  const page: any = {
    url: () => 'https://app.example.com/',
    isClosed: () => false,
    on: () => {},
    context: () => context,
    setViewportSize: async (viewport: unknown) => {
      page.viewport = viewport;
    },
  };
  const context: any = {
    pages: () => [page],
    newPage: async () => {
      events.push('context.newPage');
      return page;
    },
    close: async () => {
      events.push('context.close');
    },
    route: async () => {
      events.push('context.route');
    },
  };
  const browser = {
    contexts: () => [context],
    close: async () => {
      events.push('browser.close');
    },
  };
  const playwrightHelper: any = {
    options: {},
    page: null,
    browser,
    browserContext: null,
    isRunning: false,
    _createContextPage: async () => {
      events.push('_createContextPage');
      playwrightHelper.browserContext = context;
    },
    _setPage: async (target: unknown) => {
      events.push('_setPage');
      playwrightHelper.page = target;
    },
    _setConfig: async () => {
      events.push('_setConfig');
    },
    _startBrowser: async () => {
      events.push('_startBrowser');
    },
    _stopBrowser: async () => {
      events.push('_stopBrowser');
    },
  };
  const fixture: EngineFixture = {
    name: 'moli',
    cdp: true,
    owned: true,
    endpoint: ENDPOINT,
    capabilities: ALL_CAPABILITIES,
    ...engine,
  };
  const fixtureEngine = {
    name: fixture.name,
    cdp: fixture.cdp,
    owned: fixture.owned,
    capabilities: fixture.capabilities,
    resolveEndpoint: async () => fixture.endpoint,
    stop: async () => {
      events.push('engine.stop');
    },
    watchPopups: () => {},
  };

  const explorer = Object.assign(Object.create(Explorer.prototype), {
    config: { playwright: { browser: 'chromium' } },
    options: {},
    playwrightHelper,
    engine: fixtureEngine,
    playwrightRecorder: { start: async () => {}, stop: async () => {} },
    reporter: { finishRun: async () => {} },
    xhrCapture: null,
    started: true,
    isSharedBrowser: false,
    observedTestPages: new Set(),
  }) as Explorer;

  return { explorer, events, playwrightHelper, context, page };
}

interface EngineFixture {
  name: EngineName;
  cdp: boolean;
  owned: boolean;
  endpoint: string | null;
  capabilities: EngineCapabilities;
}
