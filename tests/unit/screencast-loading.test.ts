import { describe, expect, test } from 'bun:test';
import { ScreencastLoading } from '../../src/utils/screencast-loading.ts';

function watched(reports: Array<[number, string, number[]]>): ScreencastLoading {
  const loading = new ScreencastLoading(null);
  for (const [time, document, shown] of reports) loading.report({ document, shown }, time);
  return loading;
}

describe('screencast loading', () => {
  test('a loader that comes and goes on one page is a wait, seen a moment longer on screen', () => {
    const loading = watched([
      [0, 'a', []],
      [1000, 'a', [1]],
      [2000, 'a', []],
    ]);
    expect(loading.spans([])).toEqual([[1000, 2100]]);
  });

  test('loaders that follow one another closely make one wait, short ones none', () => {
    const loading = watched([
      [0, 'a', []],
      [1000, 'a', [1]],
      [1500, 'a', [2]],
      [2000, 'a', []],
      [2200, 'a', [3]],
      [2500, 'a', []],
      [5000, 'a', [4]],
      [5040, 'a', []],
    ]);
    expect(loading.spans([])).toEqual([[1000, 2600]]);
  });

  test('an indicator the pointer moves during, that is still shown at the end, or that leaves with its page is no wait', () => {
    const loading = watched([
      [0, 'a', [1]],
      [1000, 'a', [1, 2]],
      [4000, 'a', [2]],
      [6000, 'b', [1]],
    ]);
    expect(loading.spans([{ time: 2000, done: 3000, target: { x: 0, y: 0, width: 1, height: 1 } }])).toEqual([]);
  });

  test('a page that went away is not heard from again', () => {
    const loading = watched([
      [0, 'a', []],
      [1000, 'b', [1]],
      [1500, 'a', [1]],
      [2000, 'b', []],
    ]);
    expect(loading.spans([])).toEqual([[1000, 2100]]);
  });
});
