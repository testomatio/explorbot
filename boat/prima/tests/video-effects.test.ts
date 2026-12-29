import { describe, expect, test } from 'bun:test';
import type { VideoClip } from '../src/video/video-editor.ts';
import { VideoEffects } from '../src/video/video-effects.ts';
import { VideoPreset } from '../src/video/video-preset.ts';

const preset = VideoPreset.load('presentation').settings;
const button = { x: 0.4, y: 0.5, width: 0.1, height: 0.05 };

function clips(): VideoClip[] {
  return [
    {
      number: '0001',
      title: 'do',
      file: 'a.webm',
      segments: [
        { start: 1, end: 2, step: 1, target: button },
        { start: 2, end: 3, step: 2 },
        { start: 6, end: 7, step: 5, target: button },
      ],
    },
    { number: '0003', title: 'do', file: 'b.webm', segments: [{ start: 0, end: 4, step: 1, target: button }] },
  ];
}

function applied(edits: ConstructorParameters<typeof VideoEffects>[0]): VideoClip[] {
  const all = clips();
  new VideoEffects(edits, preset).apply(all);
  return all;
}

describe('VideoEffects', () => {
  test('a place is a command, with or without its leading zeros, and optionally a step or a range of them', () => {
    const [clip] = applied({ speed: ['1.1-2=0.5'], hold: ['0001.5=1'] });
    expect(clip.segments!.map((segment) => [segment.speed, segment.hold])).toEqual([
      [0.5, undefined],
      [0.5, undefined],
      [undefined, 1],
    ]);
  });

  test('speed and hold of a whole command stay on the command', () => {
    const clip: VideoClip = { number: '0003', title: 'do', file: 'b.webm' };
    const effects = new VideoEffects({ speed: ['3=2'], hold: ['3=1.5'] }, preset);
    effects.applyToCommand(clip);
    expect([clip.speed, clip.hold]).toEqual([2, 1.5]);
    expect(effects.cutsSteps('0003')).toBe(false);
    expect(new VideoEffects({ hold: ['3.1=1'] }, preset).cutsSteps('0003')).toBe(true);
  });

  test('zoom and focus land on the steps that acted on an element', () => {
    const [first, second] = applied({ zoom: ['1', '3.1=2.5'], focus: ['1.5'] });
    expect(first.segments!.map((segment) => [segment.zoom, segment.focus])).toEqual([
      [1.5, undefined],
      [undefined, undefined],
      [1.5, true],
    ]);
    expect(second.segments![0].zoom).toBe(2.5);
  });

  test('a zoom with an area frames that area on any step, with or without a level', () => {
    const area = { x: 0.1, y: 0.2, width: 0.3, height: 0.15 };
    const [first] = applied({ zoom: ['1.2=@0.1,0.2,0.3,0.15', '1.5=1.3@0.1,0.2,0.3,0.15'] });
    expect(first.segments!.map((segment) => [segment.zoom, segment.target, segment.area, segment.element])).toEqual([
      [undefined, button, undefined, undefined],
      [1.5, area, true, undefined],
      [1.3, area, true, button],
    ]);
    expect(applied({ zoom: ['1.2=@0,0,1,1'], focus: ['1.2'] })[0].segments![1].focus).toBe(true);
  });

  test('an area outside the frame or with a missing side is refused', () => {
    for (const area of ['0.8,0.2,0.3,0.1', '0.1,0.2,0.3', '0.1,0.2,0,0.1', '-0.1,0.2,0.3,0.1', '0.1,,0.3,0.1', 'a,b,c,d']) expect(() => applied({ zoom: [`1.2=@${area}`] })).toThrow('fractions of the recording');
  });

  test('a step that acted on no element cannot be zoomed or focused', () => {
    expect(() => applied({ zoom: ['1.2'] })).toThrow('#0001 step 2 points at no element');
    expect(() => applied({ focus: ['1.1-2'] })).toThrow('#0001 step 2 points at no element');
    expect(() => new VideoEffects({ focus: ['1.1=2'] }, preset)).toThrow('--focus takes no value');
  });

  test('a transition without a place goes everywhere, one with a place only there', () => {
    const [first, second] = applied({ transition: ['fade:0.3', '1>3=zoom', '1.2>1.5=slide'] });
    expect(first.segments!.map((segment) => segment.transition)).toEqual([
      { kind: 'fade', seconds: 0.3 },
      { kind: 'fade', seconds: 0.3 },
      { kind: 'slide', seconds: 0.5 },
    ]);
    expect(second.segments![0].transition).toEqual({ kind: 'zoom', seconds: 0.6 });
    expect(preset.transitions.default.kind).toBe('fade');
  });

  test('a transition needs a cut between neighbours of this video', () => {
    expect(() => applied({ transition: ['3>1=fade'] })).toThrow('#0001 does not follow #0003');
    expect(() => applied({ transition: ['1.1>1.2=fade'] })).toThrow('play on without a cut');
    expect(() => applied({ transition: ['1.1>1.5=fade'] })).toThrow('step 5 does not follow step 1');
    expect(() => applied({ transition: ['1>1=fade'] })).toThrow('goes between two steps');
    expect(() => applied({ transition: ['1.2>3=fade'] })).toThrow('#0001 ends on step 5');
  });

  test('a malformed effect is refused with the shape it should have', () => {
    expect(() => new VideoEffects({ transition: ['spin'] }, preset)).toThrow('cut, fade, slide, zoom');
    expect(() => new VideoEffects({ transition: ['1>2>3=fade'] }, preset)).toThrow('between two places');
    expect(() => new VideoEffects({ transition: ['1.2-4>1.6=fade'] }, preset)).toThrow('a step number');
    expect(() => new VideoEffects({ zoom: ['x'] }, preset)).toThrow('must be a command number');
    expect(() => new VideoEffects({ zoom: ['1.2.3'] }, preset)).toThrow('must be a command number');
    expect(() => new VideoEffects({ zoom: ['2x.1'] }, preset)).toThrow('must be a command number');
    expect(() => new VideoEffects({ zoom: ['1.4-2'] }, preset)).toThrow('a range of steps');
    expect(() => new VideoEffects({ zoom: ['1=9'] }, preset)).toThrow('at most 4');
    expect(() => new VideoEffects({ speed: ['1'] }, preset)).toThrow('give a value');
    expect(() => applied({ zoom: ['2'] })).toThrow('#0002 is not in this video');
    expect(() => applied({ hold: ['1.9=1'] })).toThrow('#0001 step 9 is not in this video');
  });

  test('names the effects that need a styled video', () => {
    expect(new VideoEffects({ speed: ['1=2'], zoom: ['1.1'], focus: ['1.1', '1.5'] }, preset).styled).toEqual(['--zoom', '--focus']);
  });
});
