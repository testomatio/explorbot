import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'cross-spawn';
import type { PresetSettings } from './video-preset.ts';
import type { TimelineEvent, TimelineStep } from './video-timeline.ts';

// Limits below hold for any preset: they come from how Prima records, not from how a video should look
// drops frames that repeat the one before: tuned to the VP8 recordings of Playwright, whose noise is below these thresholds
const DROP_STALE_FRAMES = 'mpdecimate=hi=64*48:lo=64*24:frac=0.5';
// a piece shorter than two recorded frames cannot be seen
const MIN_SEGMENT_SECONDS = 0.05;
// two pieces closer than two recorded frames play on, with no cut to see or to put a transition on
export const MIN_CUT_SECONDS = 0.06;
// stills are found in a small copy of the recording, where only pixels that change by more than STILL_LEVELS count, so the encoder's own flicker never does and the result is the same at any recording size
const STILL_WIDTH = 640;
const STILL_LEVELS = 10;
// above a blinking text caret, below the pointer moving
const STILL_NOISE = 0.0001;
// the contact sheet is for a quick look: twelve pictures an agent can read in one image
const SHEET = { across: 4, down: 3, width: 480 };

export class VideoEditor {
  constructor(private preset: PresetSettings) {}

  static requireFfmpeg(): void {
    if (!spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error) return;
    throw new Error('Video needs ffmpeg on PATH. Install it (apt install ffmpeg, brew install ffmpeg, winget install ffmpeg) and run again.');
  }

  render(clips: VideoClip[], output: string): { used: VideoClip[]; still: VideoClip[] } {
    VideoEditor.requireFfmpeg();
    const { used, still } = this.byMotion(clips);
    if (!used.length) return { used, still };
    const { frames, encoding, waits } = this.preset;

    const workDir = mkdtempSync(path.join(tmpdir(), 'prima-video-'));
    try {
      const recordings = used.map((clip) => this.probe(clip.file));
      const chains: string[] = [];
      const joined: string[] = [];
      used.forEach((clip, index) => {
        const segments = this.playedSegments(clip, recordings[index].duration);
        const labels = segments.map((_, part) => `s${index}_${part}`);
        chains.push(`[${index}:v]split=${segments.length}${labels.map((label) => `[${label}]`).join('')}`);
        segments.forEach((segment, part) => {
          chains.push(`[${labels[part]}]${this.segmentFilter(clip, segment, recordings[0], labels[part], workDir, part === segments.length - 1)}[v${labels[part]}]`);
          joined.push(`[v${labels[part]}]`);
        });
      });
      const graph = `${chains.join(';')};${joined.join('')}concat=n=${joined.length}:v=1:a=0,fps=${frames.fps},tpad=stop_mode=clone:stop_duration=${waits.lastFrameSeconds}[out]`;

      mkdirSync(path.dirname(output), { recursive: true });
      this.ffmpeg([
        ...used.flatMap((clip) => ['-i', clip.file]),
        '-filter_complex',
        graph,
        '-map',
        '[out]',
        '-c:v',
        'libvpx-vp9',
        '-crf',
        String(encoding.crf),
        '-b:v',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-deadline',
        'good',
        '-cpu-used',
        String(encoding.cpuUsed),
        '-row-mt',
        '1',
        '-tile-columns',
        '2',
        '-threads',
        '8',
        output,
      ]);
      return { used, still };
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  byMotion(clips: VideoClip[]): { used: VideoClip[]; still: VideoClip[] } {
    const used = clips.filter((clip) => this.hasMotion(clip.file));
    return { used, still: clips.filter((clip) => !used.includes(clip)) };
  }

  /** The segments as far as the recording goes, with the moments the page only showed it was loading cut out */
  playedSegments(clip: VideoClip, duration: number): VideoSegment[] {
    const segments: VideoSegment[] = [];
    for (const segment of clip.segments || []) keepPieces(segments, withoutLoading({ ...segment, end: Math.min(segment.end, duration) }, clip.loading || []));
    if (!segments.length) segments.push({ start: 0, end: duration });
    return segments;
  }

  segmentSpeed(clip: VideoClip, segment: VideoSegment): number {
    const speed = segment.speed || clip.speed || 1;
    const length = segment.end - segment.start;
    if (clip.stepTime && length > clip.stepTime) return (speed * length) / clip.stepTime;
    return speed;
  }

  probe(file: string): { width: number; height: number; duration: number } {
    const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], { encoding: 'utf-8' });
    const { streams, format } = JSON.parse(probe.stdout || '{}');
    const [stream] = streams || [];
    if (!stream || !(Number(format?.duration) > 0)) throw new Error(`ffprobe could not read the video size and length of ${file}`);
    return { width: stream.width, height: stream.height, duration: Number(format.duration) };
  }

  /** Writes the frames of each segment as pictures into a numbered folder and gives how many there are */
  takeApart(file: string, segments: Array<{ start: number; end: number }>, dir: string): number[] {
    const { fps } = this.preset.frames;
    const labels = segments.map((_, index) => `[s${index}]`);
    const chains = segments.map(({ start, end }, index) => `${labels[index]}trim=start=${start}:end=${Math.max(end, start + 1 / fps)},setpts=PTS-STARTPTS[o${index}]`);
    const outputs = segments.flatMap((_, index) => {
      mkdirSync(path.join(dir, String(index)), { recursive: true });
      return ['-map', `[o${index}]`, '-q:v', '2', path.join(dir, String(index), '%05d.jpg')];
    });
    this.ffmpeg(['-i', file, '-filter_complex', `[0:v]fps=${fps},split=${segments.length}${labels.join('')};${chains.join(';')}`, ...outputs]);
    return segments.map((_, index) => readdirSync(path.join(dir, String(index))).length);
  }

  /** A contact sheet: pictures evenly spread over a video, in reading order */
  sheet(video: string, output: string): void {
    const { across, down, width } = SHEET;
    const { duration } = this.probe(video);
    this.ffmpeg(['-i', video, '-vf', `fps=${(across * down) / duration},scale=${width}:-2,tile=${across}x${down}`, '-frames:v', '1', '-q:v', '3', output]);
  }

  /** Spans of a recording where nothing on screen changes for as long as the preset calls a still, in seconds */
  stills(file: string, duration: number): Array<[number, number]> {
    const changes = `scale=${STILL_WIDTH}:-2:flags=area,format=yuv420p,tblend=all_mode=difference,lutyuv=y='if(gt(val\\,${STILL_LEVELS})\\,255\\,0)':u=128:v=128`;
    const printed = this.ffmpeg(['-i', file, '-an', '-vf', `${changes},freezedetect=n=${STILL_NOISE}:d=${this.preset.stills.seconds},metadata=mode=print:file=-`, '-f', 'null', '-']);
    const spans: Array<[number, number]> = [];
    for (const line of printed.split('\n')) {
      const [key, value] = line.trim().split('=');
      if (key === 'lavfi.freezedetect.freeze_start') spans.push([Number(value), duration]);
      if (key === 'lavfi.freezedetect.freeze_end' && spans.length) spans[spans.length - 1][1] = Number(value);
    }
    return spans;
  }

  /** The segments with every wait in them cut down to a beat: a cut inside a step dissolves quickly. A step that only goes on showing the picture the step before it ended on is left out, unless it brings its own caption */
  withoutStills(segments: VideoSegment[], stills: Array<[number, number]>): VideoSegment[] {
    const beat = this.preset.stills;
    const kept: VideoSegment[] = [];
    let endedStill: [number, number] | null = null;
    for (const segment of segments) {
      const covering = stills.find(([start, stop]) => start <= segment.start && stop >= segment.end);
      const previous = kept[kept.length - 1];
      if (covering && covering === endedStill && previous?.caption === segment.caption) {
        passHold(kept, segment);
        continue;
      }

      const parts: VideoSegment[] = [];
      let from = segment.start;
      let end = segment.end;
      endedStill = null;
      for (const still of stills) {
        const start = Math.max(still[0], from);
        const stop = Math.min(still[1], end);
        if (stop - start < beat.seconds) continue;
        if (stop >= end) {
          end = Math.min(end, start + beat.keptAtEnd);
          endedStill = still;
          break;
        }
        if (start > from) parts.push({ ...segment, start: from, end: start + beat.keptBefore, hold: 0 });
        from = stop - beat.keptAfter;
      }
      if (covering) endedStill = covering;
      parts.push({ ...segment, start: from, end });
      keepPieces(kept, parts);
    }
    return kept;
  }

  private segmentFilter(clip: VideoClip, segment: VideoSegment, size: { width: number; height: number }, label: string, workDir: string, last: boolean): string {
    const { width, height } = size;
    const { frames, waits, caption: plate, events: log } = this.preset;
    const textBase = path.join(workDir, label);
    const length = segment.end - segment.start;
    const speed = this.segmentSpeed(clip, segment);

    const source = [`trim=start=${segment.start}:end=${segment.end}`, 'setpts=PTS-STARTPTS', `scale=${width}:${height}:force_original_aspect_ratio=decrease`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`, 'setsar=1', `fps=${frames.fps}`, `split[${label}m][${label}e]`];
    const moving = [DROP_STALE_FRAMES, `setpts='if(eq(N\\,0)\\,0\\,PREV_OUTPTS+min(PTS-PREV_INPTS\\,${waits.longestSeconds}/TB))'`];
    const ending = [`trim=start=${Math.max(0, length - waits.endingSeconds)}`, 'setpts=PTS-STARTPTS'];

    const filters = ['concat=n=2:v=1:a=0'];
    if (speed !== 1) filters.push(`setpts=PTS/${speed}`);
    filters.push(`fps=${frames.fps}`);
    let hold = segment.hold || 0;
    if (last) hold += clip.hold || 0;
    if (hold) filters.push(`tpad=stop_mode=clone:stop_duration=${hold}`);
    let box = log.box;
    if (segment.alert) box = log.alertBox;
    segment.events?.forEach((event, index) => {
      writeFileSync(`${textBase}-overlay-${index}.txt`, event.text, 'utf-8');
      filters.push(`drawtext=textfile='${textBase}-overlay-${index}.txt':expansion=none:fontsize=h*${log.size}:fontcolor=${log.color}:box=1:boxcolor=${box}:boxborderw=${log.padding}:x=w*${log.left}:y=h*(${log.top}+${index}*${log.lineHeight})`);
    });
    const caption = segment.caption || clip.caption;
    if (caption) {
      writeFileSync(`${textBase}-caption.txt`, caption, 'utf-8');
      filters.push(`drawtext=textfile='${textBase}-caption.txt':expansion=none:fontsize=h*${plate.size}:fontcolor=${plate.color}:box=1:boxcolor=${plate.box}:boxborderw=${plate.padding}:x=(w-text_w)/2:y=h-text_h-h*${plate.bottom}`);
    }
    return `${source.join(',')};[${label}m]${moving.join(',')}[${label}a];[${label}e]${ending.join(',')}[${label}b];[${label}a][${label}b]${filters.join(',')}`;
  }

  private hasMotion(file: string): boolean {
    const frames = this.ffmpeg(['-i', file, '-an', '-vf', DROP_STALE_FRAMES, '-frames:v', '2', '-f', 'framemd5', '-']);
    return frames.split('\n').filter((line) => line.trim() && !line.startsWith('#')).length > 1;
  }

  private ffmpeg(args: string[]): string {
    const run = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status === 0) return run.stdout;
    throw new Error(`ffmpeg failed: ${run.stderr || run.error?.message}`);
  }
}

/** A piece left out hands its hold to the piece kept before it, so the video still rests where it was asked to */
function passHold(kept: VideoSegment[], left: VideoSegment): void {
  const previous = kept[kept.length - 1];
  if (!left.hold || !previous) return;
  previous.hold = (previous.hold || 0) + left.hold;
}

/** The pieces of one segment: a piece too short to show hands its hold on, and only the first piece shown moves in with the segment's transition, as a cut inside it dissolves */
function keepPieces(kept: VideoSegment[], pieces: VideoSegment[]): void {
  let entered = false;
  for (const piece of pieces) {
    if (piece.end - piece.start < MIN_SEGMENT_SECONDS) {
      passHold(kept, piece);
      continue;
    }
    if (!entered) {
      entered = true;
      kept.push(piece);
      continue;
    }
    const { transition, ...rest } = piece;
    kept.push(rest);
  }
}

/** Only the last piece holds */
function withoutLoading(segment: VideoSegment, loading: Array<[number, number]>): VideoSegment[] {
  const parts: VideoSegment[] = [];
  let from = segment.start;
  for (const [start, end] of loading) {
    if (end <= from || start >= segment.end) continue;
    if (start > from) parts.push({ ...segment, start: from, end: start, hold: 0 });
    from = end;
  }
  parts.push({ ...segment, start: Math.min(from, segment.end), end: segment.end });
  return parts;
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
  /** seconds of the recording when the page only showed it was loading, cut out of its segments */
  loading?: Array<[number, number]>;
}

export interface VideoSegment {
  start: number;
  end: number;
  step?: number;
  caption?: string;
  url?: string;
  alert?: boolean;
  events?: TimelineEvent[];
  target?: TimelineStep['target'];
  /** the target is an area `--zoom` gave, not the element the step acted on */
  area?: boolean;
  /** the element the step acted on, kept when the target is an area */
  element?: TimelineStep['target'];
  /** second of the recording when the step's action was done */
  done?: number;
  speed?: number;
  hold?: number;
  zoom?: number;
  focus?: boolean;
  transition?: { kind: string; seconds: number };
}
