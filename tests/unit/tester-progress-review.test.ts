import { describe, expect, it } from 'bun:test';
import { Tester } from '../../src/ai/tester.ts';

describe('Tester progress review', () => {
  it('asks Pilot at every interval while the test stays on one page', () => {
    const tester: any = Object.assign(Object.create(Tester.prototype), { config: {}, stalledIterations: 0, MAX_STALLED_ITERATIONS: 3, regionTransitioned: false });

    const reviewed = Array.from({ length: 9 }, (_, i) => i + 1).filter((iteration) => tester.shouldAnalyzeProgress(iteration));

    expect(reviewed).toEqual([3, 6, 9]);
  });
});
