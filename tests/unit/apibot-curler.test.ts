import { describe, expect, it } from 'bun:test';
import { Curler } from '../../boat/api-tester/src/ai/curler.ts';
import { Test } from '../../src/test-plan.ts';

function fakeProvider(step: (iteration: number) => unknown[]) {
  const calls: string[] = [];
  let iteration = 0;
  return {
    calls,
    getAgenticModel: () => ({}),
    startConversation: () => ({ addUserText() {}, model: {} }),
    invokeConversation: async () => {
      iteration++;
      calls.push(`invoke ${iteration}`);
      return { toolExecutions: step(iteration).map((input) => ({ toolName: 'verifyData', input, output: { passed: true } })) };
    },
    generateObject: async () => {
      calls.push('review');
      return { object: { summary: 'Reviewed', goalsAchieved: true, failuresCritical: false, details: 'repeated step' } };
    },
  };
}

async function runWith(step: (iteration: number) => unknown[]): Promise<string[]> {
  const provider = fakeProvider(step);
  const curler = new Curler(provider as any, {} as any, { clear() {}, toLog: () => '' } as any, { reportTestStart: async () => {}, reportTest: async () => {} } as any);

  await curler.test(new Test('Loop', 'normal', ['Status 200'], '/testruns', ['GET /testruns']));

  return provider.calls;
}

describe('Curler loop', () => {
  it('stops after a step was repeated twice and runs the final review', async () => {
    const calls = await runWith(() => [{ responseFile: 'run.json', assertions: [] }]);

    expect(calls).toEqual(['invoke 1', 'invoke 2', 'invoke 3', 'review']);
  });

  it('keeps going while the steps differ, up to the iteration limit', async () => {
    const calls = await runWith((iteration) => [{ responseFile: `run-${iteration}.json`, assertions: [] }]);

    expect(calls.filter((call) => call.startsWith('invoke'))).toHaveLength(10);
    expect(calls.at(-1)).toBe('review');
  });
});
