import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';

const DROP_STALE_FRAMES = 'mpdecimate=hi=64*48:lo=64*24:frac=0.5';
const STILL_HOLD_SECONDS = 1;
const FPS = 25;
const MIN_SEGMENT_SECONDS = 0.05;
const ENDING_SECONDS = 0.12;
const ENCODING = ['-c:v', 'libvpx', '-crf', '10', '-b:v', '2M', '-deadline', 'good', '-cpu-used', '5', '-threads', '4'];

export class VideoEditor {
  static requireFfmpeg(): void {
    if (!spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error) return;
    throw new Error('Video needs ffmpeg on PATH. Install it (apt install ffmpeg, brew install ffmpeg, winget install ffmpeg) and run again.');
  }

  render(clips: VideoClip[], output: string): { used: VideoClip[]; still: VideoClip[] } {
    VideoEditor.requireFfmpeg();
    const used = clips.filter((clip) => this.hasMotion(clip.file));
    const still = clips.filter((clip) => !used.includes(clip));
    if (!used.length) return { used, still };

    const workDir = mkdtempSync(path.join(tmpdir(), 'prima-video-'));
    try {
      const recordings = used.map((clip) => this.probe(clip.file));
      const chains: string[] = [];
      const joined: string[] = [];
      used.forEach((clip, index) => {
        const segments = (clip.segments || []).map((segment) => ({ ...segment, end: Math.min(segment.end, recordings[index].duration) })).filter((segment) => segment.end - segment.start >= MIN_SEGMENT_SECONDS);
        if (!segments.length) segments.push({ start: 0, end: recordings[index].duration });
        const labels = segments.map((_, part) => `s${index}_${part}`);
        chains.push(`[${index}:v]split=${segments.length}${labels.map((label) => `[${label}]`).join('')}`);
        segments.forEach((segment, part) => {
          chains.push(`[${labels[part]}]${this.segmentFilter(clip, segment, recordings[0], labels[part], workDir, part === segments.length - 1)}[v${labels[part]}]`);
          joined.push(`[v${labels[part]}]`);
        });
      });
      const graph = `${chains.join(';')};${joined.join('')}concat=n=${joined.length}:v=1:a=0,fps=${FPS},tpad=stop_mode=clone:stop_duration=${STILL_HOLD_SECONDS}[out]`;

      mkdirSync(path.dirname(output), { recursive: true });
      this.ffmpeg([...used.flatMap((clip) => ['-i', clip.file]), '-filter_complex', graph, '-map', '[out]', ...ENCODING, output]);
      return { used, still };
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  private segmentFilter(clip: VideoClip, segment: VideoSegment, size: { width: number; height: number }, label: string, workDir: string, last: boolean): string {
    const { width, height } = size;
    const textBase = path.join(workDir, label);
    const length = segment.end - segment.start;
    let speed = clip.speed || 1;
    if (clip.stepTime && length > clip.stepTime) speed *= length / clip.stepTime;

    const source = [`trim=start=${segment.start}:end=${segment.end}`, 'setpts=PTS-STARTPTS', `scale=${width}:${height}:force_original_aspect_ratio=decrease`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`, 'setsar=1', `fps=${FPS}`, `split[${label}m][${label}e]`];
    const moving = [DROP_STALE_FRAMES, `setpts='if(eq(N\\,0)\\,0\\,PREV_OUTPTS+min(PTS-PREV_INPTS\\,${STILL_HOLD_SECONDS}/TB))'`];
    const ending = [`trim=start=${Math.max(0, length - ENDING_SECONDS)}`, 'setpts=PTS-STARTPTS'];

    const filters = ['concat=n=2:v=1:a=0'];
    if (speed !== 1) filters.push(`setpts=PTS/${speed}`);
    filters.push(`fps=${FPS}`);
    if (last && clip.hold) filters.push(`tpad=stop_mode=clone:stop_duration=${clip.hold}`);
    let color = 'black@0.75';
    if (segment.alert) color = '0xB00020@0.85';
    segment.overlay?.forEach((line, index) => {
      writeFileSync(`${textBase}-overlay-${index}.txt`, line, 'utf-8');
      filters.push(`drawtext=textfile='${textBase}-overlay-${index}.txt':expansion=none:fontsize=h/36:fontcolor=white:box=1:boxcolor=${color}:boxborderw=8:x=w/40:y=h/40+${index}*h/22`);
    });
    const caption = segment.caption || clip.caption;
    if (caption) {
      writeFileSync(`${textBase}-caption.txt`, caption, 'utf-8');
      filters.push(`drawtext=textfile='${textBase}-caption.txt':expansion=none:fontsize=h/22:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=14:x=(w-text_w)/2:y=h-text_h-h/12`);
    }
    return `${source.join(',')};[${label}m]${moving.join(',')}[${label}a];[${label}e]${ending.join(',')}[${label}b];[${label}a][${label}b]${filters.join(',')}`;
  }

  private hasMotion(file: string): boolean {
    const frames = this.ffmpeg(['-i', file, '-an', '-vf', DROP_STALE_FRAMES, '-frames:v', '2', '-f', 'framemd5', '-']);
    return frames.split('\n').filter((line) => line.trim() && !line.startsWith('#')).length > 1;
  }

  private probe(file: string): { width: number; height: number; duration: number } {
    const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], { encoding: 'utf-8' });
    const { streams, format } = JSON.parse(probe.stdout || '{}');
    const [stream] = streams || [];
    if (!stream || !(Number(format?.duration) > 0)) throw new Error(`ffprobe could not read the video size and length of ${file}`);
    return { width: stream.width, height: stream.height, duration: Number(format.duration) };
  }

  private ffmpeg(args: string[]): string {
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status === 0) return run.stdout;
    throw new Error(`ffmpeg failed: ${run.stderr || run.error?.message}`);
  }
}

export interface VideoClip {
  number: string;
  title: string;
  file: string;
  caption?: string;
  speed?: number;
  hold?: number;
  stepTime?: number;
  segments?: VideoSegment[];
}

export interface VideoSegment {
  start: number;
  end: number;
  step?: number;
  caption?: string;
  overlay?: string[];
  alert?: boolean;
}
