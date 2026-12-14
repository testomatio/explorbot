import { afterEach, describe, expect, it } from 'bun:test';
import { TimeBudget } from '../../src/utils/time-budget.ts';

describe('TimeBudget', () => {
  afterEach(() => {
    Reflect.deleteProperty(process.env, 'EXPLORBOT_MAX_DURATION');
  });

  it('is absent without an option or env', () => {
    expect(TimeBudget.fromOption(undefined)).toBeUndefined();
  });

  it('reads the option, then EXPLORBOT_MAX_DURATION with a minutes suffix', () => {
    expect(TimeBudget.fromOption('60')?.spent()).toBe(false);
    process.env.EXPLORBOT_MAX_DURATION = '27m';
    expect(TimeBudget.fromOption(undefined)?.spent()).toBe(false);
  });

  it('is spent when the budget does not cover the reserve', () => {
    expect(new TimeBudget(8).spent()).toBe(true);
    expect(new TimeBudget(9).spent()).toBe(false);
  });
});
