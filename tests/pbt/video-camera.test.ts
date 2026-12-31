import { describe, expect, test } from 'bun:test';
import { VideoPreset } from '../../boat/prima/src/video/video-preset.ts';
import { cameraMoves, closeUp, fit, viewAt } from '../../boat/prima/video/player/camera.js';
import { fc } from './generators.ts';

const { canvas, camera } = VideoPreset.load('presentation').settings as any;
const part = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const size = fc.record({ width: fc.integer({ min: 300, max: 4000 }), height: fc.integer({ min: 300, max: 4000 }) });
const target = fc.record({ x: part(0, 0.9), y: part(0, 0.9), width: part(0.01, 0.1), height: part(0.01, 0.1) });
const segment = fc.record({ seconds: part(0.1, 8), hold: fc.constantFrom(0, 1.5), zoom: fc.constantFrom(0, 1.5, 4), target: fc.option(target), element: fc.option(target), area: fc.boolean(), acted: part(0, 0.1) });

function covers(view: any, base: any) {
  const slack = 0.01;
  return view.x <= base.x + slack && view.y <= base.y + slack && view.x + view.width >= base.x + base.width - slack && view.y + view.height >= base.y + base.height - slack;
}

describe('camera over a recording', () => {
  test('a recording shown whole lies within the canvas and keeps its shape', () => {
    fc.assert(
      fc.property(size, (recording) => {
        const view = fit(recording, canvas, undefined);
        expect(view.x).toBeGreaterThanOrEqual(-0.01);
        expect(view.y).toBeGreaterThanOrEqual(-0.01);
        expect(view.width / view.height).toBeCloseTo(recording.width / recording.height, 5);
      })
    );
  });

  test('a close-up never uncovers the place of the recording', () => {
    fc.assert(
      fc.property(size, target, part(1, 4), (recording, spot, level) => {
        const base = fit(recording, canvas, undefined);
        expect(covers(closeUp(base, spot, level, camera.margin), base)).toBe(true);
      })
    );
  });

  test('at any time of any steps the picture covers its place and never jumps', () => {
    fc.assert(
      fc.property(size, fc.array(segment, { minLength: 1, maxLength: 6 }), (recording, steps) => {
        let at = 0;
        const segments = steps.map((step) => {
          const placed = { ...step, at, seconds: step.seconds + step.hold };
          at += placed.seconds;
          return placed;
        });
        const base = fit(recording, canvas, undefined);
        const moves = cameraMoves(segments, base, camera);
        for (let time = 0; time <= at; time += at / 60) expect(covers(viewAt(moves, base, time), base)).toBe(true);
        for (const move of moves) {
          const [before, after] = [viewAt(moves, base, move.at - 1e-6), viewAt(moves, base, move.at + 1e-6)];
          expect(Math.abs(before.x - after.x)).toBeLessThan(1);
          expect(Math.abs(before.width - after.width)).toBeLessThan(1);
        }
      })
    );
  });
});
