import type { BrowserContext, Page } from 'playwright';
import type { BrowserEngine, EngineName, TabListener } from './browser-engine.ts';
import { watchPopups } from './popups.ts';
import { ALL_CAPABILITIES } from './capabilities.ts';

export class PlaywrightEngine implements BrowserEngine {
  readonly name: EngineName = 'playwright';
  readonly cdp = false;
  readonly owned = false;
  readonly capabilities = ALL_CAPABILITIES;

  constructor(private instance?: string) {}

  async resolveEndpoint(): Promise<string | null> {
    const { getAliveEndpoint } = await import('../browser-server.js');
    return getAliveEndpoint(this.instance);
  }

  async stop(): Promise<void> {}

  watchPopups(context: BrowserContext, page: Page, onTab: TabListener): void {
    watchPopups(this.capabilities, context, page, onTab);
  }
}
