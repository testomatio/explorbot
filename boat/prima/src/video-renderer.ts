import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import { globalDir } from '../../../src/global-config.ts';
import { VideoEditor } from './video-editor.ts';

const VERSION = '0.1.0';
// printed by .github/workflows/build-prima-video.yml for the release of this version
const CHECKSUMS: Record<string, string> = {};
const RELEASES = 'https://github.com/testomatio/explorbot/releases/download';
const ERROR_LINES = 12;

export class VideoRenderer {
  private binDir: string;
  private releases: string;
  private checksums: Record<string, string>;
  private platform: string;

  constructor(options: VideoRendererOptions = {}) {
    this.binDir = options.binDir || path.join(globalDir(), 'bin');
    this.releases = options.releases || RELEASES;
    this.checksums = options.checksums || CHECKSUMS;
    this.platform = options.platform || `${process.platform}-${process.arch}`;
  }

  async ensure(): Promise<string> {
    const own = process.env.EXPLORBOT_VIDEO_RENDERER;
    if (own) {
      if (existsSync(own)) return own;
      throw new Error(`PRIMA_CLI_VIDEO_RENDERER names a file that does not exist: ${own}`);
    }

    const checksum = this.checksums[this.platform];
    if (!checksum) throw new Error(`--style needs the prima-video renderer, and ${VERSION} has no build for ${this.platform}. prima video without --style works here; PRIMA_CLI_VIDEO_RENDERER takes the path of a renderer you built yourself.`);

    const binary = path.join(this.binDir, `prima-video-${VERSION}`);
    if (existsSync(binary)) return binary;
    await this.download(binary, checksum);
    return binary;
  }

  render(binary: string, dir: string, output: string): void {
    const lossless = path.join(dir, 'out.mkv');
    try {
      const run = spawnSync(binary, ['--project', dir, 'render', '-o', lossless], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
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
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not download the video renderer: ${url} answered ${response.status}`);
    const content = Buffer.from(await response.arrayBuffer());
    const actual = createHash('sha256').update(content).digest('hex');
    if (actual !== checksum) throw new Error(`The downloaded video renderer was discarded: its SHA-256 is ${actual}, expected ${checksum}. ${url}`);

    mkdirSync(this.binDir, { recursive: true });
    const partial = `${binary}.${process.pid}`;
    writeFileSync(partial, content);
    chmodSync(partial, 0o755);
    renameSync(partial, binary);
  }
}

interface VideoRendererOptions {
  binDir?: string;
  releases?: string;
  checksums?: Record<string, string>;
  platform?: string;
}
