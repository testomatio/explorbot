import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'cross-spawn';
import { globalDir } from '../../../../src/global-config.ts';
import type { VideoEditor } from './video-editor.ts';
import { PLAYER_DIR, type Storyboard, type VideoProject } from './video-project.ts';

const ENGINE = '@hyperframes/engine';
// pinned: HyperFrames changes its engine API between minor versions
const ENGINE_VERSION = '0.10.81';
const BROWSER = 'chromium-headless-shell';
// for any preset: a video of a few minutes takes a few minutes to draw, so a longer run is stuck
const RENDER_TIMEOUT_MS = 30 * 60 * 1000;
// for any preset: what a page picture loses at 95 is not seen after VP9 encodes it, and it is captured faster than png
const CAPTURE = { format: 'jpeg', quality: 95 };

/** Draws a video project frame by frame with the capture and encoding engine of HyperFrames. The page it films is boat/prima/video/player */
export class VideoRenderer {
  constructor(
    private installedFrom = import.meta.url,
    private home = path.join(globalDir(), 'video-editor', ENGINE_VERSION)
  ) {}

  locate(): string {
    for (const from of [this.installedFrom, path.join(this.home, 'index.js')]) {
      try {
        return createRequire(from).resolve(ENGINE);
      } catch {}
    }
    throw new Error('--style needs the video editor, which is not installed with Prima. Run: prima-cli install video-editor. prima video without --style works without it.');
  }

  /** The engine alone, without the browser its installer downloads and the optional packages it does without here */
  install(): string[] {
    mkdirSync(this.home, { recursive: true });
    const npm = spawnSync('npm', ['install', '--prefix', this.home, '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', `${ENGINE}@${ENGINE_VERSION}`], { encoding: 'utf-8' });
    if (npm.error || npm.status !== 0) throw new Error(`npm could not install ${ENGINE}@${ENGINE_VERSION}: ${npm.error?.message || npm.stderr.trim()}`);
    const installed = [`installed ${ENGINE} ${ENGINE_VERSION} in ${this.home}`];
    if (this.browser()) return installed;

    const cli = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');
    const browser = spawnSync(process.execPath, [cli, 'install', BROWSER], { encoding: 'utf-8' });
    if (browser.status !== 0) throw new Error(`Playwright could not install ${BROWSER}: ${browser.error?.message || browser.stderr.trim()}`);
    return [...installed, `installed ${BROWSER}, the browser videos are drawn in`];
  }

  async render(project: VideoProject, storyboard: Storyboard, output: string, editor: VideoEditor): Promise<void> {
    await this.filmed(project, storyboard, editor, async (engine, url, stage, config) => {
      const { frames, encoding, canvas } = project.preset.settings;
      const fps = { num: frames.fps, den: 1 };
      const total = Math.round(storyboard.seconds * frames.fps);
      const signal = AbortSignal.timeout(RENDER_TIMEOUT_MS);
      const file = path.join(stage, 'video.webm');
      const encoder = await engine.spawnStreamingEncoder(file, { ...canvas, fps, codec: 'vp9', quality: encoding.crf, vp9CpuUsed: encoding.cpuUsed, pixelFormat: 'yuv420p', imageFormat: CAPTURE.format }, signal, config);
      const order = engine.createFrameReorderBuffer(0, total);
      const tasks = engine.distributeFramesInterleaved(total, engine.calculateOptimalWorkers(total, undefined, config), path.join(stage, 'work'));
      try {
        await engine.executeParallelCapture(
          url,
          path.join(stage, 'work'),
          tasks,
          { ...canvas, ...CAPTURE, fps },
          () => null,
          signal,
          undefined,
          async (index: number, picture: Buffer) => {
            await order.waitForFrame(index);
            if (!(await encoder.writeFrame(picture))) throw new Error(encoder.getExitError() || 'ffmpeg stopped');
            order.advanceTo(index + 1);
          },
          config
        );
      } catch (error) {
        order.abort(error as Error);
        await encoder.close();
        throw error;
      }
      const encoded = await encoder.close();
      if (!encoded.success) throw new Error(encoded.error);
      copyFileSync(file, output);
    });
  }

  /** Single frames of the video as pictures, at moments given in seconds or percent */
  async pictures(project: VideoProject, storyboard: Storyboard, moments: string[], editor: VideoEditor): Promise<string[]> {
    const times = moments.flatMap((value) => value.split(',')).map((moment) => momentSeconds(moment.trim(), storyboard.seconds));
    const files: string[] = [];
    await this.filmed(project, storyboard, editor, async (engine, url, stage, config) => {
      const { frames, canvas } = project.preset.settings;
      const session = await engine.createCaptureSession(url, path.join(stage, 'work'), { ...canvas, format: 'png', fps: { num: frames.fps, den: 1 } }, null, config);
      try {
        await engine.initializeSession(session);
        mkdirSync(path.join(project.dir, 'frames'), { recursive: true });
        for (const time of times) {
          const index = Math.min(Math.round(time * frames.fps), Math.round(storyboard.seconds * frames.fps) - 1);
          const { buffer } = await engine.captureFrameToBuffer(session, index, index / frames.fps);
          const file = path.join(project.dir, 'frames', `${time.toFixed(2)}s.png`);
          writeFileSync(file, buffer);
          files.push(file);
        }
      } finally {
        await engine.closeCaptureSession(session);
      }
    });
    return files;
  }

  private async filmed(project: VideoProject, storyboard: Storyboard, editor: VideoEditor, film: (engine: any, url: string, stage: string, config: any) => Promise<void>): Promise<void> {
    const engine = await import(pathToFileURL(this.locate()).href);
    const stage = mkdtempSync(path.join(tmpdir(), 'prima-stage-'));
    let server: { url: string; close(): void } | null = null;
    try {
      this.setStage(project, storyboard, stage, editor);
      server = await engine.createFileServer({ projectDir: stage, port: 0 });
      const config = engine.resolveConfig({ browserGpuMode: 'software' });
      const chromePath = this.browser();
      if (chromePath) config.chromePath = chromePath;
      await film(engine, server!.url, stage, config);
    } catch (error) {
      throw new Error(`The video could not be drawn: ${(error as Error).message}`);
    } finally {
      server?.close();
      rmSync(stage, { recursive: true, force: true });
    }
  }

  /** What the engine films: the project, the player and the recordings taken apart into pictures */
  private setStage(project: VideoProject, storyboard: Storyboard, stage: string, editor: VideoEditor): void {
    const heavy = ['footage', 'frames'].map((name) => path.join(project.dir, name));
    cpSync(project.dir, stage, { recursive: true, filter: (source) => !heavy.includes(source) });
    cpSync(PLAYER_DIR, stage, { recursive: true });
    writeFileSync(path.join(stage, 'preset.json'), JSON.stringify(project.preset.settings), 'utf-8');
    const clips = storyboard.clips.map((clip, index) => {
      const counts = editor.takeApart(path.join(project.dir, 'footage', clip.file), clip.segments, path.join(stage, 'frames', String(index)));
      return { ...clip, segments: clip.segments.map((segment, folder) => ({ ...segment, folder, frames: counts[folder] })) };
    });
    writeFileSync(path.join(stage, 'storyboard.json'), JSON.stringify({ ...storyboard, clips }), 'utf-8');
  }

  private browser(): string | undefined {
    const { registry } = createRequire(import.meta.url)('playwright-core/lib/coreBundle');
    const file = registry?.registry?.findExecutable(BROWSER)?.executablePath();
    if (file && existsSync(file)) return file;
    return undefined;
  }
}

function momentSeconds(moment: string, length: number): number {
  let time = Number.parseFloat(moment);
  if (moment.endsWith('%')) time = (time / 100) * length;
  if (time >= 0 && time <= length) return time;
  throw new Error(`--frames ${moment}: give seconds or percent of the video, which is ${length.toFixed(1)}s long, e.g. 4s,50%`);
}
