import type { BrowserContext, Page } from 'playwright';
import type { EngineCapabilities, Tab, TabListener } from './browser-engine.ts';

export function watchPopups(capabilities: EngineCapabilities, context: BrowserContext, page: Page, onTab: TabListener): void {
  if (!capabilities.popups) return;

  context.on('page', async (newPage: Page) => {
    if (newPage === page) return;

    try {
      if (newPage.url() === 'about:blank') {
        await newPage.waitForURL(/^(?!about:blank$)/, { timeout: 5000 }).catch(() => {});
      }
      await newPage.waitForLoadState('domcontentloaded', { timeout: 5000 });
      const url = await newPage.url();
      const title = await newPage.title().catch(() => 'Unknown');

      onTab({ url, title });
      return;
    } catch (error) {
      onTab({ url: 'unknown', title: 'unknown' }, error as Error);
    }
  });
}
