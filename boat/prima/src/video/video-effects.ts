import { commandNumber, commandPosition } from '../session-log.ts';
import { MIN_CUT_SECONDS, type VideoClip, type VideoSegment } from './video-editor.ts';
import type { PresetSettings } from './video-preset.ts';

// for any preset: fractions written by hand may add up to a little over 1
const AREA_SLACK = 0.001;
const STYLED = ['--transition', '--zoom', '--focus'];

export class VideoEffects {
  private effects: Effect[];
  private texts: string[] = [];

  constructor(
    edits: { speed?: string[]; hold?: string[]; zoom?: string[]; focus?: string[]; transition?: string[]; subtitle?: string; end?: string[] },
    private preset: PresetSettings
  ) {
    if (edits.subtitle) this.texts.push('--subtitle');
    if (edits.end?.length) this.texts.push('--end');
    this.effects = [
      ...(edits.speed || []).map((value) => this.effect('--speed', value)),
      ...(edits.hold || []).map((value) => this.effect('--hold', value)),
      ...(edits.zoom || []).map((value) => this.effect('--zoom', value)),
      ...(edits.focus || []).map((value) => this.effect('--focus', value)),
      ...(edits.transition || []).map((value) => this.effect('--transition', value)),
    ];
  }

  get styled(): string[] {
    return [...new Set(this.effects.filter((effect) => STYLED.includes(effect.flag)).map((effect) => effect.flag)), ...this.texts];
  }

  cutsSteps(command: string): boolean {
    return this.effects.some((effect) => effect.flag !== '--transition' && effect.place?.command === command && effect.place.steps);
  }

  applyToCommand(clip: VideoClip): void {
    for (const effect of this.effects) {
      if (effect.place?.command !== clip.number || effect.place.steps) continue;
      if (effect.flag === '--speed') clip.speed = effect.amount;
      if (effect.flag === '--hold') clip.hold = effect.amount;
    }
  }

  apply(clips: VideoClip[]): void {
    for (const effect of this.effects) {
      if (effect.flag === '--transition') continue;
      if (!effect.place?.steps && (effect.flag === '--speed' || effect.flag === '--hold')) continue;
      const clip = clips.find((candidate) => candidate.number === effect.place?.command);
      if (!clip) throw new Error(`${effect.text}: #${effect.place?.command} is not in this video`);
      this.applyToSteps(effect, clip);
    }
    const transitions = this.effects.filter((effect) => effect.flag === '--transition');
    for (const effect of transitions.filter((candidate) => !candidate.boundary)) {
      for (const segment of clips.flatMap((clip) => this.segmentsOf(clip))) segment.transition = effect.transition;
    }
    for (const effect of transitions.filter((candidate) => candidate.boundary)) this.entering(effect, clips).transition = effect.transition;
  }

  static place(label: string, text: string, ranged: boolean): Place {
    const [command, steps, ...rest] = text.split('.');
    const shape = new Error(`${label}: "${text}" must be a command number, e.g. 3 or 0003, with an optional step: 3.2`);
    if (rest.length) throw shape;
    let position = 0;
    try {
      position = commandPosition(command);
    } catch {
      throw shape;
    }
    const place: Place = { command: commandNumber(position) };
    if (steps === undefined) return place;

    const bounds = steps.split('-');
    const [first, last = first] = bounds.map((bound) => Number(bound));
    if (bounds.length > 2 || (!ranged && bounds.length > 1) || !Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first) {
      let shape = 'a step number, e.g. 3.2';
      if (ranged) shape = 'a step or a range of steps, e.g. 3.2 or 3.2-4';
      throw new Error(`${label}: after the command comes ${shape}`);
    }
    place.steps = [first, last];
    return place;
  }

  private applyToSteps(effect: Effect, clip: VideoClip): void {
    const { steps } = effect.place!;
    const segments = this.segmentsOf(clip).filter((segment) => !steps || ((segment.step || 0) >= steps[0] && (segment.step || 0) <= steps[1]));
    if (!segments.length) throw new Error(`${effect.text}: ${this.stepNames(clip, steps!)} is not in this video; --steps keeps the steps that are`);

    if (effect.flag === '--speed') for (const segment of segments) segment.speed = effect.amount;
    if (effect.flag === '--hold') segments[segments.length - 1].hold = effect.amount;
    if (effect.flag !== '--zoom' && effect.flag !== '--focus') return;
    if (effect.area) {
      for (const segment of segments) {
        segment.zoom = effect.amount;
        if (!segment.area) segment.element = segment.target;
        segment.target = effect.area;
        segment.area = true;
      }
      return;
    }

    const pointed = segments.filter((segment) => segment.target);
    const blind = [...new Set(segments.filter((segment) => !segment.target).map((segment) => segment.step || 0))];
    if (!pointed.length || (steps && blind.length)) {
      let where = `#${clip.number}`;
      if (blind.some(Boolean)) where = `#${clip.number} step ${blind.filter(Boolean).join(', ')}`;
      throw new Error(
        `${effect.text}: ${where} points at no element. Zoom and focus follow the element a step clicked or filled; a step that only checks or waits has none, and recordings made before this version keep none. A zoom can frame an area of the recording instead, as --zoom <place>=@x,y,width,height, e.g. 3.2=@0.1,0.2,0.3,0.15; otherwise record again with --video`
      );
    }
    for (const segment of pointed) {
      if (effect.flag === '--zoom') segment.zoom = effect.amount;
      if (effect.flag === '--focus') segment.focus = true;
    }
  }

  private entering(effect: Effect, clips: VideoClip[]): VideoSegment {
    const [from, to] = effect.boundary!;
    if (from.command !== to.command) {
      const index = clips.findIndex((clip) => clip.number === from.command);
      if (index < 0 || clips[index + 1]?.number !== to.command) throw new Error(`${effect.text}: #${to.command} does not follow #${from.command} in this video`);
      const left = this.segmentsOf(clips[index]).at(-1)!;
      const entered = this.segmentsOf(clips[index + 1])[0];
      if (from.steps && left.step !== from.steps[0]) throw new Error(`${effect.text}: #${from.command} ends on step ${left.step} in this video`);
      if (to.steps && entered.step !== to.steps[0]) throw new Error(`${effect.text}: #${to.command} starts on step ${entered.step} in this video`);
      return entered;
    }

    const clip = clips.find((candidate) => candidate.number === from.command);
    if (!clip) throw new Error(`${effect.text}: #${from.command} is not in this video`);
    if (!from.steps || !to.steps) throw new Error(`${effect.text}: a transition inside one command goes between two steps, e.g. ${Number.parseInt(from.command, 16)}.2>${Number.parseInt(from.command, 16)}.5`);
    const segments = this.segmentsOf(clip);
    const index = segments.findIndex((segment, at) => segment.step === from.steps![0] && segments[at + 1]?.step === to.steps![0]);
    if (index < 0) throw new Error(`${effect.text}: step ${to.steps[0]} does not follow step ${from.steps[0]} of #${clip.number} in this video`);
    if (segments[index + 1].start - segments[index].end < MIN_CUT_SECONDS) throw new Error(`${effect.text}: steps ${from.steps[0]} and ${to.steps[0]} of #${clip.number} play on without a cut, so nothing is left to transition from`);
    return segments[index + 1];
  }

  private segmentsOf(clip: VideoClip): VideoSegment[] {
    if (!clip.segments?.length) clip.segments = [{ start: 0, end: Number.POSITIVE_INFINITY }];
    return clip.segments;
  }

  private stepNames(clip: VideoClip, steps: [number, number]): string {
    if (steps[0] === steps[1]) return `#${clip.number} step ${steps[0]}`;
    return `#${clip.number} steps ${steps[0]}-${steps[1]}`;
  }

  private effect(flag: string, text: string): Effect {
    const separator = text.indexOf('=');
    let where = text.slice(0, separator);
    let value = text.slice(separator + 1);
    if (separator < 0) {
      where = text;
      value = '';
    }
    const effect: Effect = { flag, text: `${flag} ${text}`, amount: 0 };

    if (flag === '--transition') {
      if (separator < 0) {
        where = '';
        value = text;
      }
      const { seconds: lengths, maxSeconds } = this.preset.transitions;
      const [kind, seconds] = value.split(':');
      if (!(kind in lengths)) throw new Error(`${effect.text}: the transition is one of ${Object.keys(lengths).join(', ')}`);
      effect.transition = { kind, seconds: lengths[kind] };
      if (seconds !== undefined) effect.transition.seconds = this.number(effect, seconds, 0, maxSeconds);
      if (!where) return effect;
      const ends = where.split('>');
      if (ends.length !== 2) throw new Error(`${effect.text}: a transition goes between two places, e.g. 1>3 or 3.2>3.5`);
      effect.boundary = [VideoEffects.place(effect.text, ends[0], false), VideoEffects.place(effect.text, ends[1], false)];
      return effect;
    }

    effect.place = VideoEffects.place(effect.text, where, true);
    if (flag === '--focus') {
      if (value) throw new Error(`${effect.text}: --focus takes no value, e.g. --focus 3.2`);
      return effect;
    }
    if (flag === '--zoom') {
      const [level, area] = value.split('@');
      effect.amount = this.preset.camera.zoom;
      if (level) effect.amount = this.number(effect, level, 1, this.preset.camera.maxZoom);
      if (area !== undefined) effect.area = this.area(effect, area);
      return effect;
    }
    if (!value) throw new Error(`${effect.text}: give a value, e.g. ${flag} 3=2 or ${flag} 3.2=0.5`);
    effect.amount = this.number(effect, value, 0, Number.POSITIVE_INFINITY);
    return effect;
  }

  private area(effect: Effect, text: string): Area {
    const parts = text.split(',');
    const [x, y, width, height] = parts.map((part) => (part.trim() ? Number(part) : Number.NaN));
    const fits = parts.length === 4 && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 + AREA_SLACK && y + height <= 1 + AREA_SLACK;
    if (!fits) throw new Error(`${effect.text}: after @ comes the area of the frame to frame, as x,y,width,height in fractions of the recording from 0 to 1, e.g. @0.1,0.2,0.3,0.15`);
    return { x, y, width, height };
  }

  private number(effect: Effect, text: string, above: number, most: number): number {
    const value = Number(text);
    if (text.trim() && value > above && value <= most) return value;
    let range = `above ${above}`;
    if (Number.isFinite(most)) range = `above ${above} and at most ${most}`;
    throw new Error(`${effect.text}: "${text}" must be a number ${range}`);
  }
}

type Place = { command: string; steps?: [number, number] };
type Area = NonNullable<VideoSegment['target']>;
type Effect = { flag: string; text: string; amount: number; place?: Place; boundary?: [Place, Place]; transition?: { kind: string; seconds: number }; area?: Area };
