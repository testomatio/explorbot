import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { type Browser, chromium } from 'playwright';
import { WithPagination } from '../../src/ai/researcher/pagination.ts';
import { inspectList, restoreScroll } from '../../src/utils/pagination.ts';

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
});

const rows = (count: number) => Array.from({ length: count }, (_, i) => `<div class="row" style="height:40px">row ${i}</div>`).join('');

const pageWith = async (body: string) => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0">${body}</body></html>`);
  return page;
};

describe('inspectList', () => {
  it('reports a container that scrolls inside itself', async () => {
    const page = await pageWith(`<div id="box" style="height:200px;overflow-y:auto">${rows(60)}</div>`);

    const measure = await page.evaluate(inspectList, '#box');

    expect(measure?.scrolls).toBe(true);
    expect(measure?.items).toBe(60);
    await page.close();
  });

  it('reports a list that continues below the fold', async () => {
    const page = await pageWith(`<div id="box">${rows(400)}</div>`);

    const measure = await page.evaluate(inspectList, '#box');

    expect(measure?.scrolls).toBe(true);
    await page.close();
  });

  it('reports neither for a short list', async () => {
    const page = await pageWith('<div id="box"><div class="row">only</div></div>');

    const measure = await page.evaluate(inspectList, '#box');

    expect(measure?.scrolls).toBe(false);
    await page.close();
  });

  it('counts direct children, not every descendant', async () => {
    const page = await pageWith('<div id="box"><div class="row"><span>a</span><span>b</span></div><div class="row">two</div></div>');

    const measure = await page.evaluate(inspectList, '#box');

    expect(measure?.items).toBe(2);
    await page.close();
  });

  it('sees paging controls inside the container only', async () => {
    const page = await pageWith('<a href="?p=2" rel="next">outside</a><div id="box"><div class="row">one</div></div>');

    expect((await page.evaluate(inspectList, '#box'))?.hasPagingControls).toBe(false);
    await page.close();
  });

  it('sees paging controls when they belong to the container', async () => {
    const page = await pageWith('<div id="box"><div class="row">one</div><a href="?p=2" rel="next">on</a></div>');

    expect((await page.evaluate(inspectList, '#box'))?.hasPagingControls).toBe(true);
    await page.close();
  });

  it('recognises a feed', async () => {
    const page = await pageWith('<div id="box" role="feed"><article>one</article></div>');

    expect((await page.evaluate(inspectList, '#box'))?.isFeed).toBe(true);
    await page.close();
  });

  it('returns null for a selector that matches nothing', async () => {
    const page = await pageWith('<div id="box"></div>');

    expect(await page.evaluate(inspectList, '#missing')).toBeNull();
    await page.close();
  });
});

describe('longest list on the page', () => {
  const nested = (count: number) => `<nav>${rows(30)}</nav><div id="outer" style="height:200px;overflow-y:auto"><div id="inner">${rows(count)}</div><footer>Add</footer></div>`;

  it('finds a list nested in the scrolling container and skips navigation', async () => {
    const page = await pageWith(nested(20));

    const measure = await page.evaluate(inspectList, 'body');

    expect(measure?.listItems).toBe(20);
    expect(measure?.listCut).toBe(true);
    expect(await page.locator(measure!.list).getAttribute('id')).toBe('inner');
    await page.close();
  });

  it('is not cut when every row is on screen', async () => {
    const page = await pageWith(`<div id="box">${rows(5)}</div>`);

    expect((await page.evaluate(inspectList, 'body'))?.listCut).toBe(false);
    await page.close();
  });

  it('does not take side by side cells for rows', async () => {
    const page = await pageWith(`<table><tbody>${'<tr><td>a</td><td>b</td><td>c</td><td>d</td></tr>'.repeat(3)}</tbody></table>`);

    expect((await page.evaluate(inspectList, 'body'))?.listItems).toBe(3);
    await page.close();
  });

  const describeList = async (page: any) => {
    const action = {
      attempt: (code: string) =>
        page
          .locator(code.slice("I.scrollTo('".length, -"')".length))
          .scrollIntoViewIfNeeded()
          .then(() => page.waitForTimeout(100))
          .then(() => true),
    };
    const Agent = WithPagination(class {} as any) as any;
    return Object.assign(new Agent(), { explorer: { withPage: (fn: any) => fn(page), action: () => action } }).describePageList();
  };

  const onScroll = (page: any, change: string) =>
    page.evaluate((code: string) => {
      const outer = document.getElementById('outer')!;
      const inner = document.getElementById('inner')!;
      outer.addEventListener('scroll', () => new Function('inner', code)(inner), { once: true });
    }, change);

  it('says a nested list loads more when scrolling appends rows', async () => {
    const page = await pageWith(nested(20));
    await onScroll(page, "for (let i = 0; i < 20; i++) inner.insertAdjacentHTML('beforeend', '<div style=\"height:40px\">more ' + i + '</div>')");

    expect(await describeList(page)).toContain('shows 20 items and loads more');
    await page.close();
  });

  it('says a list loads more when scrolling swaps its rows in place', async () => {
    const page = await pageWith(nested(20));
    await onScroll(page, "for (const row of inner.children) row.textContent = 'next ' + row.textContent");

    expect(await describeList(page)).toContain('loads more');
    await page.close();
  });

  it('says a list is loaded to its end when scrolling adds nothing', async () => {
    const page = await pageWith(nested(20));

    expect(await describeList(page)).toContain('Scrolling to its end loads no more');
    await page.close();
  });
});

describe('restoreScroll', () => {
  it('puts a container scroller back where it was', async () => {
    const page = await pageWith(`<div id="box" style="height:200px;overflow-y:auto">${rows(60)}</div>`);

    await page.evaluate(() => {
      document.getElementById('box')!.scrollTop = 900;
    });
    await page.evaluate(restoreScroll, { css: '#box', scrollTop: 0, pageScrollY: 0 });

    expect((await page.evaluate(inspectList, '#box'))?.scrollTop).toBe(0);
    await page.close();
  });

  it('puts the window back too, since scrollIntoViewIfNeeded moves both', async () => {
    const page = await pageWith(`<div style="height:2000px">filler</div><div id="box" style="height:200px;overflow-y:auto">${rows(60)}</div><div style="height:2000px">filler</div>`);
    const before = await page.evaluate(inspectList, '#box');

    await page.locator('#box > *:last-child').scrollIntoViewIfNeeded();
    const moved = await page.evaluate(inspectList, '#box');
    await page.evaluate(restoreScroll, { css: '#box', scrollTop: before!.scrollTop, pageScrollY: before!.pageScrollY });
    const restored = await page.evaluate(inspectList, '#box');

    expect(moved!.pageScrollY).toBeGreaterThan(0);
    expect(moved!.scrollTop).toBeGreaterThan(0);
    expect(restored!.pageScrollY).toBe(before!.pageScrollY);
    expect(restored!.scrollTop).toBe(before!.scrollTop);
    await page.close();
  });
});

describe('scrolling a container that appends', () => {
  it('adds rows and can be put back', async () => {
    const page = await browser.newPage();
    await page.goto(`file://${join(process.cwd(), 'test-data', 'infinite-list.html')}`, { waitUntil: 'domcontentloaded' });

    const before = await page.evaluate(inspectList, '#feed');
    await page.locator('#feed > *:last-child').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const after = await page.evaluate(inspectList, '#feed');
    await page.evaluate(restoreScroll, { css: '#feed', scrollTop: before!.scrollTop, pageScrollY: before!.pageScrollY });
    const restored = await page.evaluate(inspectList, '#feed');

    expect(before?.scrolls).toBe(true);
    expect(after!.items).toBeGreaterThan(before!.items);
    expect(restored?.scrollTop).toBe(before!.scrollTop);
    expect(restored?.pageScrollY).toBe(before!.pageScrollY);
    await page.close();
  });
});
