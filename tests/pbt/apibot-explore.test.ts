import { expect, test } from 'bun:test';
import type { ApiBot } from '../../boat/api-tester/src/apibot.ts';
import { ExploreCommand } from '../../boat/api-tester/src/commands/explore-command.ts';
import { Plan, Test } from '../../src/test-plan.ts';
import { fc } from './generators.ts';

test('a test limit is spread evenly over as many endpoints as it can reach', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 2, max: 40 }), fc.integer({ min: 0, max: 20 }), fc.integer({ min: 1, max: 60 }), async (first, second, maxTests) => {
      const count = first + second;
      const collections = Array.from({ length: first }, (_, i) => `/e${i}`);
      const nested = Array.from({ length: second }, (_, i) => `/e0/{id}/n${i}`);
      const ran = new Map<string, number>();
      const bot = {
        expandEndpoints: () => [collections, nested],
        getOptions: () => ({}),
        plan: async (endpoint: string, opts: { maxTests: number }) => {
          const plan = new Plan(endpoint);
          for (let i = 0; i < opts.maxTests; i++) plan.addTest(new Test(`check ${endpoint} ${i}`, 'normal', ['200 OK'], endpoint, []));
          return plan;
        },
        runTest: async (planned: Test) => {
          ran.set(planned.startUrl!, (ran.get(planned.startUrl!) || 0) + 1);
          return { success: true };
        },
        savePlan: () => null,
      } as unknown as ApiBot;

      const command = new ExploreCommand(bot);
      command.maxTests = maxTests;
      await command.execute('/*');

      const perEndpoint = [...ran.values()];
      const levels = [...ran.keys()].map((endpoint) => endpoint.split('/').length);
      expect(levels).toEqual(levels.toSorted((a, b) => a - b));
      expect(command.result.tests).toBe(maxTests);
      expect(ran.size).toBe(Math.min(count, maxTests));
      expect(Math.max(...perEndpoint) - Math.min(...perEndpoint)).toBeLessThanOrEqual(1);
    })
  );
});
