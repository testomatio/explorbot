import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRESET_FILE = 'preset.json';
const STYLE_GUIDE = 'STYLE.md';
const BUILT_IN = fileURLToPath(new URL('../../video/presets', import.meta.url));
const OWN = 'video-presets';

/** How one kind of video looks and moves. The numbers live in preset.json, each group with the reason for them; code here and in video/player only applies them. A folder ./video-presets/<name> adds a preset or replaces a built-in one, and "extends" takes everything it does not say from another */
export class VideoPreset {
  private constructor(
    readonly settings: PresetSettings,
    private dirs: string[]
  ) {}

  static load(name: string, roots = [path.resolve(OWN), BUILT_IN]): VideoPreset {
    const dir = roots.map((root) => path.join(root, name)).find((candidate) => existsSync(path.join(candidate, PRESET_FILE)));
    if (!dir) throw new Error(`Unknown video preset "${name}": use ${VideoPreset.names(roots).join(', ')}, or describe your own in ./${OWN}/${name}/${PRESET_FILE}`);
    const { extends: base, ...own } = readSettings(dir);
    if (!base) return new VideoPreset(own, [dir]);
    let from = roots;
    if (base === name) from = roots.filter((root) => root !== path.dirname(dir));
    const parent = VideoPreset.load(base, from);
    return new VideoPreset(merge(parent.settings, own), [...parent.dirs, dir]);
  }

  /** A preset --style takes: one that draws scenes */
  static styled(name: string): VideoPreset {
    const preset = VideoPreset.load(name);
    if (preset.settings.scenes?.length) return preset;
    throw new Error(`The video preset "${name}" draws no scenes, so --style cannot use it. ${name} is for: ${preset.settings.for}`);
  }

  static names(roots: string[]): string[] {
    const names = roots.filter((root) => existsSync(root)).flatMap((root) => readdirSync(root).filter((name) => existsSync(path.join(root, name, PRESET_FILE))));
    return [...new Set(names)].sort();
  }

  get name(): string {
    return this.settings.name;
  }

  get ratio(): number {
    return this.settings.canvas.width / this.settings.canvas.height;
  }

  get styleGuide(): string {
    const dir = this.dirs.findLast((candidate) => existsSync(path.join(candidate, STYLE_GUIDE)));
    if (!dir) return '';
    return readFileSync(path.join(dir, STYLE_GUIDE), 'utf-8');
  }

  /** The preset with the edits made to its copy in a project */
  editedIn(dir: string): VideoPreset {
    if (!existsSync(path.join(dir, PRESET_FILE))) return this;
    return new VideoPreset(merge(this.settings, readSettings(dir)), this.dirs);
  }

  /** Puts the files of the preset into a project, leaving alone what is already there */
  copyTo(dir: string): void {
    const kept = new Set(existsSync(dir) ? readdirSync(dir) : []);
    for (const source of this.dirs) {
      for (const entry of readdirSync(source)) {
        if (entry === PRESET_FILE || entry === STYLE_GUIDE || kept.has(entry)) continue;
        cpSync(path.join(source, entry), path.join(dir, entry), { recursive: true });
      }
    }
    if (kept.has(PRESET_FILE)) return;
    writeFileSync(path.join(dir, PRESET_FILE), JSON.stringify(this.settings, null, 2), 'utf-8');
  }
}

function readSettings(dir: string): any {
  const file = path.join(dir, PRESET_FILE);
  try {
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
}

function merge(base: any, own: any): any {
  if (!isGroup(base) || !isGroup(own)) return own;
  const merged = { ...base };
  for (const [key, value] of Object.entries(own)) merged[key] = merge(base[key], value);
  return merged;
}

function isGroup(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export interface PresetSettings {
  name: string;
  for: string;
  frames: { fps: number };
  encoding: { crf: number; cpuUsed: number };
  steps: { leadSeconds: number; tailSeconds: number };
  waits: { longestSeconds: number; endingSeconds: number; lastFrameSeconds: number };
  caption: { size: number; bottom: number; padding: number; color: string; box: string; css?: Record<string, string> };
  events: { lines: number; letters: number; size: number; lineHeight: number; left: number; top: number; padding: number; color: string; box: string; alertBox: string };
  canvas: { width: number; height: number };
  stills: { seconds: number; keptBefore: number; keptAfter: number; keptAtEnd: number };
  camera: { zoom: number; maxZoom: number };
  transitions: { default: { kind: string; seconds: number }; maxSeconds: number; seconds: Record<string, number> };
  recording: { crop: Record<string, string> };
  scenes: PresetScene[];
}

export interface PresetScene {
  scene: string;
  seconds: number;
  each?: 'clips' | 'checks';
  when?: string;
  perPage?: number;
  secondsPerItem?: number;
}
