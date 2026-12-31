import { describe, expect, test } from 'bun:test';
import { travelTime } from '../../src/utils/screencast-pointer.ts';

describe('screencast pointer', () => {
  test('travel takes longer for longer moves and stays within bounds', () => {
    expect(travelTime(null, { x: 10, y: 10 })).toBe(450);
    expect(travelTime({ x: 0, y: 0 }, { x: 30, y: 40 })).toBe(450);
    expect(travelTime({ x: 0, y: 0 }, { x: 600, y: 0 })).toBe(610);
    expect(travelTime({ x: 0, y: 0 }, { x: 3000, y: 0 })).toBe(750);
  });
});
