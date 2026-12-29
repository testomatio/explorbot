import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type Browser, type Page, chromium } from 'playwright';
import { VideoEditor } from '../../boat/prima/src/video/video-editor.ts';
import { VideoPreset } from '../../boat/prima/src/video/video-preset.ts';
import { PLAYER_DIR, VideoProject } from '../../boat/prima/src/video/video-project.ts';

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;
let seconds = 0;

class FixedSizeEditor extends VideoEditor {
  probe() {
    return { width: 1920, height: 1080, duration: 6 };
  }

  stills(): Array<[number, number]> {
    return [];
  }
}

beforeAll(async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'prima-player-'));
  const recording = path.join(root, 'video.webm');
  writeFileSync(recording, '');
  const project = new VideoProject(path.join(root, 'project'), VideoPreset.load('presentation'));
  const button = { x: 0.4, y: 0.92, width: 0.1, height: 0.05 };
  const segments = [
    { start: 0, end: 2, caption: 'Open <the> cart' },
    { start: 3, end: 6, caption: 'Pay', target: button, zoom: 2, focus: true, events: [{ source: 'network' as const, error: true, text: 'POST /orders 500' }] },
  ];
  const checks = [
    { number: '0002', text: 'the order is paid', status: 'failed', evidence: '' },
    { number: '0002', text: 'the cart is empty', status: 'passed', evidence: '' },
  ];
  const board = project.write({ title: 'Checkout', subtitle: 'Three clicks', end: ['Shop'] }, [{ number: '0001', title: 'do', file: recording, segments }], checks, new FixedSizeEditor(project.preset.settings));
  seconds = board.seconds;
  const clips = board.clips.map((clip) => ({ ...clip, segments: clip.segments.map((segment, folder) => ({ ...segment, folder, frames: 90 })) }));

  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === '/storyboard.json') return Response.json({ ...board, clips });
      if (pathname.startsWith('/frames/')) {
        const name = pathname.split('/').slice(-2).join('-');
        return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#9cf"/><text x="300" y="300" font-size="200">${name}</text></svg>`, { headers: { 'content-type': 'image/svg+xml' } });
      }
      const file = Bun.file(path.join(project.dir, pathname));
      if (await file.exists()) return new Response(file);
      return new Response(Bun.file(path.join(PLAYER_DIR, pathname)));
    },
  });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`${server.url}index.html`);
  await page.waitForFunction(() => (window as any).__hf?.duration > 0);
});

afterAll(async () => {
  await browser?.close();
  server?.stop(true);
});

function seek(time: number) {
  return page.evaluate(async (at) => {
    (window as any).__hf.seek(at);
    await (window as any).__hfWaitForSeekCompletion();
    await new Promise(requestAnimationFrame);
  }, time);
}

describe('video player', () => {
  test('gives the engine the length of the storyboard', async () => {
    expect(await page.evaluate(() => (window as any).__hf.duration)).toBeCloseTo(seconds, 5);
  });

  test('a frame depends on its time alone, whatever was drawn before it', async () => {
    const times = [0.4, 3.1, 4.5, 6.1, 8, 10.5, seconds - 0.2];
    const forwards: Buffer[] = [];
    for (const time of times) {
      await seek(time);
      forwards.push(await page.screenshot());
    }
    for (const [index, time] of [...times.entries()].reverse()) {
      await seek(time);
      expect(forwards[index].equals(await page.screenshot())).toBe(true);
    }
  });

  test('shows captions as written, raises one that would cover its element, and marks failed requests', async () => {
    await seek(4.5);
    expect(await page.locator('.caption').innerText()).toBe('Open <the> cart');
    expect(await page.locator('.caption.raised').count()).toBe(0);
    await seek(8);
    expect(await page.locator('.caption.raised').innerText()).toBe('Pay');
    expect(await page.locator('.event.error').innerText()).toBe('POST /orders 500');
    expect(await page.locator('.focus').isVisible()).toBe(true);
  });

  test('a check that did not pass says so in words', async () => {
    await seek(seconds - 5);
    expect(await page.locator('.results .count').innerText()).toContain('1/2');
    expect(await page.locator('li.failed').innerText()).toContain('Failed');
  });

  test('the cover hands the screen over to the recording without a jump', async () => {
    const edge = () => page.locator('.screen img, .footage').first().boundingBox();
    await seek(3.8 - 1 / 30);
    const before = await edge();
    await seek(3.8);
    const after = await edge();
    expect(Math.abs(before!.width - after!.width)).toBeLessThan(12);
    expect(Math.abs(before!.x - after!.x)).toBeLessThan(6);
  });
});
