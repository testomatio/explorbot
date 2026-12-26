import { afterEach, describe, expect, it } from 'bun:test';
import { ApiBot } from '../../boat/api-tester/src/apibot.ts';
import { ExploreCommand } from '../../boat/api-tester/src/commands/explore-command.ts';
import { PlanCommand } from '../../boat/api-tester/src/commands/plan-command.ts';
import { ApibotConfigParser } from '../../boat/api-tester/src/config.ts';
import { Plan, Test } from '../../src/test-plan.ts';

const BASE = 'https://api.example.com/v1';
const SPEC = { paths: { '/users': {}, '/users/{id}': {}, '/projects/{project_id}/suites': {} } };

function fakeBot(apiSpec: any, focus?: string): ApiBot {
  (ApibotConfigParser.getInstance() as any).config = { api: { baseEndpoint: BASE } };
  const bot = { apiSpec, config: { api: { baseEndpoint: BASE } }, configParser: ApibotConfigParser.getInstance(), options: { focus } };
  return Object.setPrototypeOf(bot, ApiBot.prototype) as ApiBot;
}

function expand(apiSpec: any, pattern: string): string[] {
  return ApiBot.prototype.expandEndpoints.call(fakeBot(apiSpec), pattern);
}

describe('ApiBot without a spec', () => {
  afterEach(() => {
    (ApibotConfigParser.getInstance() as any).config = null;
  });

  it('takes the endpoint as given, relative to the base endpoint', () => {
    expect(expand(undefined, '/users')).toEqual(['/users']);
    expect(expand(undefined, `${BASE}/users/7`)).toEqual(['/users/7']);
  });

  it('refuses a pattern or a parameter it has nothing to fill from', () => {
    expect(() => expand(undefined, '/*')).toThrow('Without an OpenAPI spec');
    expect(() => expand(undefined, '/users/{id}')).toThrow('Without an OpenAPI spec');
  });

  it('keeps resolving patterns against a spec when there is one', () => {
    expect(expand(SPEC, '/users')).toEqual(['/users']);
    expect(expand(SPEC, '/users/*')).toEqual(['/users']);
  });

  it('has no endpoint definition to plan from', () => {
    expect(ApiBot.prototype.getEndpointDefinition.call(fakeBot(undefined), '/users')).toBeUndefined();
  });

  it('explores and plans an endpoint with no spec paths to list', async () => {
    const planned: string[] = [];
    const bot = fakeBot(undefined) as any;
    bot.savePlan = () => null;
    bot.runTest = async () => ({ success: true });
    bot.plan = async (endpoint: string) => {
      planned.push(endpoint);
      bot.currentPlan = new Plan('Users');
      bot.currentPlan.addTest(new Test('list users', 'normal', ['200 OK'], endpoint, []));
      return bot.currentPlan;
    };

    const explore = new ExploreCommand(bot);
    explore.maxTests = 1;
    await explore.execute('/users');
    await new PlanCommand(bot).execute('/users');

    expect(planned).toEqual(['/users', '/users']);
  });

  it('names a plan after the endpoint, the focus and the style', () => {
    const bot = fakeBot(undefined, 'suite id');
    (bot as any).currentPlan = Object.assign(new Plan('Notes'), { url: '/testruns' });
    const filename = (ApiBot.prototype as any).generatePlanFilename.bind(bot);

    expect(filename()).toBe('testruns_suite_id.md');
    expect(filename('normal')).toBe('testruns_suite_id_normal.md');

    const unfocused = fakeBot(undefined);
    (unfocused as any).currentPlan = Object.assign(new Plan('Notes'), { url: '/testruns' });
    expect((ApiBot.prototype as any).generatePlanFilename.call(unfocused)).toBe('testruns.md');
  });
});
