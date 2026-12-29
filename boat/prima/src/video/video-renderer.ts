import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import { boatEnvName, videoRendererPath } from '../../../../src/config.ts';
import { VideoEditor } from './video-editor.ts';

const PACKAGE = '@testomatio/prima-video';
const ERROR_LINES = 12;
const RENDER_TIMEOUT_MS = 30 * 60 * 1000;

export class VideoRenderer {
  constructor(
    private platform = `${process.platform}-${process.arch}`,
    private installedFrom = import.meta.url
  ) {}

  locate(): string {
    const own = videoRendererPath();
    if (own) return own;

    const name = `${PACKAGE}-${this.platform}`;
    try {
      return createRequire(this.installedFrom).resolve(`${name}/bin/prima-video`);
    } catch {
      throw new Error(
        `--style needs the prima-video renderer, and its package ${name} is not installed. It comes with prima on Linux and macOS, x64 and arm64, unless optional dependencies are left out. prima video without --style works here; ${boatEnvName('EXPLORBOT_VIDEO_RENDERER')} takes the path of a renderer you built yourself.`
      );
    }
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
}
