import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createOpenAI } from '@ai-sdk/openai';
import { LLMock } from '@copilotkit/aimock';
import { Provider } from '../../src/ai/provider.ts';
import { SessionAnalyst } from '../../src/ai/session-analyst.ts';
import { ConfigParser } from '../../src/config.ts';
import { Plan, Test } from '../../src/test-plan.ts';

function promptText(entry: any): string {
  if (!entry?.body?.messages) return '';
  return entry.body.messages.map((message: any) => (typeof message.content === 'string' ? message.content : '')).join('\n');
}

function executedTest(plan: Plan): Test {
  const test = new Test('Reject a card title longer than 80 characters', 'high', ['A validation error is shown'], '/boards/7/cards/3');
  plan.addTest(test);
  test.startTime = Date.now();
  return test;
}

describe('SessionAnalyst with aimock', () => {
  let mock: LLMock;
  let provider: Provider;

  beforeAll(async () => {
    mock = new LLMock({ port: 0, logLevel: 'silent' });
    await mock.start();
    const openai = createOpenAI({ baseURL: `${mock.url}/v1`, apiKey: 'test-key', compatibility: 'compatible' });
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
    provider = new Provider({ model: openai.chat('test-model'), config: {} });
  });

  beforeEach(() => {
    mock.clearRequests();
    mock.clearFixtures();
    mock.on({}, { content: '# Session Analysis\n\nCard titles are limited.' });
  });

  afterAll(async () => {
    await mock.stop();
    ConfigParser.cleanupAllTestDirectories();
  });

  it('adds the plan description as plan context', async () => {
    const plan = new Plan('/boards/7/cards/3');
    plan.description = '## Route check\n\n| Change | Route | Result |\n|---|---|---|\n| Archive board | /boards/* | not reached: redirected to /login |';

    await new SessionAnalyst(provider).analyze([executedTest(plan)]);

    const prompt = promptText(mock.getLastRequest());
    expect(prompt).toContain('<plan_context>');
    expect(prompt).toContain('not reached: redirected to /login');
    expect(prompt).toContain('Not covered');
  });

  it('sends no plan context when the plan has no description', async () => {
    await new SessionAnalyst(provider).analyze([executedTest(new Plan('/boards/7/cards/3'))]);

    const prompt = promptText(mock.getLastRequest());
    expect(prompt).not.toContain('<plan_context>\n');
    expect(prompt).toContain('Reject a card title longer than 80 characters');
  });
});
