import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright';
import { fullPageScreenshot, installResizeGuard } from '../../src/utils/screenshot.ts';

const TALL_PAGE_WITH_POPOVER = `
  <html><body style="margin:0">
    <button id="trigger">Company</button>
    <ul id="popover" role="listbox" hidden><li role="option">Free Projects</li></ul>
    <div style="height:2000px"></div>
    <script>
      const popover = document.getElementById('popover');
      const close = () => { popover.hidden = true; window.removeEventListener('resize', close); };
      document.getElementById('trigger').addEventListener('click', () => {
        popover.hidden = false;
        window.addEventListener('resize', close);
      });
    </script>
  </body></html>
`;

let browser: Browser;
let dir: string;

beforeAll(async () => {
  browser = await chromium.launch();
  dir = mkdtempSync(join(tmpdir(), 'screenshot-resize-'));
});

afterAll(async () => {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('full-page screenshot of a page with a popover that closes on resize', () => {
  let context: BrowserContext;
  let page: Page;

  const popoverOpen = () => page.locator('#popover').isVisible();

  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    page = await context.newPage();
  });

  afterEach(async () => {
    await context?.close();
  });

  it('closes the popover when taken without the guard', async () => {
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    await page.click('#trigger');

    await page.screenshot({ path: join(dir, 'plain.png'), fullPage: true });
    await page.waitForTimeout(200);

    expect(await popoverOpen()).toBe(false);
  });

  it('keeps the popover open and still captures the whole page', async () => {
    await installResizeGuard(context);
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    await page.click('#trigger');

    const path = join(dir, 'guarded.png');
    await fullPageScreenshot(page, path);
    await page.waitForTimeout(200);

    expect(await popoverOpen()).toBe(true);
    expect(readFileSync(path).readUInt32BE(20)).toBeGreaterThan(600);
  });

  it('guards a page that was already open before the guard was installed', async () => {
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    await installResizeGuard(context);
    await page.click('#trigger');

    await fullPageScreenshot(page, join(dir, 'adopted.png'));
    await page.waitForTimeout(200);

    expect(await popoverOpen()).toBe(true);
  });

  it('lets a real resize reach the page once the screenshot is done', async () => {
    await installResizeGuard(context);
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    await page.click('#trigger');
    await fullPageScreenshot(page, join(dir, 'before-resize.png'));

    await page.setViewportSize({ width: 700, height: 500 });
    await page.waitForTimeout(200);

    expect(await popoverOpen()).toBe(false);
  });
});
