import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { type Browser, chromium } from 'playwright';
import { WithPagination } from '../../src/ai/researcher/pagination.ts';
import { inspectList, restoreScroll, scrollToFarEnd } from '../../src/utils/pagination.ts';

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
    const Agent = WithPagination(class {} as any) as any;
    const explorer = { withPage: (fn: any) => fn(page), capture: async () => {} };
    return Object.assign(new Agent(), { explorer }).describePageList();
  };

  const onScroll = (page: any, change: string) =>
    page.evaluate((code: string) => {
      const outer = document.getElementById('outer')!;
      const inner = document.getElementById('inner')!;
      outer.addEventListener('scroll', () => new Function('inner', code)(inner), { once: true });
    }, change);

  const virtualList = async () => {
    const page = await pageWith('<div id="outer" style="height:200px;overflow-y:auto"><div id="inner"></div></div>');
    await page.evaluate(() => {
      const outer = document.getElementById('outer')!;
      const inner = document.getElementById('inner')!;
      const draw = () => {
        const from = Math.max(0, Math.floor(outer.scrollTop / 40) - 3);
        const to = Math.min(100, Math.ceil((outer.scrollTop + 200) / 40) + 3);
        inner.innerHTML = Array.from({ length: to - from }, (_, i) => `<div style="height:40px">row ${from + i}</div>`).join('');
        inner.style.paddingTop = `${from * 40}px`;
        inner.style.paddingBottom = `${(100 - to) * 40}px`;
      };
      outer.addEventListener('scroll', draw);
      draw();
    });
    return page;
  };

  const APPEND = "for (let i = 0; i < 20; i++) inner.insertAdjacentHTML('beforeend', '<div style=\"height:40px\">more ' + i + '</div>')";

  it('says a nested list loads more when scrolling appends rows', async () => {
    const page = await pageWith(nested(20));
    await onScroll(page, APPEND);

    expect(await describeList(page)).toContain('shows 20 items and loads more');
    await page.close();
  });

  it('waits for rows that a slow request brings', async () => {
    const page = await browser.newPage();
    await page.route('**/*', async (route) => {
      if (!route.request().url().endsWith('/rows')) return route.fulfill({ contentType: 'text/html', body: `<body style="margin:0">${nested(20)}</body>` });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return route.fulfill({ body: 'ok' });
    });
    await page.goto('http://localhost/items');
    await onScroll(page, `fetch('/rows').then(() => { ${APPEND} })`);

    expect(await describeList(page)).toContain('loads more');
    await page.close();
  });

  it('does not say a virtual list loads more', async () => {
    const page = await virtualList();

    expect(await describeList(page)).toContain('Its rows change while it is scrolled');
    await page.close();
  });

  it('notices a virtual list that is already scrolled to its end', async () => {
    const page = await virtualList();
    await page.evaluate(() => document.getElementById('outer')!.scrollTo(0, 4000));
    await page.waitForTimeout(100);

    expect(await describeList(page)).toContain('Its rows change while it is scrolled');
    await page.close();
  });

  it('claims no more than that scrolling added nothing', async () => {
    const page = await pageWith(`${nested(20)}<p>1-20 of 310</p><button>Next</button>`);

    expect(await describeList(page)).toBe('The longest list on the page shows 20 items. Scrolling through it added nothing.');
    await page.close();
  });

  it('puts the scroller of a nested list back, with smooth scrolling too', async () => {
    const page = await pageWith(`<style>* { scroll-behavior: smooth }</style>${nested(40)}<div style="height:2000px">filler</div>`);
    const position = () => page.evaluate(() => [document.getElementById('outer')!.scrollTop, window.scrollY]);
    await page.evaluate(() => {
      document.getElementById('outer')!.scrollTo({ top: 120, behavior: 'instant' });
      window.scrollTo({ top: 300, behavior: 'instant' });
    });

    await describeList(page);

    expect(await position()).toEqual([120, 300]);
    await page.close();
  });
});

describe('restoreScroll', () => {
  it('puts back the container and the window', async () => {
    const page = await pageWith(`<div style="height:2000px">filler</div><div id="box" style="height:200px;overflow-y:auto">${rows(60)}</div><div style="height:2000px">filler</div>`);
    const position = () => page.evaluate(() => [document.getElementById('box')!.scrollTop, window.scrollY]);
    const before = await page.evaluate(inspectList, '#box');

    await page.evaluate(scrollToFarEnd, '#box');
    const moved = await position();
    await page.evaluate(restoreScroll, before!);

    expect(moved[0]).toBeGreaterThan(0);
    expect(moved[1]).toBeGreaterThan(0);
    expect(await position()).toEqual([0, 0]);
    await page.close();
  });
});

describe('scrolling a container that appends', () => {
  it('adds rows and can be put back', async () => {
    const page = await browser.newPage();
    await page.goto(`file://${join(process.cwd(), 'test-data', 'infinite-list.html')}`, { waitUntil: 'domcontentloaded' });

    const before = await page.evaluate(inspectList, '#feed');
    await page.evaluate(scrollToFarEnd, '#feed');
    await page.waitForTimeout(200);
    const after = await page.evaluate(inspectList, '#feed');
    await page.evaluate(restoreScroll, before!);
    const restored = await page.evaluate(inspectList, '#feed');

    expect(before?.scrolls).toBe(true);
    expect(after!.items).toBeGreaterThan(before!.items);
    expect(restored?.offsets).toEqual(before!.offsets);
    await page.close();
  });
});
