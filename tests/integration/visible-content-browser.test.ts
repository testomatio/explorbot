import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { store } from 'codeceptjs';
import { type Browser, type Page, chromium } from 'playwright';
import { locateContainersByContent } from '../../src/utils/visible-content.ts';

const PAGE = `
  <div class="wrapper"><ul style="position:absolute;top:50px"><li>Drafts</li></ul></div>
  <div class="collapsed" style="height:0;overflow:hidden"><p>Folded text</p></div>
  <div class="outer"><div style="height:0;overflow:hidden"><p>Nested folded text</p></div></div>
  <div class="closed" style="display:none"><p>Closed text</p></div>
  <div class="empty"></div>
  <div class="plain">Plain</div>
`;

describe('locateContainersByContent', () => {
  let browser: Browser;
  let page: Page;
  let helper: any;

  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
    await page.setContent(PAGE);
    helper = {
      _locate: async (selector: string) => {
        let locator = page.locator(selector);
        if (store.visibleLocator) locator = locator.visible();
        return locator.all();
      },
    };
    locateContainersByContent(helper);
  });

  afterAll(async () => {
    store.visibleLocator = false;
    await browser?.close();
  });

  const visible = async (selector: string) => {
    store.visibleLocator = true;
    const found = await helper._locate(selector);
    return Promise.all(found.map((element: any) => element.isVisible()));
  };

  it('finds a container without a box of its own when its content is on screen', async () => {
    expect(await visible('.wrapper')).toEqual([true]);
    expect(store.visibleLocator).toBe(true);
  });

  it('leaves out containers whose content the user cannot see', async () => {
    for (const selector of ['.collapsed', '.outer', '.closed', '.empty']) expect(await visible(selector)).toEqual([]);
  });

  it('finds an ordinary visible element as before', async () => {
    expect(await visible('.plain')).toEqual([true]);
  });

  it('does nothing when hidden elements are asked for', async () => {
    store.visibleLocator = false;
    expect(await helper._locate('.empty')).toHaveLength(1);
  });
});
