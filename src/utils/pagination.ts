import type { Page } from 'playwright';
import type Explorer from '../explorer.ts';
import { createDebug } from './logger.ts';
import { sleep, waitForAppRequest } from './page-readiness.ts';

const debugLog = createDebug('explorbot:pagination');
const SCROLL_SETTLE_MS = 500;
const LOAD_TIMEOUT_MS = 5000;
const POLL_MS = 100;

export function inspectList(css: string): ListMeasure | null {
  const element = document.querySelector(css);
  if (!element) return null;
  const rect = element.getBoundingClientRect();

  const rowsOf = (node: Element): Element[] => {
    const rows = Array.from(node.children).filter((child) => child instanceof HTMLElement && child.getBoundingClientRect().height > 0);
    if (rows.length < 2) return [];
    if (rows[rows.length - 1].getBoundingClientRect().top < rows[0].getBoundingClientRect().bottom) return [];
    return rows;
  };

  let list = element;
  let rows = rowsOf(element);
  for (const candidate of element.querySelectorAll('*')) {
    if (candidate.childElementCount <= rows.length) continue;
    if (candidate.closest('nav, header, footer, [role="navigation"], [role="menu"]')) continue;
    const found = rowsOf(candidate);
    if (found.length <= rows.length) continue;
    list = candidate;
    rows = found;
  }

  let listPath = '';
  for (let node = list; node !== element && node.parentElement; node = node.parentElement) {
    listPath = ` > :nth-child(${Array.from(node.parentElement.children).indexOf(node) + 1})${listPath}`;
  }

  const offsets: ScrollOffset[] = [];
  let visibleTop = 0;
  let visibleBottom = window.innerHeight;
  for (let node: Element | null = list; node; node = node.parentElement) {
    offsets.push({ left: node.scrollLeft, top: node.scrollTop });
    if (node.scrollHeight <= node.clientHeight + 1) continue;
    if (getComputedStyle(node).overflowY === 'visible') continue;
    visibleTop = Math.max(visibleTop, node.getBoundingClientRect().top);
    visibleBottom = Math.min(visibleBottom, node.getBoundingClientRect().bottom);
  }
  const lastRow = rows[rows.length - 1];
  const cutBelow = !!lastRow && lastRow.getBoundingClientRect().bottom > visibleBottom + 1;
  const cutAbove = !!lastRow && rows[0].getBoundingClientRect().top < visibleTop - 1;

  return {
    css,
    hasPagingControls: !!element.querySelector('a[rel="next"], a[rel="prev"]'),
    isFeed: element.matches('[role="feed"]') || !!element.querySelector('[role="feed"]'),
    scrolls: element.scrollHeight > element.clientHeight + 1 || rect.bottom > window.innerHeight,
    items: element.querySelectorAll(':scope > *').length,
    list: css + listPath,
    listItems: rows.length,
    listCut: cutBelow || cutAbove,
    firstItem: (rows[0]?.textContent || '').trim().slice(0, 200),
    lastItem: (lastRow?.textContent || '').trim().slice(0, 200),
    offsets,
  };
}

export async function scrollToFarEnd(css: string): Promise<void> {
  const list = document.querySelector(css);
  let scroller = list;
  while (scroller && scroller !== document.scrollingElement) {
    if (scroller.scrollHeight > scroller.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)) break;
    scroller = scroller.parentElement;
  }
  if (!list || !scroller) return;

  const end = scroller.scrollHeight - scroller.clientHeight;
  if (scroller.scrollTop >= end - 1) {
    scroller.scrollTo({ top: 0, behavior: 'instant' });
    return;
  }

  list.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'instant' });
  await new Promise((resolve) => setTimeout(resolve, 100));
  scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' });
}

export function restoreScroll({ list, offsets }: Pick<ListMeasure, 'list' | 'offsets'>): void {
  let node = document.querySelector(list);
  for (const { left, top } of offsets) {
    node?.scrollTo({ left, top, behavior: 'instant' });
    node = node?.parentElement || null;
  }
}

export function measureList(explorer: Pick<Explorer, 'withPage'>, css = 'body'): Promise<ListMeasure | null> {
  return explorer
    .withPage((page) => page.evaluate(inspectList, css))
    .catch((err: Error) => {
      debugLog(`List measurement failed for '${css}': ${err.message}`);
      return null;
    });
}

export async function scrollList(explorer: Pick<Explorer, 'withPage' | 'capture'>, before: ListMeasure): Promise<ListMeasure | null> {
  const after = await explorer
    .withPage(async (page) => {
      const requestSent = waitForAppRequest(page, URL.parse(page.url())?.origin || '', SCROLL_SETTLE_MS);
      await page.evaluate(scrollToFarEnd, before.list);
      let measure = await waitForNewRows(page, before, SCROLL_SETTLE_MS);
      if (!hasNewRows(before, measure) && (await requestSent)) measure = await waitForNewRows(page, before, LOAD_TIMEOUT_MS);
      await page.evaluate(restoreScroll, before);
      return measure;
    })
    .catch((err: Error) => {
      debugLog(`Scrolling '${before.list}' failed: ${err.message}`);
      return null;
    });

  if (hasNewRows(before, after)) await explorer.capture();
  return after;
}

export function hasNewRows(before: ListMeasure, after: ListMeasure | null): boolean {
  if (!after) return false;
  if (after.firstItem !== before.firstItem) return false;
  return after.items > before.items || after.listItems > before.listItems;
}

async function waitForNewRows(page: Page, before: ListMeasure, timeout: number): Promise<ListMeasure | null> {
  const deadline = Date.now() + timeout;
  while (true) {
    const measure = await page.evaluate(inspectList, before.css);
    if (hasNewRows(before, measure)) return measure;
    if (Date.now() >= deadline) return measure;
    await sleep(POLL_MS);
  }
}

export type PaginationStrategy = 'controls' | 'infinite';

export interface ListMeasure {
  css: string;
  hasPagingControls: boolean;
  isFeed: boolean;
  scrolls: boolean;
  items: number;
  list: string;
  listItems: number;
  listCut: boolean;
  firstItem: string;
  lastItem: string;
  offsets: ScrollOffset[];
}

interface ScrollOffset {
  left: number;
  top: number;
}
