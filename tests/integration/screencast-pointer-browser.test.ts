import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Browser, chromium } from 'playwright';
import { type PointerMark, ScreencastPointer } from '../../src/utils/screencast-pointer.ts';

const PAGE = '<div style="height:1600px"></div><button onclick="this.textContent = \'Done\'">Go</button>';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

describe('screencast pointer in a browser', () => {
  test('leads only on the recorded page, and Playwright gets its own methods back when recording ends', async () => {
    const recorded = await browser.newPage();
    const other = await browser.newPage();
    for (const page of [recorded, other]) await page.setContent(PAGE);
    const handle = await recorded.$('button');
    const frame = Object.getPrototypeOf(recorded.mainFrame());
    const element = Object.getPrototypeOf(handle);
    const methods = () => [frame.click, frame.fill, element.click, element.scrollIntoViewIfNeeded, recorded.mouse.click];
    const originals = methods();
    const marks: PointerMark[] = [];

    const pointer = await ScreencastPointer.attach(recorded, marks);
    expect(methods().filter((method, index) => method !== originals[index])).toHaveLength(originals.length);

    await other.click('button');
    expect(await other.textContent('button')).toBe('Done');
    expect(await other.$('prima-pointer')).toBeNull();
    expect(marks).toEqual([]);

    await recorded.click('button');
    expect(await recorded.textContent('button')).toBe('Done');
    expect(await recorded.$('prima-pointer')).not.toBeNull();
    expect(marks).toHaveLength(1);
    expect(marks[0].done).toBeGreaterThanOrEqual(marks[0].time);

    await pointer.detach();
    expect(methods().filter((method, index) => method !== originals[index])).toEqual([]);
    expect(await recorded.$('prima-pointer')).toBeNull();
    await recorded.click('button');
    expect(marks).toHaveLength(1);

    await Promise.all([recorded.close(), other.close()]);
  });
});
