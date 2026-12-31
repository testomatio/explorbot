const ACTIONS = ['click', 'dblclick', 'tap', 'check', 'uncheck', 'setChecked', 'fill', 'selectOption', 'hover'];
const MOUSE_ACTIONS = ['click', 'dblclick'];
const LOOKUP_TIMEOUT = 2000;
const REPEAT_WINDOW_MS = 3000;
const DWELL_MS = 450;
const GLIDE_LIMIT_MS = 1500;
const HOVER_DWELL_MS = 200;

export class ScreencastPointer {
  private static pages = new Map<object, ScreencastPointer>();
  private static originals = new Map<object, Record<string, unknown>>();

  private page: any;
  private marks: PointerMark[];
  private at: Point | null = null;
  private last: { key: string; time: number } | null = null;
  private busy = false;
  private mouse: Record<string, (...args: any[]) => Promise<unknown>> = {};

  private constructor(page: any, marks: PointerMark[]) {
    this.page = page;
    this.marks = marks;
  }

  static async attach(page: any, marks: PointerMark[]): Promise<ScreencastPointer> {
    const pointer = new ScreencastPointer(page, marks);
    ScreencastPointer.pages.set(page, pointer);
    await ScreencastPointer.patch(page);
    pointer.leadMouse();
    return pointer;
  }

  async detach(): Promise<void> {
    ScreencastPointer.pages.delete(this.page);
    Object.assign(this.page.mouse, this.mouse);
    if (!ScreencastPointer.pages.size) ScreencastPointer.unpatch();
    await this.page.evaluate(drawPointer, { op: 'remove' }).catch(() => {});
  }

  async lead(target: any, action: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    await this.reach(target, action)
      .catch(() => {})
      .finally(() => {
        this.busy = false;
      });
  }

  private async reach(target: any, action: string): Promise<void> {
    const mark = await measure(target);
    if (!mark) return;
    const view = await viewSize(this.page);
    let pointed: PointerMark | null = null;
    if (view?.width) {
      const { x, y, width, height } = mark.box;
      pointed = { time: performance.now(), target: { x: x / view.width, y: y / view.height, width: width / view.width, height: height / view.height } };
      this.marks.push(pointed);
    }
    try {
      const now = Date.now();
      if (this.last?.key === mark.key && now - this.last.time < REPEAT_WINDOW_MS) {
        this.last.time = now;
        return;
      }
      const hover = action === 'hover';
      let dwell = DWELL_MS;
      if (hover) dwell = HOVER_DWELL_MS;
      await this.page.evaluate(drawPointer, { op: 'travel', from: this.at, to: mark.point, kind: mark.kind, travel: travelTime(this.at, mark.point), dwell });
      this.at = mark.point;
      this.last = { key: mark.key, time: Date.now() };
      if (hover) return;
      await this.page.evaluate(drawPointer, { op: 'press' });
    } finally {
      if (pointed) pointed.done = performance.now();
    }
  }

  private leadMouse(): void {
    const mouse = this.page.mouse;
    for (const name of MOUSE_ACTIONS) {
      const original = mouse[name];
      this.mouse[name] = original;
      mouse[name] = async (x: number, y: number, ...rest: unknown[]) => {
        await this.lead({ point: { x, y }, page: this.page }, name);
        return original.call(mouse, x, y, ...rest);
      };
    }
  }

  private static async patch(page: any): Promise<void> {
    const frame = Object.getPrototypeOf(page.mainFrame());
    const handle = await page.$('html');
    const element = Object.getPrototypeOf(handle);
    await handle.dispose();
    ScreencastPointer.wrap(frame, function (this: any, selector: string) {
      return { pointer: ScreencastPointer.pages.get(this.page()), target: this.locator(selector).first() };
    });
    ScreencastPointer.wrap(element, async function (this: any) {
      const owner = await this.ownerFrame().catch(() => null);
      return { pointer: ScreencastPointer.pages.get(owner?.page()), target: this };
    });
  }

  private static wrap(proto: any, resolve: (this: any, ...args: any[]) => Lead | Promise<Lead>): void {
    if (ScreencastPointer.originals.has(proto)) return;
    const originals: Record<string, unknown> = {};
    ScreencastPointer.originals.set(proto, originals);
    for (const name of ACTIONS) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      originals[name] = original;
      proto[name] = async function (this: any, ...args: any[]) {
        const { pointer, target } = await resolve.apply(this, args);
        await pointer?.lead(target, name);
        return original.apply(this, args);
      };
    }
    const scroll = proto.scrollIntoViewIfNeeded;
    if (typeof scroll !== 'function') return;
    originals.scrollIntoViewIfNeeded = scroll;
    proto.scrollIntoViewIfNeeded = async function (this: any, ...args: any[]) {
      const { pointer } = await resolve.apply(this, args);
      if (pointer) await this.evaluate(glideIntoView, GLIDE_LIMIT_MS).catch(() => {});
      return scroll.apply(this, args);
    };
  }

  private static unpatch(): void {
    for (const [proto, originals] of ScreencastPointer.originals) Object.assign(proto, originals);
    ScreencastPointer.originals.clear();
  }
}

/** Runs a script in the page now and in every document it loads after, until the returned handle is disposed */
export async function onEveryPage<T>(page: any, script: (arg: T) => void, arg: T): Promise<{ dispose(): Promise<void> }> {
  const handle = await page.addInitScript(script, arg);
  await page.evaluate(script, arg).catch(() => {});
  return handle;
}

/** The size of the page in page pixels: the emulated viewport, or the window when nothing is emulated */
export async function viewSize(page: any): Promise<{ width: number; height: number } | null> {
  return page.viewportSize() || (await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => null));
}

export function travelTime(from: Point | null, to: Point): number {
  if (!from) return 450;
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  return Math.round(Math.min(750, Math.max(450, 400 + distance * 0.35)));
}

async function measure(target: any): Promise<Mark | null> {
  if (target.point) return measurePoint(target.page, target.point);
  await target.scrollIntoViewIfNeeded({ timeout: LOOKUP_TIMEOUT }).catch(() => {});
  const box = await target.boundingBox({ timeout: LOOKUP_TIMEOUT }).catch(() => null);
  if (!box) return null;
  const part: ControlPart | null = await target.evaluate(readControl).catch(() => null);
  return markOf(box, part);
}

async function measurePoint(page: any, point: Point): Promise<Mark | null> {
  const fallback = markOf({ x: point.x - 1, y: point.y - 1, width: 2, height: 2 }, null);
  const handle = await page.evaluateHandle(({ x, y }: Point) => document.elementFromPoint(x, y), point).catch(() => null);
  const element = handle?.asElement();
  if (!element) return fallback;
  const box = await element.boundingBox().catch(() => null);
  const part: ControlPart | null = await element.evaluate(readControl).catch(() => null);
  await handle.dispose();
  if (!box) return fallback;
  return markOf(box, part);
}

/** Scrolls an element out of sight into the middle of its scroll areas the way a person would, so a recording shows the page move instead of jump. Steps on timers rather than animation frames, so a page in the background still gets there. Self-contained, because it runs in the page */
function glideIntoView(element: Element, limit: number): Promise<void> {
  const box = element.getBoundingClientRect();
  let hidden = box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth;
  const areas: Element[] = [];
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const scrolls = ['auto', 'scroll', 'overlay'].includes(style.overflowY) || ['auto', 'scroll', 'overlay'].includes(style.overflowX);
    if (!scrolls) continue;
    areas.push(parent);
    const frame = parent.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom || box.left < frame.left || box.right > frame.right) hidden = true;
  }
  if (!hidden) return Promise.resolve();
  const page = document.scrollingElement || document.documentElement;
  if (!areas.includes(page)) areas.push(page);
  const from = areas.map((area) => [area.scrollLeft, area.scrollTop]);
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  const to = areas.map((area) => [area.scrollLeft, area.scrollTop]);
  areas.forEach((area, index) => area.scrollTo({ left: from[index][0], top: from[index][1], behavior: 'instant' as ScrollBehavior }));
  const distance = Math.max(...areas.map((_, index) => Math.hypot(to[index][0] - from[index][0], to[index][1] - from[index][1])));
  const duration = Math.min(limit, Math.max(450, 300 + distance * 0.6));
  const started = performance.now();
  return new Promise((resolve) => {
    const step = () => {
      const p = Math.min(1, (performance.now() - started) / duration);
      let eased = 1 - (-2 * p + 2) ** 3 / 2;
      if (p < 0.5) eased = 4 * p ** 3;
      areas.forEach((area, index) => area.scrollTo({ left: from[index][0] + (to[index][0] - from[index][0]) * eased, top: from[index][1] + (to[index][1] - from[index][1]) * eased, behavior: 'instant' as ScrollBehavior }));
      if (p < 1) {
        setTimeout(step, 16);
        return;
      }
      resolve();
    };
    step();
  });
}

function markOf(box: { x: number; y: number; width: number; height: number }, part: ControlPart | null): Mark {
  let control: Box = box;
  let point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  let kind = 'arrow';
  if (part) {
    control = { x: box.x + part.x, y: box.y + part.y, width: part.width, height: part.height };
    point = { x: control.x + control.width / 2, y: control.y + control.height / 2 };
    if (part.rest) point = { x: box.x + part.rest.x, y: box.y + part.rest.y };
    kind = part.kind;
  }
  return { point: { x: Math.round(point.x), y: Math.round(point.y) }, kind, box: control, key: [control.x, control.y, control.width, control.height].map(Math.round).join(':') };
}

function readControl(el: Element): ControlPart {
  const CONTROL = 'button, a, input, select, textarea, summary, label, [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=option], [contenteditable=""], [contenteditable=true]';
  const doc = el.ownerDocument;
  const view = doc.defaultView as Window;
  let control = el;
  for (let e: Element | null = el, i = 0; e && i < 6 && e !== doc.body; i++, e = e.parentElement) {
    if (!e.matches(CONTROL)) continue;
    control = e;
    break;
  }
  const own = el.getBoundingClientRect();
  let b = control.getBoundingClientRect();
  if (b.width * b.height > view.innerWidth * view.innerHeight * 0.4) {
    control = el;
    b = own;
  }
  let kind = 'arrow';
  for (let e: Element | null = el, i = 0; e && i < 8 && e !== doc.body; i++, e = e.parentElement) {
    const cursor = view.getComputedStyle(e).cursor;
    if (cursor === 'pointer') kind = 'hand';
    if (cursor === 'text' || cursor === 'vertical-text') kind = 'ibeam';
    if (cursor && cursor !== 'auto' && cursor !== 'default') break;
  }
  const tag = control.tagName;
  const type = (control.getAttribute('type') || 'text').toLowerCase();
  if (kind === 'arrow' && tag === 'A' && control.hasAttribute('href')) kind = 'hand';
  if (tag === 'TEXTAREA' || (control as HTMLElement).isContentEditable) kind = 'ibeam';
  if (tag === 'INPUT' && ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(type)) kind = 'ibeam';

  let rest: { x: number; y: number } | null = null;
  const walk = doc.createTreeWalker(control, NodeFilter.SHOW_TEXT);
  let left = Number.POSITIVE_INFINITY;
  let right = -1;
  let bottom = -1;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim()) continue;
    const range = doc.createRange();
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) {
      if (!r.width) continue;
      right = Math.max(right, r.right);
      left = Math.min(left, r.left);
      bottom = Math.max(bottom, r.bottom);
    }
  }
  const middle = b.top + b.height * 0.55;
  if (right >= 0 && kind !== 'ibeam') rest = { x: (left + right) / 2, y: Math.min(b.bottom - 2, bottom + 2) };
  if (right >= 0 && kind !== 'ibeam' && left - b.left >= 22) rest = { x: b.left + (left - b.left) / 2, y: middle };
  if (right >= 0 && kind !== 'ibeam' && b.right - right >= 22) rest = { x: Math.min(b.right - 12, right + 14), y: middle };
  if (rest) rest = { x: rest.x - own.left, y: rest.y - own.top };
  return { x: b.left - own.left, y: b.top - own.top, width: b.width, height: b.height, kind, rest };
}

async function drawPointer(op: any): Promise<void> {
  const KEY = Symbol.for('prima.pointer');
  const SIZE = 30;
  const INK = '#1b1c26';
  const POP = 'cubic-bezier(.34, 1.56, .64, 1)';
  const SHAPES: Record<string, { hot: [number, number]; svg: string }> = {
    arrow: { hot: [4, 2], svg: `<path d="M4 2l6.5 16 2.2-6.3L19 9.5z" fill="${INK}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/>` },
    ibeam: { hot: [12, 12], svg: `<path d="M9 3.5h6M9 20.5h6M12 3.5v17" fill="none" stroke="#fff" stroke-width="4.4" stroke-linecap="round"/><path d="M9 3.5h6M9 20.5h6M12 3.5v17" fill="none" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>` },
    hand: { hot: [9.5, 2], svg: handSvg() },
  };
  const w = window as any;
  let s = w[KEY];
  if (op.op === 'remove') {
    s?.host.remove();
    delete w[KEY];
    return;
  }
  if (!s?.host.isConnected) s = w[KEY] = build();
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  if (op.op === 'press') {
    s.shape.animate([{ transform: 'scale(1)', easing: 'cubic-bezier(.2, .7, .4, 1)' }, { transform: 'scale(.86)', offset: 0.32, easing: POP }, { transform: 'scale(1)' }], { duration: 380 });
    return wait(120);
  }

  if (!s.shown) {
    let start = op.from;
    if (!start) start = { x: op.to.x - 90, y: op.to.y + 70 };
    s.at = start;
    place(start);
    s.shown = true;
    if (op.from) s.hand.style.opacity = '1';
    if (!op.from) {
      await s.hand.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, fill: 'forwards' }).finished;
      s.hand.style.opacity = '1';
    }
  }
  const from = s.at;
  const to = op.to;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  setTimeout(() => setShape(op.kind), Math.max(0, op.travel - 120));
  if (length >= 2) {
    let nx = -(to.y - from.y) / length;
    let ny = (to.x - from.x) / length;
    if (ny > 0 || (ny === 0 && nx > 0)) {
      nx = -nx;
      ny = -ny;
    }
    const bow = Math.min(60, 0.06 * length);
    const frames = [];
    for (let i = 0; i <= 24; i++) {
      const b = i / 24;
      const lift = bow * 4 * b * (1 - b);
      frames.push({ transform: `translate(${from.x + (to.x - from.x) * b + nx * lift}px, ${from.y + (to.y - from.y) * b + ny * lift}px)` });
    }
    await s.hand.animate(frames, { duration: op.travel, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'forwards' }).finished;
  }
  place(to);
  s.at = to;
  await wait(op.dwell);

  function build() {
    const host = document.createElement('prima-pointer');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;contain:strict';
    const root = host.attachShadow({ mode: 'closed' });
    const scale = SIZE / 24;
    const shapes = Object.entries(SHAPES)
      .map(([kind, g]) => `<svg data-kind="${kind}" viewBox="0 0 24 24" style="left:${-g.hot[0] * scale}px;top:${-g.hot[1] * scale}px">${g.svg}</svg>`)
      .join('');
    root.innerHTML = `<style>
      .hand{position:fixed;left:0;top:0;width:0;height:0;opacity:0;will-change:transform}
      .shape{position:absolute;left:0;top:0;transform-origin:0 0;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
      svg{position:absolute;width:${SIZE}px;height:${SIZE}px;display:block;opacity:0;overflow:visible}
      svg.on{opacity:1}
    </style><div class="hand"><div class="shape">${shapes}</div></div>`;
    document.documentElement.appendChild(host);
    const state = { host, hand: root.querySelector('.hand'), shape: root.querySelector('.shape'), shown: false, at: null };
    state.shape?.querySelector('[data-kind="arrow"]')?.classList.add('on');
    return state;
  }

  function place(p: { x: number; y: number }) {
    for (const a of s.hand.getAnimations()) a.cancel();
    s.hand.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }

  function setShape(kind: string) {
    for (const svg of s.shape.querySelectorAll('svg')) svg.classList.toggle('on', svg.dataset.kind === kind);
  }

  function handSvg() {
    const fingers = [
      [9.5, 3.6, 9.5, 12.5, 3.2],
      [12.7, 9.2, 12.7, 13.5, 3.2],
      [15.9, 10.2, 15.9, 14, 3.2],
      [19, 11.6, 19, 14.5, 3],
    ];
    const palm = 'M7.9 12.2H20.5V16.2Q20.5 21.5 15.2 21.5H12.6Q9.8 21.5 8.5 19.5L5.3 14.4Q4.7 13.2 5.8 12.7Q6.9 12.3 7.9 13.6Z';
    const lines = (color: string, extra: number) => fingers.map(([x1, y1, x2, y2, width]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width + extra}" stroke-linecap="round"/>`).join('');
    const gaps = [11.1, 14.3, 17.45].map((x, i) => `<line x1="${x}" y1="${[10.4, 11.2, 12.4][i]}" x2="${x}" y2="13.6" stroke="${INK}" stroke-width=".9" stroke-linecap="round"/>`).join('');
    return `<path d="${palm}" fill="${INK}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>${lines(INK, 2.4)}<path d="${palm}" fill="#fff"/>${lines('#fff', 0)}${gaps}`;
  }
}

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
type Mark = { point: Point; kind: string; key: string; box: Box };
type ControlPart = { x: number; y: number; width: number; height: number; kind: string; rest: Point | null };
type Lead = { pointer: ScreencastPointer | undefined; target: any };

/** where the pointer went, when it set off and, once there, when it was done showing the action */
export type PointerMark = { time: number; target: Box; done?: number };
