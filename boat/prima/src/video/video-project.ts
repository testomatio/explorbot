import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RulesLoader } from '../../../../src/utils/rules-loader.ts';
import { type VideoClip, VideoEditor } from './video-editor.ts';
import { DEFAULT_TRANSITION } from './video-effects.ts';

const TEMPLATE_DIR = fileURLToPath(new URL('../../video-template', import.meta.url));
const EDITABLE = ['design.json', 'scenes', 'media'];
const RULES = 'prima/video';

export class VideoProject {
  constructor(
    readonly dir: string,
    private editor = new VideoEditor()
  ) {}

  static styleGuide(style: string): string {
    const styles = RulesLoader.listStyleNames(RULES);
    if (!styles.includes(style)) throw new Error(`Unknown video style "${style}": use ${styles.join(', ')}, or describe your own in ./rules/${RULES}/styles/${style}.md`);
    return [RulesLoader.loadRules(RULES, ['general'], ''), RulesLoader.loadStyles(RULES, [style])[style]].join('\n\n');
  }

  get guide(): string {
    return path.join(this.dir, 'STYLE.md');
  }

  write(texts: { title: string; subtitle: string; end: string[] }, clips: VideoClip[], checks: VideoCheck[], guide: string) {
    mkdirSync(this.dir, { recursive: true });
    for (const entry of EDITABLE) {
      const target = path.join(this.dir, entry);
      if (!existsSync(target)) cpSync(path.join(TEMPLATE_DIR, entry), target, { recursive: true });
    }

    const footage = path.join(this.dir, 'footage');
    rmSync(footage, { recursive: true, force: true });
    mkdirSync(footage);
    const storyboard = { ...texts, clips: clips.map((clip) => this.storyClip(clip, footage)), checks };
    writeFileSync(path.join(this.dir, 'storyboard.json'), JSON.stringify(storyboard, null, 2), 'utf-8');
    writeFileSync(this.guide, guide, 'utf-8');
    return storyboard;
  }

  private storyClip(clip: VideoClip, footage: string) {
    const { width, height, duration } = this.editor.probe(clip.file);
    const file = `${clip.number}${path.extname(clip.file)}`;
    copyFileSync(clip.file, path.join(footage, file));
    const played = this.editor.playedSegments(clip, duration);
    const segments = this.editor.withoutStills(played, this.editor.stills(clip.file, duration)).map((segment) => {
      const speed = this.editor.segmentSpeed(clip, segment);
      const acted = Math.min(Math.max((segment.done ?? segment.start) - segment.start, 0), segment.end - segment.start) / speed;
      return {
        start: segment.start,
        end: segment.end,
        speed,
        caption: segment.caption || clip.caption || '',
        url: segment.url || '',
        events: segment.events || [],
        hold: segment.hold || 0,
        target: segment.target || null,
        zoom: segment.zoom || 0,
        focus: Boolean(segment.focus),
        acted,
        area: Boolean(segment.area),
        element: segment.element || null,
        transition: segment.transition || DEFAULT_TRANSITION,
      };
    });
    const last = segments[segments.length - 1];
    if (last) last.hold += clip.hold || 0;
    return { number: clip.number, file, width, height, segments };
  }
}

export interface VideoCheck {
  number: string;
  text: string;
  status: string;
  evidence: string;
}
