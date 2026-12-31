import { beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type VideoClip, VideoEditor } from '../src/video/video-editor.ts';
import { type VideoCheck, VideoProject } from '../src/video/video-project.ts';

class FixedSizeEditor extends VideoEditor {
  probe() {
    return { width: 1200, height: 800, duration: 10 };
  }

  stills(): Array<[number, number]> {
    return [];
  }
}

let dir = '';
let recording = '';

beforeEach(() => {
  const root = mkdtempSync(path.join(tmpdir(), 'prima-project-'));
  dir = path.join(root, 'checkout-video');
  recording = path.join(root, 'video.webm');
  writeFileSync(recording, 'recording');
});

function write(clip: Partial<VideoClip> = {}, checks: VideoCheck[] = []) {
  new VideoProject(dir, new FixedSizeEditor()).write({ title: 'Checkout', subtitle: '', end: [] }, [{ number: '0001', title: 'do', file: recording, ...clip }], checks, 'guide');
  return JSON.parse(readFileSync(path.join(dir, 'storyboard.json'), 'utf-8'));
}

describe('VideoProject', () => {
  test('describes each recording by its played segments', () => {
    const events = [{ source: 'network' as const, error: true, text: 'POST /api/orders 500' }];
    const { title, clips } = write({
      caption: 'Pay for the order',
      speed: 2,
      hold: 1.5,
      stepTime: 1,
      segments: [
        { start: 0, end: 1, url: '/cart', events, done: 0.6 },
        { start: 8, end: Number.POSITIVE_INFINITY, caption: 'The order is paid', done: 9, area: true, target: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 }, zoom: 1.4 },
      ],
    });

    expect(title).toBe('Checkout');
    expect(clips).toEqual([
      {
        number: '0001',
        file: '0001.webm',
        width: 1200,
        height: 800,
        segments: [
          { start: 0, end: 1, speed: 2, caption: 'Pay for the order', url: '/cart', events, hold: 0, target: null, zoom: 0, focus: false, acted: 0.3, area: false, element: null, transition: { kind: 'fade', seconds: 0.24 } },
          { start: 8, end: 10, speed: 4, caption: 'The order is paid', url: '', events: [], hold: 1.5, target: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 }, zoom: 1.4, focus: false, acted: 0.25, area: true, element: null, transition: { kind: 'fade', seconds: 0.24 } },
        ],
      },
    ]);
    expect(readFileSync(path.join(dir, 'footage', '0001.webm'), 'utf-8')).toBe('recording');
  });

  test('a recording without segments plays whole', () => {
    expect(write().clips[0].segments).toEqual([{ start: 0, end: 10, speed: 1, caption: '', url: '', events: [], hold: 0, target: null, zoom: 0, focus: false, acted: 0, area: false, element: null, transition: { kind: 'fade', seconds: 0.24 } }]);
  });

  test('keeps the status of every check', () => {
    const checks = ['passed', 'failed', 'contradiction', 'unverified'].map((status) => ({ number: '0002', text: status, status, evidence: '' }));

    expect(write({}, checks).checks).toEqual(checks);
  });

  test('a second run renews the recordings and keeps edited scenes', () => {
    write();
    const scene = path.join(dir, 'scenes', 'title.svg');
    const design = path.join(dir, 'design.json');
    writeFileSync(scene, '<g />');
    writeFileSync(design, '{}');
    write({ number: '0002' });

    expect(readFileSync(scene, 'utf-8')).toBe('<g />');
    expect(readFileSync(design, 'utf-8')).toBe('{}');
    expect(existsSync(path.join(dir, 'footage', '0001.webm'))).toBe(false);
    expect(existsSync(path.join(dir, 'footage', '0002.webm'))).toBe(true);
  });

  test('every scene of the design has its template', () => {
    write();
    const { scenes } = JSON.parse(readFileSync(path.join(dir, 'design.json'), 'utf-8'));

    for (const { template } of scenes) expect(existsSync(path.join(dir, 'scenes', `${template}.svg`))).toBe(true);
  });

  test('a style guide joins the general rules with those of the style', () => {
    const guide = VideoProject.styleGuide('presentation');

    expect(guide).toContain('# Editing a styled Prima video');
    expect(guide).toContain('# Presentation');
    expect(() => VideoProject.styleGuide('unknown')).toThrow('use presentation');
  });
});
