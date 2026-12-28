import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { VideoRenderer } from '../src/video-renderer.ts';

const CONTENT = 'the linux build';
const checksums = { 'linux-x64': createHash('sha256').update(CONTENT).digest('hex') };
const requested: string[] = [];
const own = process.env.EXPLORBOT_VIDEO_RENDERER;
let server: ReturnType<typeof Bun.serve>;
let releases = '';
let binDir = '';

beforeAll(() => {
  // biome-ignore lint/performance/noDelete: an env variable set to undefined becomes a string
  delete process.env.EXPLORBOT_VIDEO_RENDERER;
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      requested.push(pathname);
      if (pathname.endsWith('linux-x64')) return new Response(CONTENT);
      if (pathname.endsWith('linux-arm64')) return new Promise<Response>(() => {});
      return new Response('', { status: 404 });
    },
  });
  releases = `http://localhost:${server.port}`;
});

beforeEach(() => {
  requested.length = 0;
  binDir = mkdtempSync(path.join(tmpdir(), 'prima-renderer-'));
});

afterAll(() => {
  server.stop(true);
  if (own) process.env.EXPLORBOT_VIDEO_RENDERER = own;
});

describe('VideoRenderer', () => {
  test('downloads the build of this platform once and makes it executable', async () => {
    const renderer = new VideoRenderer({ binDir, releases, checksums, platform: 'linux-x64' });
    const binary = await renderer.ensure();

    expect(readFileSync(binary, 'utf-8')).toBe(CONTENT);
    expect(statSync(binary).mode & 0o111).toBeGreaterThan(0);
    expect(await renderer.ensure()).toBe(binary);
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatch(/^\/prima-video-[\d.]+\/prima-video-linux-x64$/);
  });

  test('keeps nothing when the checksum differs', async () => {
    const renderer = new VideoRenderer({ binDir, releases, checksums: { 'linux-x64': 'other' }, platform: 'linux-x64' });

    await expect(renderer.ensure()).rejects.toThrow('SHA-256');
    expect(readdirSync(binDir)).toEqual([]);
  });

  test('names the address when the release has no such file', async () => {
    const renderer = new VideoRenderer({ binDir, releases, checksums: { 'darwin-arm64': 'any' }, platform: 'darwin-arm64' });

    await expect(renderer.ensure()).rejects.toThrow('answered 404');
  });

  test('gives up on a download that does not arrive in time and keeps nothing', async () => {
    const renderer = new VideoRenderer({ binDir, releases, checksums: { 'linux-arm64': 'any' }, platform: 'linux-arm64', downloadTimeout: 200 });

    await expect(renderer.ensure()).rejects.toThrow('within 0.2 s');
    expect(readdirSync(binDir)).toEqual([]);
  });

  test('a platform without a build is told that the plain video still works', async () => {
    const renderer = new VideoRenderer({ binDir, releases, checksums, platform: 'win32-x64' });

    await expect(renderer.ensure()).rejects.toThrow('prima video without --style works here');
    expect(requested).toEqual([]);
  });

  test('a renderer named in the environment is used instead of a download', async () => {
    process.env.EXPLORBOT_VIDEO_RENDERER = import.meta.path;
    try {
      expect(await new VideoRenderer({ binDir, releases, checksums, platform: 'win32-x64' }).ensure()).toBe(import.meta.path);
      process.env.EXPLORBOT_VIDEO_RENDERER = path.join(binDir, 'missing');
      await expect(new VideoRenderer({ binDir }).ensure()).rejects.toThrow('does not exist');
    } finally {
      // biome-ignore lint/performance/noDelete: an env variable set to undefined becomes a string
      delete process.env.EXPLORBOT_VIDEO_RENDERER;
    }
  });

  test('a failed render reports what the renderer said and leaves no file behind', () => {
    const output = path.join(binDir, 'out.webm');

    expect(() => new VideoRenderer().render(process.execPath, binDir, output)).toThrow('The video renderer failed');
    expect(() => new VideoRenderer().render(path.join(binDir, 'missing'), binDir, output)).toThrow('could not start');
    expect(existsSync(output)).toBe(false);
  });
});
