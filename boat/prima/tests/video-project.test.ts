import { beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type VideoClip, VideoEditor } from '../src/video/video-editor.ts';
import { VideoPreset } from '../src/video/video-preset.ts';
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
  dir = path.join(root, 'checkout-presentation');
  recording = path.join(root, 'video.webm');
  writeFileSync(recording, 'recording');
});

function write(clip: Partial<VideoClip> = {}, checks: VideoCheck[] = []) {
  const project = new VideoProject(dir, VideoPreset.load('presentation'));
  project.write({ title: 'Checkout', subtitle: '', end: [] }, [{ number: '0001', title: 'do', file: recording, ...clip }], checks, new FixedSizeEditor(project.preset.settings));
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
          { at: 0, seconds: 0.5, start: 0, end: 1, cut: true, speed: 2, caption: 'Pay for the order', url: '/cart', events, hold: 0, target: null, zoom: 0, focus: false, acted: 0.3, area: false, element: null, transition: { kind: 'fade', seconds: 0.24 } },
          { at: 0.5, seconds: 2, start: 8, end: 10, cut: true, speed: 4, caption: 'The order is paid', url: '', events: [], hold: 1.5, target: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 }, zoom: 1.4, focus: false, acted: 0.25, area: true, element: null, transition: { kind: 'fade', seconds: 0.24 } },
        ],
      },
    ]);
    expect(readFileSync(path.join(dir, 'footage', '0001.webm'), 'utf-8')).toBe('recording');
  });

  test('a recording without segments plays whole', () => {
    expect(write().clips[0].segments).toEqual([{ at: 0, seconds: 10, start: 0, end: 10, cut: true, speed: 1, caption: '', url: '', events: [], hold: 0, target: null, zoom: 0, focus: false, acted: 0, area: false, element: null, transition: { kind: 'fade', seconds: 0.24 } }]);
  });

  test('keeps the status of every check', () => {
    const checks = ['passed', 'failed', 'contradiction', 'unverified'].map((status) => ({ number: '0002', text: status, status, evidence: '' }));

    expect(write({}, checks).checks).toEqual(checks);
  });

  test('the scenes of the preset follow one another: one per recording, a page for every four checks, and an end card only when it has lines', () => {
    const check = { number: '0002', text: 'paid', status: 'passed', evidence: '' };
    const { scenes, seconds } = write({}, Array(5).fill(check));

    expect(scenes.map(({ scene, checks, clip, page }: any) => [scene, clip ?? page, checks?.length])).toEqual([
      ['cover', undefined, undefined],
      ['recording', 0, undefined],
      ['results', 0, 4],
      ['results', 1, 1],
    ]);
    for (const [index, scene] of scenes.slice(1).entries()) expect(scene.at).toBeCloseTo(scenes[index].at + scenes[index].seconds, 5);
    expect(seconds).toBeCloseTo(scenes[3].at + scenes[3].seconds, 5);
  });

  test('a second run renews the recordings, keeps edited files and applies the edited preset', () => {
    write();
    const scene = path.join(dir, 'scenes', 'cover.js');
    writeFileSync(scene, 'export default () => "";');
    writeFileSync(path.join(dir, 'preset.json'), '{ "transitions": { "default": { "kind": "cut", "seconds": 0 } } }');
    const { clips } = write({ number: '0002' });

    expect(readFileSync(scene, 'utf-8')).toBe('export default () => "";');
    expect(clips[0].segments[0].transition).toEqual({ kind: 'cut', seconds: 0 });
    expect(existsSync(path.join(dir, 'footage', '0001.webm'))).toBe(false);
    expect(existsSync(path.join(dir, 'footage', '0002.webm'))).toBe(true);
  });

  test('the guide joins how to edit a project with the rules of the style', () => {
    write();
    const guide = readFileSync(path.join(dir, 'STYLE.md'), 'utf-8');

    expect(guide).toContain('# Editing a styled Prima video');
    expect(guide).toContain('# Presentation');
  });
});
