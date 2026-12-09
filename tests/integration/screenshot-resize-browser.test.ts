import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright';
import { beginScreencast, endScreencast, fullPageScreenshot, installResizeGuard } from '../../src/utils/screenshot.ts';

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

  it('stretches a recorded frame when a full-page screenshot is taken during a screencast', async () => {
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    const sizes = new Set<string>();
    await page.screencast.start({ onFrame: (frame: { data: Buffer }) => sizes.add(jpegSize(frame.data)) });

    await page.waitForTimeout(300);
    await page.screenshot({ path: join(dir, 'recorded-plain.png'), fullPage: true });
    await page.waitForTimeout(300);
    await page.screencast.stop();

    expect(sizes.size).toBeGreaterThan(1);
  });

  it('keeps the viewport while the page is screencast, so no recorded frame is stretched', async () => {
    await page.setContent(TALL_PAGE_WITH_POPOVER);
    const sizes = new Set<string>();
    await beginScreencast(page, { onFrame: (frame: { data: Buffer }) => sizes.add(jpegSize(frame.data)) });

    const recorded = join(dir, 'recorded.png');
    await page.waitForTimeout(300);
    await fullPageScreenshot(page, recorded);
    await page.waitForTimeout(300);
    await endScreencast(page);

    const after = join(dir, 'after-recording.png');
    await fullPageScreenshot(page, after);

    expect([...sizes]).toEqual(['800x600']);
    expect(readFileSync(recorded).readUInt32BE(20)).toBe(600);
    expect(readFileSync(after).readUInt32BE(20)).toBeGreaterThan(600);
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

function jpegSize(data: Buffer): string {
  let offset = 2;
  while (offset < data.length) {
    const marker = data[offset + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return `${data.readUInt16BE(offset + 7)}x${data.readUInt16BE(offset + 5)}`;
    offset += 2 + data.readUInt16BE(offset + 2);
  }
  return '';
}
