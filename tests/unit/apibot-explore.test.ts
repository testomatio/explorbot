import { describe, expect, it, spyOn } from 'bun:test';
import { ApiBot } from '../../boat/api-tester/src/apibot.ts';
import { ExploreCommand } from '../../boat/api-tester/src/commands/explore-command.ts';
import { Plan, Test } from '../../src/test-plan.ts';
import { TimeBudget } from '../../src/utils/time-budget.ts';

interface Planned {
  endpoint: string;
  style: string;
}

function fakeBot(endpoints: string[], planned: Planned[], results: boolean[] = [true], options: { styles?: string[]; maxTests?: number; nested?: string[][] } = {}): ApiBot {
  let attempt = 0;
  return {
    expandEndpoints: () => [endpoints, ...(options.nested || [])],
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

    expect(planned.map((p) => p.endpoint).sort()).toEqual(endpoints);
    expect(planned.map((p) => p.style)).toEqual(['normal', 'curious', 'psycho', 'hacker', 'normal']);
  });

  it('counts every test it ran', async () => {
    const command = new ExploreCommand(fakeBot(['/a', '/b'], [], [true, false]));
    await command.execute('/*');

    expect(command.result).toEqual({ tests: 2, passed: 1, failed: 1 });
  });

  it('stops at max tests', async () => {
    const planned: Planned[] = [];
    const command = new ExploreCommand(fakeBot(['/a', '/b', '/c'], planned));
    command.maxTests = 2;
    await command.execute('/*');

    expect(command.result.tests).toBe(2);
    expect(new Set(planned.map((p) => p.endpoint)).size).toBe(2);
  });

  it('goes through a level completely before the next one', async () => {
    const planned: Planned[] = [];
    const nested = [['/a/{id}/add', '/c/{id}/notes'], ['/c/{id}/notes/{note_id}/replies']];
    await new ExploreCommand(fakeBot(['/a', '/b', '/c'], planned, [true], { nested })).execute('/*');

    const order = planned.map((p) => p.endpoint);
    expect(order.slice(0, 3).sort()).toEqual(['/a', '/b', '/c']);
    expect(order.slice(3, 5).sort()).toEqual(nested[0]);
    expect(order.slice(5)).toEqual(nested[1]);
  });

  it('does not follow the spec order', async () => {
    const random = spyOn(Math, 'random').mockReturnValue(0);
    const planned: Planned[] = [];
    await new ExploreCommand(fakeBot(['/a', '/b', '/c'], planned)).execute('/*');
    random.mockRestore();

    expect(planned.map((p) => p.endpoint)).toEqual(['/b', '/c', '/a']);
  });

  it('starts no new work once the time budget is spent', async () => {
    const planned: Planned[] = [];
    const command = new ExploreCommand(fakeBot(['/a', '/b'], planned));
    command.budget = new TimeBudget(1);
    await command.execute('/*');

    expect(planned).toEqual([]);
    expect(command.result.tests).toBe(0);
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

  it('names the styles that do not exist', async () => {
    const command = new ExploreCommand(fakeBot(['/users'], [], [true], { styles: ['normal', 'nonsense'] }));

    await expect(command.execute('/users')).rejects.toThrow('Unknown planning style(s): nonsense. Available: normal, curious, psycho, hacker');
  });
});

describe('ApiBot endpoint list', () => {
  function expand(list: string): string[][] {
    const bot = new ApiBot() as any;
    const operation = { get: { summary: 'List' } };
    bot.config = { api: { baseEndpoint: 'https://api.example.com' } };
    bot.configParser = { resolveEndpointPath: (endpoint: string) => endpoint };
    bot.apiSpec = { paths: { '/users': operation, '/users/{id}': operation, '/posts': operation, '/items': operation, '/items/{id}/add': operation, '/teams/{id}/members': operation, '/teams/{id}/roles': operation } };
    return bot.expandEndpoints(list);
  }

  it('takes several endpoints separated by commas', () => {
    expect(expand('/users, /posts')).toEqual([['/users', '/posts']]);
  });

  it('mixes endpoints with patterns and drops repeats', () => {
    expect(expand('/users,/teams/acme/*,/users/*')).toEqual([['/users', '/teams/acme/members', '/teams/acme/roles']]);
  });

  it('puts nested endpoints on a level of their own', () => {
    expect(expand('/items,/users')).toEqual([['/items', '/users'], ['/items/{id}/add']]);
  });

  it('keeps nested endpoints with a collection explored alone', () => {
    expect(expand('/items')).toEqual([['/items']]);
  });

  it('names the endpoint of the list that is not in the spec', () => {
    expect(() => expand('/users,/nope')).toThrow('Endpoint "/nope" not found in spec');
  });
});
