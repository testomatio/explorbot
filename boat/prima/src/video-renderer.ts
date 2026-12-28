import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import { boatEnvName, videoRendererPath } from '../../../src/config.ts';
import { globalDir } from '../../../src/global-config.ts';
import { VideoEditor } from './video-editor.ts';

const VERSION = '0.1.0';
// printed by .github/workflows/build-prima-video.yml for the release of this version
const CHECKSUMS: Record<string, string> = {};
const RELEASES = 'https://github.com/testomatio/explorbot/releases/download';
const ERROR_LINES = 12;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const RENDER_TIMEOUT_MS = 30 * 60 * 1000;

export class VideoRenderer {
  private binDir: string;
  private releases: string;
  private checksums: Record<string, string>;
  private platform: string;
  private downloadTimeout: number;

  constructor(options: VideoRendererOptions = {}) {
    this.binDir = options.binDir || path.join(globalDir(), 'bin');
    this.releases = options.releases || RELEASES;
    this.checksums = options.checksums || CHECKSUMS;
    this.platform = options.platform || `${process.platform}-${process.arch}`;
    this.downloadTimeout = options.downloadTimeout || DOWNLOAD_TIMEOUT_MS;
  }

  async ensure(): Promise<string> {
    const own = videoRendererPath();
    if (own) return own;

    const checksum = this.checksums[this.platform];
    if (!checksum) throw new Error(`--style needs the prima-video renderer, and ${VERSION} has no build for ${this.platform}. prima video without --style works here; ${boatEnvName('EXPLORBOT_VIDEO_RENDERER')} takes the path of a renderer you built yourself.`);

    const binary = path.join(this.binDir, `prima-video-${VERSION}`);
    if (existsSync(binary)) return binary;
    await this.download(binary, checksum);
    return binary;
  }

  render(binary: string, dir: string, output: string): void {
    const lossless = path.join(dir, 'out.mkv');
    try {
      const run = spawnSync(binary, ['--project', dir, 'render', '-o', lossless], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, timeout: RENDER_TIMEOUT_MS });
      if ((run.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') throw new Error(`The video renderer did not finish within ${RENDER_TIMEOUT_MS / 60000} minutes and was stopped`);
      if (run.error) throw new Error(`The video renderer could not start: ${run.error.message}`);
      if (run.status !== 0) throw new Error(`The video renderer failed:\n${run.stderr.trim().split('\n').slice(-ERROR_LINES).join('\n')}`);
      // fframes repeats a timestamp every few frames, so the frames are timed by their rate
      new VideoEditor().toWebm(lossless, output);
    } finally {
      rmSync(lossless, { force: true });
    }
  }

  private async download(binary: string, checksum: string): Promise<void> {
    const url = `${this.releases}/prima-video-${VERSION}/prima-video-${this.platform}`;
    let content: Buffer;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(this.downloadTimeout) });
      if (!response.ok) throw new Error(`Could not download the video renderer: ${url} answered ${response.status}`);
      content = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if ((error as Error).name !== 'TimeoutError') throw error;
      throw new Error(`Could not download the video renderer within ${this.downloadTimeout / 1000} s: ${url}`);
    }
    const actual = createHash('sha256').update(content).digest('hex');
    if (actual !== checksum) throw new Error(`The downloaded video renderer was discarded: its SHA-256 is ${actual}, expected ${checksum}. ${url}`);

    mkdirSync(this.binDir, { recursive: true });
    const partial = `${binary}.${process.pid}`;
    try {
      writeFileSync(partial, content);
      chmodSync(partial, 0o755);
      renameSync(partial, binary);
    } finally {
      rmSync(partial, { force: true });
    }
  }
}

interface VideoRendererOptions {
  binDir?: string;
  releases?: string;
  checksums?: Record<string, string>;
  platform?: string;
  downloadTimeout?: number;
}
