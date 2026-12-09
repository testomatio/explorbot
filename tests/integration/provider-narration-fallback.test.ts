import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createOpenAI } from '@ai-sdk/openai';
import { LLMock } from '@copilotkit/aimock';
import { tool } from 'ai';
import { z } from 'zod';
import { Provider } from '../../src/ai/provider.ts';
import { ConfigParser } from '../../src/config.ts';

const tools = { click: tool({ description: 'Click an element', inputSchema: z.object({ locator: z.string() }) }) };
const messages = [{ role: 'user' as const, content: 'Open the task details' }];

describe('Provider narration fallback tool with aimock', () => {
  let mock: LLMock;
  let openai: ReturnType<typeof createOpenAI>;
  let provider: Provider;

  beforeAll(async () => {
    mock = new LLMock({ port: 0, logLevel: 'silent' });
    await mock.start();
    openai = createOpenAI({ baseURL: `${mock.url}/v1`, apiKey: 'test-key', compatibility: 'compatible' });
    ConfigParser.setupTestConfig();
  });

  beforeEach(() => {
    mock.clearRequests();
    mock.resetMatchCounts();
    mock.clearFixtures();
    provider = new Provider({ model: openai.chat('strict-model'), config: {}, retryDelay: 1, retryAttempts: 3 } as any);
  });

  afterAll(async () => {
    await mock.stop();
  });

  it('drops the narration tool once the provider rejects the request as invalid twice, and stops offering it to that model', async () => {
    rejectNarrationWith(400);

    const first = await provider.generateWithTools(messages, openai.chat('strict-model'), tools);
    const second = await provider.generateWithTools(messages, openai.chat('strict-model'), tools);

    expect(first.text).toBe('Task details opened');
    expect(second.text).toBe('Task details opened');
    expect(offeredTools()).toEqual([['click', 'commentary'], ['click', 'commentary'], ['click'], ['click']]);
  });

  it('keeps the narration tool when the request succeeds after the invalid-request feedback', async () => {
    mock.on({ sequenceIndex: 0 }, { error: { message: "Tool call validation failed: attempted to call tool 'note' which was not in request.tools", type: 'invalid_request_error' }, status: 400 });
    mock.on({}, { content: 'Task details opened' });

    await provider.generateWithTools(messages, openai.chat('strict-model'), tools);
    await provider.generateWithTools(messages, openai.chat('strict-model'), tools);

    expect(offeredTools()).toEqual([
      ['click', 'commentary'],
      ['click', 'commentary'],
      ['click', 'commentary'],
    ]);
  });

  it('retries without the narration tool after a server error but offers it again on the next request', async () => {
    rejectNarrationWith(502);

    const first = await provider.generateWithTools(messages, openai.chat('strict-model'), tools, { maxRetries: 0 });
    const second = await provider.generateWithTools(messages, openai.chat('strict-model'), tools, { maxRetries: 0 });

    expect(first.text).toBe('Task details opened');
    expect(second.text).toBe('Task details opened');
    expect(offeredTools()).toEqual([['click', 'commentary'], ['click'], ['click', 'commentary'], ['click']]);
  });

  it('keeps the narration tool for a model that accepts it', async () => {
    mock.on({}, { content: 'Task details opened' });

    await provider.generateWithTools(messages, openai.chat('lenient-model'), tools);
    await provider.generateWithTools(messages, openai.chat('lenient-model'), tools);

    expect(offeredTools()).toEqual([
      ['click', 'commentary'],
      ['click', 'commentary'],
    ]);
  });

  function rejectNarrationWith(status: number) {
    mock.on({ predicate: (req) => !!req.tools?.some((t) => t.function.name === 'commentary') }, { error: { message: 'The request contains invalid parameters.', type: 'invalid_request_error' }, status });
    mock.on({}, { content: 'Task details opened' });
  }

  function offeredTools(): string[][] {
    return mock.getRequests().map((entry) => (entry.body?.tools || []).map((t) => t.function.name));
  }
});
