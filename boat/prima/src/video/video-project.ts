import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_CUT_SECONDS, type VideoClip, type VideoEditor } from './video-editor.ts';
import type { PresetScene, VideoPreset } from './video-preset.ts';

export const PLAYER_DIR = fileURLToPath(new URL('../../video/player', import.meta.url));

export class VideoProject {
  readonly preset: VideoPreset;

  constructor(
    readonly dir: string,
    preset: VideoPreset
  ) {
    this.preset = preset.editedIn(dir);
  }

  get guide(): string {
    return path.join(this.dir, 'STYLE.md');
  }

  write(texts: { title: string; subtitle: string; end: string[] }, clips: VideoClip[], checks: VideoCheck[], editor: VideoEditor): Storyboard {
    mkdirSync(this.dir, { recursive: true });
    this.preset.copyTo(this.dir);

    const footage = path.join(this.dir, 'footage');
    rmSync(footage, { recursive: true, force: true });
    mkdirSync(footage);
    const stories = clips.map((clip) => this.storyClip(clip, footage, editor));
    const passed = checks.filter((check) => check.status === 'passed').length;
    const board = { ...texts, clips: stories, checks, passed, total: checks.length };
    const scenes = this.scenes(board);
    const last = scenes[scenes.length - 1];
    const storyboard = { ...board, scenes, seconds: last.at + last.seconds };
    writeFileSync(path.join(this.dir, 'storyboard.json'), JSON.stringify(storyboard, null, 2), 'utf-8');
    writeFileSync(this.guide, [readFileSync(path.join(PLAYER_DIR, 'GUIDE.md'), 'utf-8'), this.preset.styleGuide].join('\n\n'), 'utf-8');
    return storyboard;
  }

  /** The scenes the preset lists, one after another: one for every recording or page of check results, and none for a list that is empty */
  private scenes(board: Omit<Storyboard, 'scenes' | 'seconds'>): StoryScene[] {
    const scenes: StoryScene[] = [];
    let at = 0;
    const add = (entry: PresetScene, seconds: number, content: Partial<StoryScene> = {}) => {
      scenes.push({ scene: entry.scene, at, seconds, ...content });
      at += seconds;
    };
    for (const entry of this.preset.settings.scenes) {
      if (entry.each === 'clips') {
        board.clips.forEach((clip, index) => add(entry, entry.seconds + clip.segments.reduce((sum, segment) => sum + segment.seconds, 0), { clip: index }));
        continue;
      }
      if (entry.each === 'checks') {
        const perPage = entry.perPage || board.checks.length;
        for (let from = 0; from < board.checks.length; from += perPage) {
          const checks = board.checks.slice(from, from + perPage);
          add(entry, entry.seconds + (entry.secondsPerItem || 0) * checks.length, { checks, page: from / perPage });
        }
        continue;
      }
      if (entry.when && !(board as Record<string, any>)[entry.when]?.length) continue;
      add(entry, entry.seconds);
    }
    return scenes;
  }

  private storyClip(clip: VideoClip, footage: string, editor: VideoEditor): StoryClip {
    const { width, height, duration } = editor.probe(clip.file);
    const file = `${clip.number}${path.extname(clip.file)}`;
    copyFileSync(clip.file, path.join(footage, file));
    const played = editor.playedSegments(clip, duration);
    const pieces = editor.withoutStills(played, editor.stills(clip.file, duration));
    let at = 0;
    const segments = pieces.map((segment, index) => {
      const speed = editor.segmentSpeed(clip, segment);
      const plays = (segment.end - segment.start) / speed;
      let hold = segment.hold || 0;
      if (index === pieces.length - 1) hold += clip.hold || 0;
      const story = {
        at,
        seconds: plays + hold,
        start: segment.start,
        end: segment.end,
        cut: !index || segment.start - pieces[index - 1].end > MIN_CUT_SECONDS,
        speed,
        caption: segment.caption || clip.caption || '',
        url: segment.url || '',
        events: segment.events || [],
        hold,
        target: segment.target || null,
        zoom: segment.zoom || 0,
        focus: Boolean(segment.focus),
        acted: Math.min(Math.max((segment.done ?? segment.start) - segment.start, 0) / speed, plays),
        area: Boolean(segment.area),
        element: segment.element || null,
        transition: segment.transition || this.preset.settings.transitions.default,
      };
      at += story.seconds;
      return story;
    });
    return { number: clip.number, file, width, height, segments };
  }
}

export interface VideoCheck {
  number: string;
  text: string;
  status: string;
  evidence: string;
}

/** What the player in boat/prima/video/player draws, times in seconds of the video */
export interface Storyboard {
  title: string;
  subtitle: string;
  end: string[];
  clips: StoryClip[];
  checks: VideoCheck[];
  passed: number;
  total: number;
  scenes: StoryScene[];
  seconds: number;
}

export interface StoryClip {
  number: string;
  file: string;
  width: number;
  height: number;
  segments: Array<{ at: number; seconds: number; start: number; end: number; hold: number; [key: string]: unknown }>;
}

interface StoryScene {
  scene: string;
  at: number;
  seconds: number;
  clip?: number;
  checks?: VideoCheck[];
  page?: number;
}
