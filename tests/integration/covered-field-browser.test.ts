import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { type Browser, type Page, chromium } from 'playwright';
import { ariaRefSelector, ariaRefSnapshot, coveredByOwnWidget, parseAriaRefs } from '../../src/utils/aria-ref.ts';

const COVER = 'position:absolute;inset:0;background:white';
const PAGE = `
  <button>Save</button>
  <div style="position:relative;width:300px;height:60px">
    <textarea aria-label="Code" style="position:absolute;height:1px"></textarea>
    <textarea tabindex="-1" aria-hidden="true"></textarea>
    <div style="${COVER}" onmousedown="event.preventDefault(); document.querySelector('[aria-label=Code]').focus()">drawn text</div>
  </div>
  <input aria-label="Plain" />
  <section style="position:relative;width:300px;height:60px">
    <input aria-label="Blocked" />
    <div style="${COVER}"><button>Close</button></div>
  </section>
`;

describe('coveredByOwnWidget', () => {
  let browser: Browser;
  let page: Page;
  const refs = new Map<string, string>();
  const covered = (name: string) => coveredByOwnWidget({ withPage: (fn: any) => fn(page) }, refs.get(name) || '');

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.setContent(PAGE);
    for (const entry of parseAriaRefs(await ariaRefSnapshot(page))) refs.set(entry.name, entry.ref);
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('recognises a field its own editor draws over, and a forced click focuses it', async () => {
    expect(await covered('Code')).toBe(true);
    await page.locator(ariaRefSelector(refs.get('Code') || '')).click({ force: true });
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Code');
  });

  it('leaves alone a field that can be clicked and one under a layer with controls of its own', async () => {
    expect(await covered('Plain')).toBe(false);
    expect(await covered('Blocked')).toBe(false);
    expect(await covered('Save')).toBe(false);
  });
});
