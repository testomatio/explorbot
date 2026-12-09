const screencastPages = new WeakSet<object>();

export async function beginScreencast(page: any, options: Record<string, unknown>): Promise<void> {
  await page.screencast.start(options);
  screencastPages.add(page);
}

export async function endScreencast(page: any): Promise<void> {
  screencastPages.delete(page);
  await page.screencast.stop();
}

export async function installResizeGuard(context: any): Promise<void> {
  if (!context?.addInitScript) return;

  await context.addInitScript(guardResizeListeners);
  for (const page of context.pages()) {
    await page.evaluate(guardResizeListeners).catch(() => {});
  }
}

export async function fullPageScreenshot(page: any, path: string): Promise<void> {
  if (screencastPages.has(page)) {
    await page.screenshot({ path });
    return;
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
