import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type VideoClip, VideoEditor } from '../src/video/video-editor.ts';
import { VideoPreset } from '../src/video/video-preset.ts';

const preset = VideoPreset.load('presentation').settings;
const hasFfmpeg = !spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).error;
let dir = '';

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'prima-video-test-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function clip(name: string, source: string, edits: Partial<VideoClip> = {}): VideoClip {
  const file = path.join(dir, `${name}.webm`);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `${source}:rate=25:duration=4`, '-c:v', 'libvpx', file]);
  return { number: '0001', title: name, file, ...edits };
}

function duration(file: string): number {
  const run = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file], { encoding: 'utf-8' });
  return Number(JSON.parse(run.stdout).format.duration);
}

describe.skipIf(!hasFfmpeg)('VideoEditor', () => {
  test('joins moving clips in the given order and leaves out a clip where nothing moved', () => {
    const output = path.join(dir, 'joined.webm');
    const { used, still } = new VideoEditor(preset).render([clip('second', 'testsrc2=size=320x240'), clip('blank', 'color=c=white:size=320x240'), clip('first', 'testsrc=size=320x240')], output);

    expect(used.map((entry) => entry.title)).toEqual(['second', 'first']);
    expect(still.map((entry) => entry.title)).toEqual(['blank']);
    expect(existsSync(output)).toBe(true);
  });

  test('scales every clip to the size of the first one', () => {
    const output = path.join(dir, 'sized.webm');
    new VideoEditor(preset).render([clip('wide', 'testsrc=size=640x360'), clip('small', 'testsrc2=size=320x240')], output);

    const run = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', output], { encoding: 'utf-8' });
    const [stream] = JSON.parse(run.stdout).streams;
    expect([stream.width, stream.height]).toEqual([640, 360]);
  });

  test('a wait on an unchanged page holds for a second, not its real length', () => {
    const output = path.join(dir, 'condensed.webm');
    const waiting = path.join(dir, 'waiting.webm');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=1', '-f', 'lavfi', '-i', 'color=c=white:size=320x240:rate=25:duration=8', '-filter_complex', '[0][1]concat=n=2:v=1', '-c:v', 'libvpx', waiting]);
    new VideoEditor(preset).render([{ number: '0001', title: 'waiting', file: waiting }], output);

    expect(duration(output)).toBeLessThan(4);
  });

  test('speed and hold change the clip length, and a caption needs no escaping', () => {
    const plain = path.join(dir, 'plain.webm');
    const edited = path.join(dir, 'edited.webm');
    new VideoEditor(preset).render([clip('a', 'testsrc=size=320x240')], plain);
    new VideoEditor(preset).render([clip('b', 'testsrc=size=320x240', { speed: 2, hold: 3, caption: "Cart total: it's 3 items" })], edited);

    expect(duration(plain)).toBeCloseTo(5, 0);
    expect(duration(edited)).toBeCloseTo(2 + 1 + 3, 0);
  });

  test('a segment without an end runs to the end of the recording', () => {
    const output = path.join(dir, 'late-start.webm');
    new VideoEditor(preset).render([clip('late start', 'testsrc=size=320x240', { segments: [{ start: 2.5, end: Number.POSITIVE_INFINITY }] })], output);

    expect(duration(output)).toBeCloseTo(1.5 + 1, 0);
  });

  test('ends on the last frame of the recording, even when the last change was too small to count as motion', () => {
    const source = path.join(dir, 'small-change.webm');
    const output = path.join(dir, 'small-change-joined.webm');
    const box = "drawbox=x=100:y=100:w=40:h=2:color=black:t=fill:enable='gte(t,3)'";
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=1', '-f', 'lavfi', '-i', 'color=c=white:size=320x240:rate=25:duration=4', '-filter_complex', `[0][1]concat=n=2:v=1,${box}`, '-c:v', 'libvpx', '-b:v', '2M', source]);
    new VideoEditor(preset).render([{ number: '0001', title: 'small change', file: source }], output);

    const pixel = spawnSync('ffmpeg', ['-v', 'error', '-sseof', '-0.2', '-i', output, '-frames:v', '1', '-vf', 'crop=20:2:110:100,scale=1:1,format=gray', '-f', 'rawvideo', '-']);
    expect(pixel.stdout[0]).toBeLessThan(100);
  });

  test('writes nothing when no clip moved', () => {
    const output = path.join(dir, 'none.webm');
    const { used } = new VideoEditor(preset).render([clip('blank only', 'color=c=black:size=320x240')], output);

    expect(used).toEqual([]);
    expect(existsSync(output)).toBe(false);
  });
});

describe.skipIf(!hasFfmpeg)('VideoEditor steps', () => {
  test('keeps only the given segments, and a step longer than the step time is sped up to fit', () => {
    const cut = path.join(dir, 'cut.webm');
    const capped = path.join(dir, 'capped.webm');
    const segments = [
      { start: 0, end: 1 },
      { start: 2, end: 4 },
    ];
    new VideoEditor(preset).render([clip('steps', 'testsrc=size=320x240', { segments })], cut);
    new VideoEditor(preset).render([clip('capped-source', 'testsrc=size=320x240', { segments, stepTime: 0.5 })], capped);

    expect(duration(cut)).toBeCloseTo(3 + 1, 0);
    expect(duration(capped)).toBeLessThan(0.5 + 0.5 + 1 + 0.3);
  });

  test('a segment shows its own caption instead of the one of its command', () => {
    const output = path.join(dir, 'step-caption.webm');
    const segments = [
      { start: 0, end: 1 },
      { start: 1, end: 2, caption: "Step two: it's 100% done" },
    ];
    const { used } = new VideoEditor(preset).render([clip('step-caption-source', 'testsrc=size=320x240', { segments, caption: 'Whole command' })], output);

    expect(used).toHaveLength(1);
    expect(duration(output)).toBeCloseTo(2 + 1, 0);
  });

  test('draws an overlay over its segment without escaping', () => {
    const output = path.join(dir, 'overlay.webm');
    const { used } = new VideoEditor(preset).render(
      [
        clip('overlay-source', 'testsrc=size=320x240', {
          segments: [
            { start: 0, end: 2, events: [{ source: 'console', error: true, text: "console error: 100% it's broken: {x}" }], alert: true },
            { start: 2, end: 3 },
          ],
        }),
      ],
      output
    );

    expect(used).toHaveLength(1);
    expect(existsSync(output)).toBe(true);
  });

  test('finds where a recording stands still and cuts each wait down to a beat', () => {
    const waiting = path.join(dir, 'still-spans.webm');
    spawnSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=30:duration=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:size=320x240:rate=30:duration=3',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x240:rate=30:duration=1',
      '-filter_complex',
      '[0][1][2]concat=n=3:v=1',
      '-c:v',
      'libvpx',
      waiting,
    ]);
    const editor = new VideoEditor(preset);
    const stills = editor.stills(waiting, duration(waiting));

    expect(stills).toHaveLength(1);
    expect(stills[0][0]).toBeCloseTo(1, 0);
    expect(stills[0][1]).toBeCloseTo(4, 0);

    const transition = { kind: 'slide', seconds: 0.5 };
    const parts = editor.withoutStills([{ start: 0, end: 5, caption: 'Pay', hold: 2, transition }], [[1, 4]]);
    expect(parts).toEqual([
      { start: 0, end: 1.3, caption: 'Pay', hold: 0, transition },
      { start: 3.75, end: 5, caption: 'Pay', hold: 2 },
    ]);
  });

  test('a wait at the start or the end of a segment keeps only the beat next to the motion', () => {
    const editor = new VideoEditor(preset);

    expect(editor.withoutStills([{ start: 2, end: 6 }], [[1, 4]])).toEqual([{ start: 3.75, end: 6 }]);
    expect(editor.withoutStills([{ start: 0, end: 6 }], [[3, 9]])).toEqual([{ start: 0, end: 3.6 }]);
    expect(editor.withoutStills([{ start: 0, end: 6 }], [[3, 3.8]])).toEqual([{ start: 0, end: 6 }]);
    expect(editor.withoutStills([{ start: 0, end: 0.4 }], [[0, 9]])).toEqual([{ start: 0, end: 0.4 }]);
  });

  test('a piece left out hands its hold to the piece kept before it', () => {
    const editor = new VideoEditor(preset);
    const clip: VideoClip = {
      number: '0001',
      title: 'do',
      file: 'a.webm',
      segments: [
        { start: 0, end: 2, step: 1 },
        { start: 2, end: 2.004, step: 1, hold: 1.5 },
        { start: 2.004, end: 4, step: 2 },
      ],
    };

    expect(editor.playedSegments(clip, 10)).toEqual([
      { start: 0, end: 2, step: 1, hold: 1.5 },
      { start: 2.004, end: 4, step: 2 },
    ]);
    expect(
      editor.withoutStills(
        [
          { start: 0, end: 2 },
          { start: 2, end: 2.03, hold: 1.5 },
        ],
        []
      )
    ).toEqual([{ start: 0, end: 2, hold: 1.5 }]);
    expect(
      editor.withoutStills(
        [
          { start: 0, end: 4, caption: 'Pay' },
          { start: 4, end: 5, caption: 'Pay', hold: 1 },
        ],
        [[2, 9]]
      )
    ).toEqual([{ start: 0, end: 2.6, caption: 'Pay', hold: 1 }]);
  });

  test('the moments a page only showed it was loading are cut out: the piece after a cut has no transition, and the hold stays at the end', () => {
    const editor = new VideoEditor(preset);
    const transition = { kind: 'fade', seconds: 0.4 };
    const clip: VideoClip = {
      number: '0001',
      title: 'do',
      file: 'a.webm',
      segments: [
        { start: 0, end: 4, step: 1, caption: 'Open', hold: 1, transition },
        { start: 4, end: 6, step: 2, hold: 2 },
      ],
      loading: [
        [1, 2.5],
        [5.98, 7],
      ],
    };

    expect(editor.playedSegments(clip, 10)).toEqual([
      { start: 0, end: 1, step: 1, caption: 'Open', hold: 0, transition },
      { start: 2.5, end: 4, step: 1, caption: 'Open', hold: 1 },
      { start: 4, end: 5.98, step: 2, hold: 2 },
    ]);
    expect(editor.playedSegments({ ...clip, loading: [[0, 1]] }, 10)[0]).toEqual({ start: 1, end: 4, step: 1, caption: 'Open', hold: 1, transition });
    expect(editor.playedSegments({ ...clip, loading: [[0.02, 1]] }, 10)[0]).toEqual({ start: 1, end: 4, step: 1, caption: 'Open', hold: 1, transition });
  });

  test('steps that only go on showing the same still picture are left out unless they bring a caption', () => {
    const steps = [
      { start: 0, end: 4, caption: 'Pay' },
      { start: 4, end: 5, caption: 'Pay' },
      { start: 5, end: 6, caption: 'Paid' },
      { start: 6, end: 7, caption: 'Paid' },
    ];

    expect(new VideoEditor(preset).withoutStills(steps, [[2, 9]])).toEqual([
      { start: 0, end: 2.6, caption: 'Pay' },
      { start: 5, end: 5.6, caption: 'Paid' },
    ]);
  });

  test('takes each segment apart into numbered pictures at the rate of the preset', () => {
    const { file } = clip('apart', 'testsrc=size=320x240');
    const segments = [
      { start: 0, end: 1 },
      { start: 2, end: 2.5 },
    ];

    expect(new VideoEditor(preset).takeApart(file, segments, path.join(dir, 'apart'))).toEqual([30, 15]);
    expect(existsSync(path.join(dir, 'apart', '1', '00015.jpg'))).toBe(true);
  });
});
