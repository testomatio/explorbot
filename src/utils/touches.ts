const seenBy = new WeakMap<object, Touch[]>();

export async function watchTouches(context: any): Promise<void> {
  if (!context?.exposeBinding || seenBy.has(context)) return;

  const touches: Touch[] = [];
  seenBy.set(context, touches);
  await context.exposeBinding(BINDING, (_source: unknown, touch: Touch) => touches.push(touch));
  await context.addInitScript(reportTouches, BINDING);
  for (const page of context.pages()) {
    await page.evaluate(reportTouches, BINDING).catch(() => {});
  }
}

export function withTargets<T extends { endedAt?: number }>(context: object | undefined, steps: T[], startedAt: number): Array<T & { target?: TouchTarget }> {
  const touches = (context && seenBy.get(context)?.splice(0)) || [];
  let since = performance.timeOrigin + startedAt;
  return steps.map((step) => {
    const until = performance.timeOrigin + (step.endedAt || 0);
    const touch = touches.find(({ at }) => at > since && at <= until);
    since = until;
    if (!touch) return step;
    return { ...step, target: touch.target };
  });
}

const BINDING = '__explorbotTouch';

function reportTouches(binding: string): void {
  const scope = window as any;
  if (window !== window.top || scope.__explorbotTouches) return;
  scope.__explorbotTouches = true;

  const report = (event: Event) => {
    const element = event.composedPath()[0];
    if (!(element instanceof Element)) return;
    // A field sends its change as it is left: that belongs to no step
    if (event.type === 'change' && event.isTrusted && !element.matches(':focus')) return;
    const box = element.getBoundingClientRect();
    const target = { url: location.href, x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x, top: box.y, width: box.width, height: box.height };
    if (event instanceof PointerEvent) {
      target.x = event.clientX;
      target.y = event.clientY;
    }
    target.x += scrollX;
    target.left += scrollX;
    target.y += scrollY;
    target.top += scrollY;
    scope[binding]({ target, at: Date.now() });
  };
  for (const type of ['pointerdown', 'focusin', 'change']) window.addEventListener(type, report, true);
}

export interface TouchTarget {
  url: string;
  x: number;
  y: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Touch {
  target: TouchTarget;
  at: number;
}
