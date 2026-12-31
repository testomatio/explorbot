import { type PointerMark, onEveryPage } from './screencast-pointer.ts';

// a loader leaves the screen a frame or two after it leaves the page
const SHOWN_AFTER_MS = 100;
const JOINED_GAP_MS = 400;
const SHORTEST_MS = 150;

/** Watches a recorded page for what pages show while they load: a busy or indeterminate progress role, an element whose class names it a loader, spinner or skeleton, or one the configured spinner selectors match. A span counts as a wait only when it came and went on one page while the pointer did not move: an indicator that stays, leaves with its page, or that the pointer works around shows a state, not a wait */
export class ScreencastLoading {
  private page: any;
  private open = new Map<string, number>();
  private closed: Array<[number, number]> = [];
  private document = '';
  private left = new Set<string>();
  private binding = '';
  private disposables: Array<{ dispose(): Promise<void> }> = [];

  constructor(page: any) {
    this.page = page;
  }

  static async attach(page: any, spinners: string[] = []): Promise<ScreencastLoading> {
    const loading = new ScreencastLoading(page);
    loading.binding = `__primaLoading${Math.random().toString(36).slice(2)}`;
    loading.disposables.push(await page.exposeBinding(loading.binding, (_source: unknown, report: LoadingReport) => loading.report(report, performance.now())));
    loading.disposables.push(await onEveryPage(page, watchLoading, { binding: loading.binding, spinners }));
    return loading;
  }

  async detach(): Promise<void> {
    await this.page.evaluate((binding: string) => (window as any)[`${binding}:stop`]?.(), this.binding).catch(() => {});
    for (const disposable of this.disposables) await disposable.dispose().catch(() => {});
    this.disposables = [];
  }

  report({ document, shown }: LoadingReport, time: number): void {
    if (this.left.has(document)) return;
    if (document !== this.document) {
      if (this.document) this.left.add(this.document);
      this.document = document;
      this.open.clear();
    }
    const now = new Set(shown.map(String));
    for (const [id, start] of this.open) {
      if (now.has(id)) continue;
      this.closed.push([start, time]);
      this.open.delete(id);
    }
    for (const id of now) if (!this.open.has(id)) this.open.set(id, time);
  }

  /** The waits, in performance.now() time */
  spans(marks: PointerMark[]): Array<[number, number]> {
    const busy = marks.map((mark) => [mark.time, mark.done ?? mark.time]);
    const free = (start: number, end: number) => !busy.some(([from, to]) => from < end && to > start);
    const waits = this.closed
      .filter(([start, end]) => free(start, end))
      .map(([start, end]): [number, number] => [start, end + SHOWN_AFTER_MS])
      .sort((a, b) => a[0] - b[0]);
    const joined: Array<[number, number]> = [];
    for (const [start, end] of waits) {
      const last = joined[joined.length - 1];
      if (last && (start <= last[1] || (start - last[1] < JOINED_GAP_MS && free(last[1], start)))) {
        last[1] = Math.max(last[1], end);
        continue;
      }
      joined.push([start, end]);
    }
    return joined.filter(([start, end]) => end - start >= SHORTEST_MS);
  }
}

function watchLoading({ binding, spinners }: { binding: string; spinners: string[] }): void {
  const view = window as any;
  if (view !== view.top || view[`${binding}:stop`]) return;
  const WORDS = ['loading', 'loader', 'spinner', 'spin', 'skeleton', 'shimmer', 'busy'];
  const NAMES = ['animate-pulse', 'placeholder-glow', 'placeholder-wave'];
  const ROLES = [
    '[aria-busy="true"]',
    '[role="progressbar"]:not([aria-valuenow])',
    'progress:not([value])',
    ...spinners.filter((selector) => {
      try {
        document.querySelector(selector);
        return true;
      } catch {
        return false;
      }
    }),
  ].join(', ');
  const NAMED = '[class*="load" i], [class*="spin" i], [class*="skeleton" i], [class*="shimmer" i], [class*="busy" i], [class*="animate-pulse"], [class*="placeholder-"]';
  const page = Math.random().toString(36).slice(2);
  const ids = new WeakMap<Element, number>();
  let next = 0;
  let last: string | null = null;
  let queued = false;

  const named = (element: Element) =>
    (element.getAttribute('class') || '').split(/\s+/).some(
      (token) =>
        NAMES.includes(token) ||
        token
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .toLowerCase()
          .split(/[^a-z]+/)
          .some((word) => WORDS.includes(word))
    );
  const visible = (element: Element) => {
    if (element === document.documentElement || element === document.body) return true;
    if ((element as any).checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return false;
    const box = element.getBoundingClientRect();
    return box.width >= 4 && box.height >= 4 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
  };
  const scan = () => {
    queued = false;
    const shown: number[] = [];
    for (const element of document.querySelectorAll(`${ROLES}, ${NAMED}`)) {
      if (!element.matches(ROLES) && !named(element)) continue;
      if (!visible(element)) continue;
      if (!ids.has(element)) ids.set(element, ++next);
      shown.push(ids.get(element)!);
    }
    const key = shown.join(',');
    if (key === last) return;
    last = key;
    Promise.resolve(view[binding]?.({ document: page, shown })).catch(() => stop());
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  };
  const watch = new MutationObserver(queue);
  watch.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'aria-busy', 'aria-valuenow', 'open'] });
  const timer = setInterval(scan, 150);
  const stop = () => {
    watch.disconnect();
    clearInterval(timer);
  };
  view[`${binding}:stop`] = stop;
  scan();
}

type LoadingReport = { document: string; shown: number[] };
