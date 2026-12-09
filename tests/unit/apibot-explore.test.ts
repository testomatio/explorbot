import { describe, expect, it } from 'bun:test';
import type { ApiBot } from '../../boat/api-tester/src/apibot.ts';
import { ExploreCommand } from '../../boat/api-tester/src/commands/explore-command.ts';
import { Plan, Test } from '../../src/test-plan.ts';

interface Planned {
  endpoint: string;
  style: string;
}

function fakeBot(endpoints: string[], planned: Planned[], results: boolean[] = [true], options: { styles?: string[]; maxTests?: number } = {}): ApiBot {
  let attempt = 0;
  return {
    expandEndpoints: () => endpoints,
    getOptions: () => options,
    plan: async (endpoint: string, opts: { style: string }) => {
      planned.push({ endpoint, style: opts.style });
      const plan = new Plan(`Plan for ${endpoint}`);
      plan.url = endpoint;
      plan.addTest(new Test(`check ${endpoint}`, 'normal', ['200 OK'], endpoint, []));
      return plan;
    },
    runTest: async () => {
      const success = results[attempt % results.length];
      attempt++;
      return { success };
    },
    savePlan: () => null,
  } as unknown as ApiBot;
}

describe('ExploreCommand', () => {
  it('plans one endpoint in every style', async () => {
    const planned: Planned[] = [];
    await new ExploreCommand(fakeBot(['/users'], planned)).execute('/users');

    expect(planned).toEqual([
      { endpoint: '/users', style: 'normal' },
      { endpoint: '/users', style: 'curious' },
      { endpoint: '/users', style: 'psycho' },
      { endpoint: '/users', style: 'hacker' },
    ]);
  });

  it('gives each endpoint one style, wrapping around', async () => {
    const planned: Planned[] = [];
    const endpoints = ['/a', '/b', '/c', '/d', '/e'];
    await new ExploreCommand(fakeBot(endpoints, planned)).execute('/*');

    expect(planned).toEqual([
      { endpoint: '/a', style: 'normal' },
      { endpoint: '/b', style: 'curious' },
      { endpoint: '/c', style: 'psycho' },
      { endpoint: '/d', style: 'hacker' },
      { endpoint: '/e', style: 'normal' },
    ]);
  });

  it('counts every test it ran', async () => {
    const command = new ExploreCommand(fakeBot(['/a', '/b'], [], [true, false]));
    await command.execute('/*');

    expect(command.result).toEqual({ tests: 2, passed: 1, failed: 1 });
  });

  it('runs only the styles it was given, in their order', async () => {
    const planned: Planned[] = [];
    await new ExploreCommand(fakeBot(['/users'], planned, [true], { styles: ['psycho', 'normal'] })).execute('/users');

    expect(planned.map((p) => p.style)).toEqual(['psycho', 'normal']);
  });

  it('spreads the given styles over several endpoints', async () => {
    const planned: Planned[] = [];
    await new ExploreCommand(fakeBot(['/a', '/b', '/c'], planned, [true], { styles: ['hacker', 'curious'] })).execute('/*');

    expect(planned.map((p) => p.style)).toEqual(['hacker', 'curious', 'hacker']);
  });

  it('stops at the test limit instead of starting the next style', async () => {
    const planned: Planned[] = [];
    const command = new ExploreCommand(fakeBot(['/users'], planned, [true], { maxTests: 2 }));

    await command.execute('/users');

    expect(planned.map((p) => p.style)).toEqual(['normal', 'curious']);
    expect(command.result.tests).toBe(2);
  });

  it('names the styles that do not exist', async () => {
    const command = new ExploreCommand(fakeBot(['/users'], [], [true], { styles: ['normal', 'nonsense'] }));

    await expect(command.execute('/users')).rejects.toThrow('Unknown planning style(s): nonsense. Available: normal, curious, psycho, hacker');
  });
});
