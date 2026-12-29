import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContext, type Page, chromium } from 'playwright';
import { viewportScreenshot } from '../../src/utils/screenshot.ts';
import { watchTouches, withTargets } from '../../src/utils/touches.ts';

const PAGE = `<body style="margin:0;height:3000px">
  <input id="email" style="position:absolute;left:100px;top:50px;width:200px;height:20px">
  <input id="password" style="position:absolute;left:100px;top:90px;width:200px;height:20px">
  <select id="role" style="position:absolute;left:100px;top:130px;width:200px;height:20px"><option>User</option><option>Admin</option></select>
  <a id="next" href="#next" style="position:absolute;left:400px;top:2000px;width:100px;height:40px;display:block">Next</a>
</body>`;

let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  context = await browser.newContext({ viewport: { width: 1000, height: 600 } });
  await watchTouches(context);
  await context.route('http://live.test/', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }));
  page = await context.newPage();
  await page.goto('http://live.test/');
});

afterAll(async () => {
  await browser?.close();
});

async function step(run: () => Promise<unknown>): Promise<{ command: string; endedAt: number }> {
  await run();
  await page.waitForTimeout(5);
  return { command: 'I.act()', endedAt: performance.now() };
}

describe('live frames', () => {
  it('gives each step the element it touched, in page coordinates', async () => {
    const startedAt = performance.now();
    const steps = [await step(() => page.fill('#email', 'a@b.c')), await step(async () => {}), await step(() => page.click('#next'))];

    await page.waitForTimeout(100);

    const [filled, waited, clicked] = withTargets(context, steps, startedAt);

    expect(filled.target).toMatchObject({ left: 100, top: 50 });
    expect(waited).not.toHaveProperty('target');
    expect(clicked.target).toMatchObject({ x: 450, y: 2020, left: 400, top: 2000, width: 100, height: 40 });
    expect(steps[0]).not.toHaveProperty('target');
  });

  it('does not take leaving a field for touching it', async () => {
    const startedAt = performance.now();
    const steps = [await step(() => page.fill('#email', 'd@e.f')), await step(() => page.fill('#password', 'secret')), await step(() => page.keyboard.press('Enter')), await step(() => page.selectOption('#role', 'Admin'))];

    await page.waitForTimeout(100);

    const tops = withTargets(context, steps, startedAt).map((step) => step.target?.top);

    expect(tops).toEqual([50, 90, 90, 130]);
  });

  it('forgets touches once they are given out', () => {
    expect(withTargets(context, [{ endedAt: performance.now() }], 0)).toEqual([{ endedAt: expect.any(Number) }]);
  });

  it('leaves out what the page touched before the action started', async () => {
    await step(() => page.evaluate(() => document.querySelector<HTMLInputElement>('#email')!.focus()));
    const startedAt = performance.now();
    const steps = [await step(async () => {}), await step(() => page.click('#next'))];

    await page.waitForTimeout(100);

    const [waited, clicked] = withTargets(context, steps, startedAt);

    expect(waited).not.toHaveProperty('target');
    expect(clicked.target).toMatchObject({ left: 400, top: 2000 });
  });

  it('hands over a viewport picture and names the part of the page it shows', async () => {
    await page.evaluate(() => scrollTo(0, 700));
    const path = join(mkdtempSync(join(tmpdir(), 'live-')), 'live.jpg');
    const { image, area } = await viewportScreenshot(page, path, { type: 'jpeg' });
    expect(image.equals(readFileSync(path))).toBe(true);
    expect(area).toEqual({ url: page.url(), x: 0, y: 700, width: 1000, height: 600 });
  });
});
