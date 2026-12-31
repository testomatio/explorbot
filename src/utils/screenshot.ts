import { Screencast } from './screencast.ts';

export async function installResizeGuard(context: any): Promise<void> {
  if (!context?.addInitScript) return;

  await context.addInitScript(guardResizeListeners);
  for (const page of context.pages()) {
    await page.evaluate(guardResizeListeners).catch(() => {});
  }
}

export async function viewportScreenshot(page: any, path: string, options: Record<string, unknown> = {}): Promise<{ image: Buffer; area: ScreenshotArea }> {
  const image = await page.screenshot({ path, ...options });
  return { image, area: await viewportArea(page) };
}

export async function fullPageScreenshot(page: any, path: string): Promise<ScreenshotArea | undefined> {
  if (Screencast.isRecording(page)) {
    await Screencast.screenshot(page, path);
    return viewportArea(page);
  }

  await page
    .evaluate(() => {
      (window as any).__explorbotFreezeResize = true;
    })
    .catch(() => {});

  try {
    await page.screenshot({ path, fullPage: true });
  } finally {
    await page.evaluate(releaseResizeAfterFrames).catch(() => {});
  }
}

function viewportArea(page: any): Promise<ScreenshotArea> {
  return page.evaluate(() => ({ url: location.href, x: scrollX, y: scrollY, width: innerWidth, height: innerHeight }));
}

function guardResizeListeners(): void {
  const scope = window as any;
  if (scope.__explorbotResizeGuard) return;
  scope.__explorbotResizeGuard = true;

  const wrappers = new WeakMap<object, EventListener>();
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;

  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, listener: any, options?: any) {
    if (type !== 'resize' || !listener || (this !== window && this !== window.visualViewport)) {
      return add.call(this, type, listener, options);
    }

    let wrapper = wrappers.get(listener);
    if (!wrapper) {
      wrapper = function (this: EventTarget, event: Event) {
        if (scope.__explorbotFreezeResize) return;
        if (typeof listener === 'function') return listener.call(this, event);
        return listener.handleEvent(event);
      };
      wrappers.set(listener, wrapper);
    }
    return add.call(this, type, wrapper, options);
  };

  EventTarget.prototype.removeEventListener = function (this: EventTarget, type: string, listener: any, options?: any) {
    return remove.call(this, type, (listener && wrappers.get(listener)) || listener, options);
  };
}

function releaseResizeAfterFrames(): Promise<void> {
  return new Promise((resolve) => {
    const release = () => {
      (window as any).__explorbotFreezeResize = false;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(release));
    setTimeout(release, 200);
  });
}

export interface ScreenshotArea {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
