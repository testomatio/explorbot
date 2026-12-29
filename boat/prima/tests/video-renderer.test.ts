import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { VideoRenderer } from '../src/video/video-renderer.ts';

const own = process.env.EXPLORBOT_VIDEO_RENDERER;
let dir = '';

beforeAll(() => {
  // biome-ignore lint/performance/noDelete: an env variable set to undefined becomes a string
  delete process.env.EXPLORBOT_VIDEO_RENDERER;
});

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'prima-renderer-')));
});

afterAll(() => {
  if (own) process.env.EXPLORBOT_VIDEO_RENDERER = own;
});

describe('VideoRenderer', () => {
  test('finds the binary in the npm package of this platform', () => {
    const bin = path.join(dir, 'node_modules/@testomatio/prima-video-linux-x64/bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(path.join(bin, '../package.json'), '{"name":"@testomatio/prima-video-linux-x64","version":"0.1.0"}');
    writeFileSync(path.join(bin, 'prima-video'), '');

    expect(new VideoRenderer('linux-x64', path.join(dir, 'index.js')).locate()).toBe(path.join(bin, 'prima-video'));
  });

  test('without the package says which one is missing and that the plain video still works', () => {
    const renderer = new VideoRenderer('win32-x64', path.join(dir, 'index.js'));

    expect(() => renderer.locate()).toThrow('@testomatio/prima-video-win32-x64 is not installed');
    expect(() => renderer.locate()).toThrow('prima video without --style works here');
  });

  test('a renderer named in the environment is used instead of the package', () => {
    process.env.EXPLORBOT_VIDEO_RENDERER = import.meta.path;
    try {
      expect(new VideoRenderer('win32-x64').locate()).toBe(import.meta.path);
      process.env.EXPLORBOT_VIDEO_RENDERER = path.join(dir, 'missing');
      expect(() => new VideoRenderer().locate()).toThrow('does not exist');
    } finally {
      // biome-ignore lint/performance/noDelete: an env variable set to undefined becomes a string
      delete process.env.EXPLORBOT_VIDEO_RENDERER;
    }
  });

  test('a failed render reports what the renderer said and leaves no file behind', () => {
    const output = path.join(dir, 'out.webm');

    expect(() => new VideoRenderer().render(process.execPath, dir, output)).toThrow('The video renderer failed');
    expect(() => new VideoRenderer().render(path.join(dir, 'missing'), dir, output)).toThrow('could not start');
    expect(existsSync(output)).toBe(false);
  });
});
