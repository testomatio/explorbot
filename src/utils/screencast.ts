import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { ScreencastLoading } from './screencast-loading.ts';
import { type PointerMark, ScreencastPointer, onEveryPage, viewSize } from './screencast-pointer.ts';

const ACTION_SHOWN_MS = 250;
const FRAME_WAIT_MS = 2000;
export const RECORDING_FPS = 30;
/** where a page keeps the caption a `pw` function shows, so the command that ran it can take it away */
export const CAPTION_KEY = '__primaCaption';

export class Screencast {
  private static recordedPages = new WeakSet<object>();

  readonly path: string;
  readonly marks: PointerMark[] = [];
  private page: any;
  private pointer: ScreencastPointer | null = null;
  private loading: ScreencastLoading | null = null;
  private blurScript: { dispose(): Promise<void> } | null = null;
  private blurred: string[] = [];

  constructor(page: any, path: string) {
    this.page = page;
    this.path = path;
  }

  static isRecording(page: any): boolean {
    return Screencast.recordedPages.has(page);
  }

  /** The size of the frames the browser draws for the page: larger than the page when the browser was started with more device pixels per page pixel */
  static async frameSize(page: any): Promise<{ width: number; height: number } | null> {
    const devtools = await page
      .context()
      .newCDPSession(page)
      .catch(() => null);
    if (!devtools) return null;
    try {
      const frame = new Promise<any>((resolve) => {
        devtools.once('Page.screencastFrame', resolve);
        setTimeout(() => resolve(null), FRAME_WAIT_MS);
      });
      await devtools.send('Page.startScreencast', { format: 'png' });
      const drawn = await frame;
      if (!drawn) return null;
      const png = Buffer.from(drawn.data, 'base64');
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    } finally {
      await devtools.send('Page.stopScreencast').catch(() => {});
      await devtools.detach().catch(() => {});
    }
  }

  /** A screenshot of a page being recorded. Playwright's own one redraws the page at another scale for a moment, and that frame lands in the recording as a small picture on gray; this one leaves the drawing alone. A browser drawing more device pixels than the page has gives a larger picture, brought down to the size of the page */
  static async screenshot(page: any, path: string): Promise<void> {
    const devtools = await page
      .context()
      .newCDPSession(page)
      .catch(() => null);
    if (!devtools) {
      await page.screenshot({ path });
      return;
    }
    try {
      const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, toPageSize(Buffer.from(data, 'base64'), await viewSize(page)));
    } finally {
      await devtools.detach().catch(() => {});
    }
  }

  /** spinners: selectors of what this site shows while it loads, beside the common signs */
  async start(options: Record<string, unknown> = {}, pointer = false, blur: string[] = [], spinners: string[] = []): Promise<void> {
    await this.blur(blur);
    const size = options.size || (await Screencast.frameSize(this.page)) || (await viewSize(this.page)) || undefined;
    await this.page.screencast.start({ fps: RECORDING_FPS, ...options, path: this.path, size });
    Screencast.recordedPages.add(this.page);
    if (pointer) {
      this.pointer = await ScreencastPointer.attach(this.page, this.marks);
      this.loading = await ScreencastLoading.attach(this.page, spinners).catch(() => null);
      return;
    }
    await this.page.screencast.showActions({ position: 'top-left', duration: ACTION_SHOWN_MS }).catch(() => {});
  }

  /** The --blur selectors that match nothing on the page now */
  async missedBlur(): Promise<string[]> {
    if (!this.blurred.length) return [];
    return this.page.evaluate((selectors: string[]) => selectors.filter((selector) => !document.querySelector(selector)), this.blurred).catch(() => []);
  }

  /** When the page only showed it was loading, in performance.now() time */
  loadingSpans(): Array<[number, number]> {
    return this.loading?.spans(this.marks) || [];
  }

  async showChapter(title: string): Promise<void> {
    await this.page.screencast.showChapter(title);
  }

  async stop(): Promise<void> {
    Screencast.recordedPages.delete(this.page);
    try {
      await this.pointer?.detach();
      this.pointer = null;
      await this.loading?.detach();
      await this.page.screencast.stop();
    } finally {
      await this.unblur();
    }
  }

  private async blur(selectors: string[]): Promise<void> {
    if (!selectors.length) return;
    const invalid = await this.page.evaluate(invalidSelectors, selectors);
    if (invalid.length) throw new Error(`--blur takes CSS selectors: ${invalid.map((selector: string) => `"${selector}"`).join(', ')} is not one`);
    this.blurred = selectors;
    const css = `${selectors.join(', ')} { filter: blur(8px) !important; clip-path: inset(0 round 8px) !important; background-color: rgba(128, 128, 128, 0.22) !important; }`;
    this.blurScript = await onEveryPage(this.page, addBlurStyle, css);
  }

  private async unblur(): Promise<void> {
    if (!this.blurScript) return;
    const script = this.blurScript;
    this.blurScript = null;
    await script.dispose().catch(() => {});
    await this.page.evaluate(removeBlurStyle).catch(() => {});
  }
}

/** Takes away the caption a `pw` function showed. Self-contained, because its source is sent along with the function */
export async function clearCaption(page: any, key = CAPTION_KEY): Promise<void> {
  const shown = page?.[key];
  if (!shown) return;
  page[key] = null;
  await shown.dispose().catch(() => {});
}

/** The caption `pw` functions show with caption(text) while recording: the dark plate at the foot of the frame that styled videos use. Self-contained, because its source is sent along with the function */
export function captionHtml(text: string): string {
  const safe = text.split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;');
  return `<div style="position:fixed;left:50%;bottom:3.7vh;transform:translateX(-50%);max-width:62vw;padding:1.2vh 2.6vh;border-radius:1.3vh;background:rgba(27,28,32,0.88);color:#fff;font:500 3.1vh/1.3 Inter,system-ui,sans-serif;text-align:center">${safe}</div>`;
}

function toPageSize(png: Buffer, view: { width: number; height: number } | null): Buffer {
  if (!view?.width || png.readUInt32BE(16) <= view.width) return png;
  const drawn = PNG.sync.read(png);
  const small = new PNG({ width: view.width, height: view.height });
  const across = drawn.width / view.width;
  const down = drawn.height / view.height;
  for (let y = 0; y < view.height; y++) {
    const top = Math.floor(y * down);
    const bottom = Math.min(drawn.height, Math.max(top + 1, Math.floor((y + 1) * down)));
    for (let x = 0; x < view.width; x++) {
      const left = Math.floor(x * across);
      const right = Math.min(drawn.width, Math.max(left + 1, Math.floor((x + 1) * across)));
      const sum = [0, 0, 0, 0];
      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const from = (row * drawn.width + column) * 4;
          for (let channel = 0; channel < 4; channel++) sum[channel] += drawn.data[from + channel];
        }
      }
      const count = (bottom - top) * (right - left);
      const to = (y * view.width + x) * 4;
      for (let channel = 0; channel < 4; channel++) small.data[to + channel] = Math.round(sum[channel] / count);
    }
  }
  return PNG.sync.write(small);
}

function invalidSelectors(selectors: string[]): string[] {
  return selectors.filter((selector) => {
    try {
      document.querySelector(selector);
      return false;
    } catch {
      return true;
    }
  });
}

function addBlurStyle(css: string): void {
  const add = () => {
    if (document.getElementById('prima-recording-blur')) return true;
    const root = document.head || document.documentElement;
    if (!root) return false;
    const style = document.createElement('style');
    style.id = 'prima-recording-blur';
    style.textContent = css;
    root.appendChild(style);
    return true;
  };
  if (add()) return;
  // a new document has no root yet when its init scripts run
  const watch = new MutationObserver(() => {
    if (add()) watch.disconnect();
  });
  watch.observe(document, { childList: true, subtree: true });
}

function removeBlurStyle(): void {
  document.getElementById('prima-recording-blur')?.remove();
}
