import type Explorer from '../explorer.ts';
import { createDebug } from './logger.ts';

const debugLog = createDebug('explorbot:pagination');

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

  let visibleBottom = window.innerHeight;
  for (let node: Element | null = list; node; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight + 1) continue;
    if (getComputedStyle(node).overflowY === 'visible') continue;
    visibleBottom = Math.min(visibleBottom, node.getBoundingClientRect().bottom);
  }
  const lastRow = rows[rows.length - 1];

  return {
    hasPagingControls: !!element.querySelector('a[rel="next"], a[rel="prev"]'),
    isFeed: element.matches('[role="feed"]') || !!element.querySelector('[role="feed"]'),
    scrolls: element.scrollHeight > element.clientHeight + 1 || rect.bottom > window.innerHeight,
    items: element.querySelectorAll(':scope > *').length,
    list: css + listPath,
    listItems: rows.length,
    listCut: !!lastRow && lastRow.getBoundingClientRect().bottom > visibleBottom + 1,
    lastItem: (lastRow?.textContent || '').trim().slice(0, 200),
    scrollTop: element.scrollTop,
    pageScrollY: window.scrollY,
  };
}

export function restoreScroll({ css, scrollTop, pageScrollY }: ScrollPosition): void {
  const element = document.querySelector(css);
  if (element) element.scrollTop = scrollTop;
  window.scrollTo(0, pageScrollY);
}

export function measureList(explorer: Pick<Explorer, 'withPage'>, css = 'body'): Promise<ListMeasure | null> {
  return explorer
    .withPage((page) => page.evaluate(inspectList, css))
    .catch((err: Error) => {
      debugLog(`List measurement failed for '${css}': ${err.message}`);
      return null;
    });
}

export type PaginationStrategy = 'controls' | 'infinite';

export interface ListMeasure {
  hasPagingControls: boolean;
  isFeed: boolean;
  scrolls: boolean;
  items: number;
  list: string;
  listItems: number;
  listCut: boolean;
  lastItem: string;
  scrollTop: number;
  pageScrollY: number;
}

export interface ScrollPosition {
  css: string;
  scrollTop: number;
  pageScrollY: number;
}
