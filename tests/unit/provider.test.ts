import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { ModelMessage } from 'ai';
import { APICallError, tool } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { z } from 'zod';
import { AiError, Provider } from '../../src/ai/provider.js';
import { ConfigParser } from '../../src/config.js';
import type { AIConfig } from '../../src/config.js';
import { executionController } from '../../src/execution-controller.js';
import { Observability } from '../../src/observability.ts';
import { Stats } from '../../src/stats.js';
import { MockAIProvider } from '../mocks/ai-provider.mock.js';

function buildHangingModel(capture: { signal?: AbortSignal; calls?: number }): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    provider: 'test',
    modelId: 'hanging-model',
    doGenerate: async (params: any) => {
      capture.calls = (capture.calls || 0) + 1;
      capture.signal = params.abortSignal;
      return await new Promise((_resolve, reject) => {
        params.abortSignal?.addEventListener('abort', () => {
          const error = new Error('This operation was aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    },
  });
}

function makeToolCallMessage(calls: Array<{ id: string; name: string; input: any }>): ModelMessage {
  return {
    role: 'assistant',
    content: calls.map((c) => ({
      type: 'tool-call' as const,
      toolCallId: c.id,
      toolName: c.name,
      input: c.input,
      args: c.input,
    })),
  };
}

function makeToolResultMessage(results: Array<{ id: string; name: string; output: any }>): ModelMessage {
  return {
    role: 'tool',
    content: results.map((r) => ({
      type: 'tool-result' as const,
      toolCallId: r.id,
      toolName: r.name,
      result: r.output,
      output: r.output,
    })),
  };
}

describe('Provider', () => {
  let provider: Provider;
  let mockAI: MockAIProvider;
  let aiConfig: AIConfig;

  beforeEach(() => {
    mockAI = new MockAIProvider();
    aiConfig = {
      model: mockAI.getModel(),
      apiKey: 'test-key',
      config: {},
      vision: false,
    };
    ConfigParser.getInstance()
      .loadConfig({})
      .catch(() => {});
    provider = new Provider(aiConfig);
  });

  afterEach(() => {
    mockAI.reset();
    Stats.visionDisabled = false;
  });

  describe('constructor', () => {
    it('should initialize with the provided config', () => {
      expect(provider).toBeDefined();
    });
  });

  describe('chat', () => {
    it('should send messages and return AI response', async () => {
      const messages = [{ role: 'user', content: 'Hello' }];
      mockAI.setResponses([{ text: 'Hi there!' }]);

      const response = await provider.chat(messages, mockAI.getModel());

      expect(response.text).toBe('Hi there!');
    });
  });

  describe('generateWithTools', () => {
    it('should handle tools in the request', async () => {
      const messages = [{ role: 'user', content: 'Use a tool' }];
      const tools = {
        testTool: {
          description: 'A test tool',
          parameters: {},
        },
      };
      mockAI.setResponses([{ text: 'Used tool' }]);

      const response = await provider.generateWithTools(messages, mockAI.getModel(), tools);

      expect(response.text).toBe('Used tool');
    });

    it('should use custom timeout when provided', async () => {
      const messages = [{ role: 'user', content: 'Hello' }];
      const tools = {};
      mockAI.setResponses([{ text: 'Response' }]);

      const response = await provider.generateWithTools(messages, mockAI.getModel(), tools, {
        timeout: 5000,
      });

      expect(response.text).toBe('Response');
    });

    it('should offer only the tools the caller passed', async () => {
      const messages = [{ role: 'user', content: 'Hello' }];
      let toolNames: string[] = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'tools-list-model',
        doGenerate: async (params: any) => {
          toolNames = params.tools.map((t: any) => t.name);
          return { text: 'ok', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'ok' }] };
        },
      });

      await provider.generateWithTools(messages, model, { click: tool({ description: 'Click', inputSchema: z.object({}) }) });

      expect(toolNames).toEqual(['click']);
    });

    it.each([
      ['the role effort by default', {}, 'model', 'low'],
      ['the agent effort over the role effort', { agents: { tester: { reasoning: 'high' } } }, 'model', 'high'],
      ['no effort for a role without one', {}, 'agenticModel', undefined],
    ])('should send %s', async (_name, configured: any, role, expected) => {
      let reasoning: any;
      const buildModel = () =>
        new MockLanguageModelV3({
          provider: 'test',
          modelId: 'reasoning-model',
          doGenerate: async (params: any) => {
            reasoning = params.reasoning;
            return { text: 'ok', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'ok' }] };
          },
        });
      Object.assign(aiConfig, { model: buildModel(), agenticModel: buildModel(), reasoning: { model: 'low' } }, configured);

      await provider.chat([{ role: 'user', content: 'Hi' }], (aiConfig as any)[role], { agentName: 'tester' });

      expect(reasoning).toBe(expected);
    });

    it.each([
      ['the agent', { agents: { tester: { toolChoice: 'auto' } } }],
      ['every agent', { toolChoice: 'auto' }],
      ['the agent over every agent', { toolChoice: 'none', agents: { tester: { toolChoice: 'auto' } } }],
    ])('should send the tool choice configured for %s', async (_name, configured: any) => {
      let toolChoice: any;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'agent-tool-choice-model',
        doGenerate: async (params: any) => {
          toolChoice = params.toolChoice;
          return { text: 'ok', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'ok' }] };
        },
      });
      Object.assign(aiConfig, configured);

      await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, { click: tool({ description: 'Click', inputSchema: z.object({}) }) }, { toolChoice: 'required', agentName: 'tester' });

      expect(toolChoice).toEqual({ type: 'auto' });
    });

    it('should relax required tool choice after the provider rejects it', async () => {
      const requests: Array<{ toolChoice: any; toolNames: string[]; prompt: unknown }> = [];
      let calls = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'required-tool-fallback-model',
        doGenerate: (async (params: any) => {
          calls++;
          requests.push({ toolChoice: params.toolChoice, toolNames: params.tools.map((t: any) => t.name), prompt: params.prompt });
          if (calls === 1) {
            throw new APICallError({ url: 'http://test.local/v1/chat', requestBodyValues: {}, statusCode: 400, message: 'Tool choice is required, but model did not call a tool' });
          }
          return { text: 'I need another turn', finishReason: 'stop' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'I need another turn' }], warnings: [] };
        }) as any,
      });
      aiConfig.retryDelay = 1;

      const response = await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, { click: tool({ description: 'Click', inputSchema: z.object({}) }) }, { toolChoice: 'required', maxRetries: 2 });

      expect(response.text).toBe('I need another turn');
      expect(requests[0].toolChoice).toEqual({ type: 'required' });
      expect(requests[1].toolChoice).toEqual({ type: 'auto' });
      expect(requests[1].toolNames).toEqual(['click']);
      expect(JSON.stringify(requests[1].prompt)).toContain('Tool choice is required');
    });

    it('should relay an invalid-request reason thrown by a provider package with its own error class', async () => {
      const prompts: unknown[] = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'own-error-class-model',
        doGenerate: (async (params: any) => {
          prompts.push(params.prompt);
          if (prompts.length === 1) {
            throw Object.assign(new Error('The request contains invalid parameters'), { name: 'AI_APICallError', statusCode: 400, [Symbol.for('vercel.ai.error')]: true, [Symbol.for('vercel.ai.error.AI_APICallError')]: true });
          }
          return { text: 'ok', finishReason: 'stop' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'ok' }], warnings: [] };
        }) as any,
      });
      aiConfig.retryDelay = 1;

      await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, { click: tool({ description: 'Click', inputSchema: z.object({}) }) }, { maxRetries: 2 });

      expect(prompts).toHaveLength(2);
      expect(JSON.stringify(prompts[1])).toContain('The request contains invalid parameters');
    });

    it('should relax required tool choice when the model answers without a tool call', async () => {
      const requests: Array<{ toolChoice: any; toolNames: string[] }> = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'required-tool-text-model',
        doGenerate: (async (params: any) => {
          requests.push({ toolChoice: params.toolChoice, toolNames: params.tools.map((t: any) => t.name) });
          return { finishReason: { unified: 'stop' as const, raw: 'stop' }, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'I need another turn' }], warnings: [] };
        }) as any,
      });
      aiConfig.retryDelay = 1;

      const response = await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, { click: tool({ description: 'Click', inputSchema: z.object({}) }) }, { toolChoice: 'required', maxRetries: 2 });

      expect(response.text).toBe('I need another turn');
      expect(requests).toHaveLength(2);
      expect(requests[0].toolChoice).toEqual({ type: 'required' });
      expect(requests[1].toolChoice).toEqual({ type: 'auto' });
      expect(requests[1].toolNames).toEqual(['click']);
    });

    it('should keep a tool step that ran before the model stopped calling required tools', async () => {
      let calls = 0;
      let executed = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'required-tool-then-text-model',
        doGenerate: (async () => {
          calls++;
          if (calls === 1) {
            return { finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' }, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'tool-call' as const, toolCallId: 'call-1', toolName: 'click', input: '{}' }], warnings: [] };
          }
          return { finishReason: { unified: 'stop' as const, raw: 'stop' }, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'done' }], warnings: [] };
        }) as any,
      });
      aiConfig.retryDelay = 1;
      const tools = {
        click: tool({
          description: 'Click',
          inputSchema: z.object({}),
          execute: async () => {
            executed++;
            return { success: true };
          },
        }),
      };

      const response = await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, tools, { toolChoice: 'required', maxToolRoundtrips: 2, maxRetries: 2 });

      expect(executed).toBe(1);
      expect(response.text).toBe('done');
      expect(response.responseMessages.some((message: any) => message.role === 'tool')).toBe(true);
    });

    it('should return the tool steps that ran when the model call then fails on every attempt', async () => {
      let calls = 0;
      let executed = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'tool-then-provider-error-model',
        doGenerate: (async () => {
          calls++;
          if (calls === 1) {
            return { finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' }, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'tool-call' as const, toolCallId: 'call-1', toolName: 'click', input: '{}' }], warnings: [] };
          }
          throw new APICallError({ message: "Tool call validation failed: attempted to call tool 'unknown' which was not in request.tools", url: 'http://test', requestBodyValues: {}, statusCode: 400, isRetryable: false });
        }) as any,
      });
      aiConfig.retryDelay = 1;
      const tools = {
        click: tool({
          description: 'Click',
          inputSchema: z.object({}),
          execute: async () => {
            executed++;
            return { success: true, action: 'click' };
          },
        }),
      };

      const response = await provider.generateWithTools([{ role: 'user', content: 'Use a tool' }], model, tools, { maxToolRoundtrips: 3, maxRetries: 2 });

      expect(executed).toBe(1);
      expect(response.toolCalls.map((call: any) => call.toolName)).toEqual(['click']);
      expect(response.toolResults[0].output).toEqual({ success: true, action: 'click' });
      expect(response.responseMessages.some((message: any) => message.role === 'tool')).toBe(true);
    });

    it('should not deadlock when a tool execution calls back into the provider', async () => {
      aiConfig.maxParallelRequests = 1;
      const limited = new Provider(aiConfig);
      let innerText = '';
      const innerModel = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'inner-model',
        doGenerate: async () => ({ text: 'inner ok', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'inner ok' }] }),
      });
      const tools = {
        verify: tool({
          description: 'Verify an assertion',
          inputSchema: z.object({ assertion: z.string() }),
          execute: async () => {
            const res = await limited.chat([{ role: 'user', content: 'inner question' }], innerModel);
            innerText = res.text;
            return { success: true };
          },
        }),
      };
      let roundtrip = 0;
      const outerModel = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'outer-model',
        doGenerate: async () => {
          roundtrip++;
          if (roundtrip === 1) {
            return {
              text: undefined,
              toolCalls: [{ toolCallId: 'call-1', toolName: 'verify', args: { assertion: 'x' } }],
              finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
              usage: { inputTokens: 1, outputTokens: 1 },
              content: [{ type: 'tool-call' as const, toolCallId: 'call-1', toolName: 'verify', input: '{"assertion":"x"}' }],
            };
          }
          return { text: 'done', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'done' }] };
        },
      });

      const response = await limited.generateWithTools([{ role: 'user', content: 'go' }], outerModel, tools);

      expect(response.text).toBe('done');
      expect(innerText).toBe('inner ok');
      expect(response.toolResults?.[0]?.output).toEqual({ success: true });
    });
  });

  describe('processImage', () => {
    it('should send raw base64 image data, not a data URL', async () => {
      let capturedParts: any[] = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'vision-model',
        doGenerate: async (params: any) => {
          capturedParts = params.prompt[0].content;
          return { text: 'a picture', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'a picture' }] };
        },
      });
      aiConfig.visionModel = model;
      const visionProvider = new Provider(aiConfig);

      const response = await visionProvider.processImage('What is here?', Buffer.from('fakepng').toString('base64'));

      expect(response.text).toBe('a picture');
      const filePart = capturedParts.find((p) => p.type === 'file');
      expect(filePart).toBeDefined();
      const raw = filePart.data?.type === 'data' ? filePart.data.data : filePart.data;
      expect(raw).toBe(Buffer.from('fakepng').toString('base64'));
    });
  });

  describe('reasoning effort', () => {
    async function requestBody(aiOverrides: any, call: (provider: Provider, model: any) => Promise<any>) {
      let body: any;
      const openrouter = createOpenRouter({
        apiKey: 'test-key',
        fetch: (async (_url: any, init: any) => {
          body = JSON.parse(init.body);
          const message = { role: 'assistant', content: 'ok' };
          return Response.json({ id: 'x', model: body.model, choices: [{ index: 0, message, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
        }) as any,
      });
      const model = openrouter('test/model');
      await call(new Provider({ ...aiConfig, model, visionModel: model, ...aiOverrides }), model);
      return body;
    }

    const messages: ModelMessage[] = [{ role: 'user', content: 'hi' }];
    const chat = (p: Provider, model: any) => p.chat(messages, model, { agentName: 'researcher' });

    it('sends the agent reasoning effort to OpenRouter', async () => {
      const body = await requestBody({ agents: { researcher: { reasoning: 'low' } } }, chat);
      expect(body.reasoning).toEqual({ effort: 'low' });
    });

    it('sends the effort of the model role to OpenRouter', async () => {
      const reasoning = { model: 'low', visionModel: 'high' };
      expect((await requestBody({ reasoning }, (p, model) => p.chat(messages, model))).reasoning).toEqual({ effort: 'low' });
      expect((await requestBody({ reasoning }, (p) => p.processImage('What is here?', 'aGk='))).reasoning).toEqual({ effort: 'high' });
    });

    it('sends it with images too', async () => {
      const body = await requestBody({ agents: { researcher: { reasoning: 'low' } } }, (p) => p.processImage('What is here?', 'aGk=', { agentName: 'researcher' }));
      expect(body.reasoning).toEqual({ effort: 'low' });
    });

    it('leaves the request alone when no effort is asked for', async () => {
      expect((await requestBody({}, chat)).reasoning).toBeUndefined();
      expect((await requestBody({ agents: { researcher: { reasoning: 'provider-default' } } }, chat)).reasoning).toBeUndefined();
    });

    it('does not send none, which models with mandatory reasoning reject', async () => {
      expect((await requestBody({ agents: { researcher: { reasoning: 'none' } } }, chat)).reasoning).toBeUndefined();
    });

    it('lets providerOptions win over the agent reasoning effort', async () => {
      const providerOptions = { openrouter: { reasoning: { effort: 'high' } } };
      const body = await requestBody({ agents: { researcher: { reasoning: 'low', providerOptions } } }, chat);
      expect(body.reasoning).toEqual({ effort: 'high' });
    });
  });

  describe('vision availability', () => {
    it('should report vision disabled after a vision failure', () => {
      aiConfig.visionModel = mockAI.getModel();
      const visionProvider = new Provider(aiConfig);
      expect(visionProvider.hasVision()).toBe(true);

      Stats.visionDisabled = true;
      expect(visionProvider.hasVision()).toBe(false);
    });
  });

  describe('retry functionality', () => {
    it('should retry on API errors', async () => {
      const messages = [{ role: 'user', content: 'Hello' }];
      mockAI.setResponses([{ text: 'Success after retry' }]);
      mockAI.setFailure(true, 2);

      const response = await provider.chat(messages, mockAI.getModel(), { maxRetries: 3 });

      expect(response.text).toBe('Success after retry');
    });

    it('should respect maxRetries option', async () => {
      const messages = [{ role: 'user', content: 'Hello' }];
      mockAI.setResponses([{ text: 'Success' }]);
      mockAI.setFailure(true, 5);

      await expect(provider.chat(messages, mockAI.getModel(), { maxRetries: 2 })).rejects.toThrow(AiError);
    });

    it('relays an invalid-request rejection back to the retry', async () => {
      const prompts: any[] = [];
      let calls = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'test',
        doGenerate: async (params: any) => {
          calls++;
          prompts.push(params.prompt);
          if (calls === 1) {
            throw new APICallError({ url: 'http://test.local/v1/chat', statusCode: 400, message: 'Tool call validation failed: attempted to call a tool which was not in request.tools' });
          }
          return { text: 'recovered', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'recovered' }] };
        },
      });
      const correctingProvider = new Provider(aiConfig);
      const tools = { finish: tool({ description: 'Finish the test', inputSchema: z.object({}), execute: async () => ({ success: true }) }) };

      const response = await correctingProvider.generateWithTools([{ role: 'user', content: 'go' }], model, tools, { maxRetries: 3 });

      expect(response.text).toBe('recovered');
      expect(calls).toBe(2);
      const relayed = prompts[1].at(-1);
      expect(relayed.role).toBe('user');
      expect(JSON.stringify(relayed.content)).toContain('attempted to call a tool which was not in request.tools');
    });

    it('carries tool steps that already ran into the retry', async () => {
      const prompts: any[] = [];
      let calls = 0;
      let created = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'test',
        doGenerate: async (params: any) => {
          calls++;
          prompts.push(params.prompt);
          if (calls === 1) {
            return {
              text: undefined,
              toolCalls: [{ toolCallId: 'c1', toolName: 'create', args: { name: 'suite' } }],
              finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
              usage: { inputTokens: 1, outputTokens: 1 },
              content: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'create', input: JSON.stringify({ name: 'suite' }) }],
            };
          }
          if (calls === 2) {
            throw new APICallError({ url: 'http://test.local/v1/chat', statusCode: 400, message: 'Tool call validation failed: attempted to call a tool which was not in request.tools' });
          }
          return { text: 'done', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'done' }] };
        },
      });
      aiConfig.retryDelay = 1;
      const retryingProvider = new Provider(aiConfig);
      const tools = {
        create: tool({
          description: 'Create a record',
          inputSchema: z.object({ name: z.string() }),
          execute: async () => {
            created++;
            return { id: 1 };
          },
        }),
      };

      const response = await retryingProvider.generateWithTools([{ role: 'user', content: 'go' }], model, tools, { maxRetries: 3 });

      expect(created).toBe(1);
      expect(JSON.stringify(prompts[2])).toContain('c1');
      expect(response.responseMessages.filter((m: any) => m.role === 'tool')).toHaveLength(1);
      expect(response.responseMessages.at(-1).content).toEqual([{ type: 'text', text: 'done' }]);
    });

    it('returns the tool steps that ran when the provider rejects every retry', async () => {
      let calls = 0;
      let created = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'test',
        doGenerate: async () => {
          calls++;
          if (calls === 1) {
            return {
              text: undefined,
              toolCalls: [{ toolCallId: 'c1', toolName: 'create', args: { name: 'suite' } }],
              finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
              usage: { inputTokens: 1, outputTokens: 1 },
              content: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'create', input: JSON.stringify({ name: 'suite' }) }],
            };
          }
          throw new APICallError({ url: 'http://test.local/v1/chat', statusCode: 400, message: 'Tool choice is required, but model did not call a tool' });
        },
      });
      aiConfig.retryDelay = 1;
      const retryingProvider = new Provider(aiConfig);
      const tools = {
        create: tool({
          description: 'Create a record',
          inputSchema: z.object({ name: z.string() }),
          execute: async () => {
            created++;
            return { id: 1 };
          },
        }),
      };

      const response = await retryingProvider.generateWithTools([{ role: 'user', content: 'go' }], model, tools, { maxRetries: 2 });

      expect(created).toBe(1);
      expect(response.text).toBe('');
      expect(response.responseMessages).toHaveLength(2);
      expect(response.responseMessages[1].role).toBe('tool');
    });

    it('should honor configured retry attempts and delay', () => {
      aiConfig.retryAttempts = 7;
      aiConfig.retryDelay = 250;
      const configured = new Provider(aiConfig);

      const opts = (configured as any).getRetryOptions();

      expect(opts.maxAttempts).toBe(7);
      expect(opts.baseDelay).toBe(250);
    });
  });

  describe('model call concurrency', () => {
    it('should serialize model calls when maxParallelRequests is 1', async () => {
      aiConfig.maxParallelRequests = 1;
      const limited = new Provider(aiConfig);
      const events: string[] = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'slow-model',
        doGenerate: async () => {
          events.push('start');
          await new Promise((resolve) => setTimeout(resolve, 30));
          events.push('end');
          return { text: 'ok', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'ok' }] };
        },
      });

      await Promise.all([limited.chat([{ role: 'user', content: 'a' }], model), limited.chat([{ role: 'user', content: 'b' }], model)]);

      expect(events).toEqual(['start', 'end', 'start', 'end']);
    });
  });

  describe('oracle', () => {
    it('takes the judge answer when the judge is sure', async () => {
      provider.setJudge({ assert: async () => false } as any);
      provider.generateObject = async () => {
        throw new Error('should not be asked');
      };

      expect(await provider.oracle('The tab is active', {})).toBe(false);
    });

    it('asks the agentic model when the judge is unsure or absent', async () => {
      provider.setJudge({ assert: async () => null } as any);
      let asked = '';
      provider.generateObject = async (messages: any) => {
        asked = messages[0].content;
        return { object: { holds: true } };
      };

      expect(await provider.oracle('The tab is active', { assertions: [] })).toBe(true);
      expect(asked).toContain('The tab is active');

      provider.setJudge(null);
      expect(await provider.oracle('The tab is active', {})).toBe(true);
    });

    it('answers null instead of false when the model call fails', async () => {
      provider.setJudge(null);
      provider.generateObject = async () => {
        throw new Error('rate limited');
      };

      expect(await provider.oracle('The tab is active', {})).toBeNull();
    });
  });

  describe('generateObject', () => {
    it('should skip generateObject test due to schema complexity', () => {
      expect(true).toBe(true);
    });

    it('should handle schema validation errors', async () => {
      const messages = [{ role: 'user', content: 'Generate object' }];
      const schema = {
        type: 'object',
        properties: {
          name: { type: 'string' },
        },
        required: ['name'],
      };

      mockAI.setResponses([{ object: { wrongField: 'value' } }]);

      await expect(provider.generateObject(messages, schema)).rejects.toThrow(AiError);
    });

    it('should ask for plain JSON when structured output comes back empty', async () => {
      const calls: any[] = [];
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'empty-structured-model',
        doGenerate: async (params: any) => {
          calls.push(params);
          if (params.responseFormat?.type === 'json') {
            return { finishReason: 'other' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [] };
          }
          return { finishReason: 'stop' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: '```json\n{"name":"suite"}\n```' }] };
        },
      });
      aiConfig.retryDelay = 1;
      const retrying = new Provider(aiConfig);

      const response = await retrying.generateObject([{ role: 'user', content: 'Generate object' }], z.object({ name: z.string() }), model);

      expect(response.object).toEqual({ name: 'suite' });
      expect(calls).toHaveLength(4);
      const fallback = calls[3];
      expect(fallback.responseFormat?.type).not.toBe('json');
      expect(JSON.stringify(fallback.prompt)).toContain('\\"name\\"');
    });

    it('should fail when the plain JSON fallback does not match the schema', async () => {
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'empty-structured-model',
        doGenerate: async (params: any) => {
          if (params.responseFormat?.type === 'json') {
            return { finishReason: 'other' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [] };
          }
          return { finishReason: 'stop' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: '{"title":"suite"}' }] };
        },
      });
      aiConfig.retryDelay = 1;
      const retrying = new Provider(aiConfig);

      await expect(retrying.generateObject([{ role: 'user', content: 'Generate object' }], z.object({ name: z.string() }), model)).rejects.toThrow(AiError);
    });
  });

  describe('conversation methods', () => {
    it('should start a new conversation with system message', () => {
      const systemMessage = 'You are a helpful assistant';
      const conversation = provider.startConversation(systemMessage);

      expect(conversation).toBeDefined();
      expect(conversation.messages).toHaveLength(1);
      expect(conversation.messages[0].role).toBe('system');
      expect(conversation.messages[0].content).toBe(systemMessage);
    });
  });

  describe('compactMessagesForRetry', () => {
    it('should return null for 5 or fewer messages', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
        { role: 'assistant', content: 'd' },
      ];
      expect(Provider.compactMessagesForRetry(messages)).toBeNull();
    });

    it('should preserve system message and last 4 messages', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system prompt' },
        { role: 'user', content: 'msg1' },
        { role: 'assistant', content: 'msg2' },
        { role: 'user', content: 'msg3' },
        { role: 'assistant', content: 'msg4' },
        { role: 'user', content: 'msg5' },
        { role: 'assistant', content: 'msg6' },
        { role: 'user', content: 'msg7' },
        { role: 'assistant', content: 'msg8' },
      ];
      const result = Provider.compactMessagesForRetry(messages)!;
      expect(result).not.toBeNull();
      expect(result[0].content).toBe('system prompt');
      expect(result[1].role).toBe('user');
      expect(result[1].content as string).toContain('[Previous conversation compacted');
      expect(result[result.length - 1].content).toBe('msg8');
      expect(result[result.length - 2].content).toBe('msg7');
      expect(result[result.length - 3].content).toBe('msg6');
      expect(result[result.length - 4].content).toBe('msg5');
    });

    it('should generate correct tool call stats', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        makeToolCallMessage([
          { id: 'c1', name: 'click', input: { locator: 'Save' } },
          { id: 'c2', name: 'click', input: { locator: 'Cancel' } },
        ]),
        makeToolResultMessage([
          { id: 'c1', name: 'click', output: { success: true, url: '/dashboard' } },
          { id: 'c2', name: 'click', output: { success: false, message: 'Element not found' } },
        ]),
        makeToolCallMessage([{ id: 'c3', name: 'type', input: { text: 'hello' } }]),
        makeToolResultMessage([{ id: 'c3', name: 'type', output: { success: true } }]),
        { role: 'user', content: 'tail1' },
        { role: 'assistant', content: 'tail2' },
        { role: 'user', content: 'tail3' },
        { role: 'assistant', content: 'tail4' },
      ];
      const result = Provider.compactMessagesForRetry(messages)!;
      const summary = result[1].content as string;
      expect(summary).toContain('click: 2 calls (1 successful, 1 failed)');
      expect(summary).toContain('type: 1 calls (1 successful)');
      expect(summary).toContain('/dashboard');
      expect(summary).toContain('click("Cancel"): Element not found');
      expect(summary).not.toContain('<');
    });

    it('should include orphaned tool message preceding assistant in tail', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'middle1' },
        { role: 'assistant', content: 'middle2' },
        makeToolCallMessage([{ id: 'c1', name: 'click', input: { locator: 'btn' } }]),
        makeToolResultMessage([{ id: 'c1', name: 'click', output: { success: true } }]),
        { role: 'user', content: 'tail2' },
        { role: 'assistant', content: 'tail3' },
      ];
      const result = Provider.compactMessagesForRetry(messages)!;
      expect(result).not.toBeNull();
      const roles = result.map((m) => m.role);
      expect(roles).toContain('assistant');
      const toolIdx = result.findIndex((m) => m.role === 'tool');
      if (toolIdx > 0) {
        expect(result[toolIdx - 1].role).toBe('assistant');
      }
    });

    it('should handle output.type === json wrapped results', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        makeToolCallMessage([{ id: 'c1', name: 'click', input: { locator: 'Link' } }]),
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result' as const,
              toolCallId: 'c1',
              toolName: 'click',
              result: { type: 'json', value: { success: false, message: 'Not found' } },
              output: { type: 'json', value: { success: false, message: 'Not found' } },
            },
          ],
        },
        { role: 'user', content: 'tail1' },
        { role: 'assistant', content: 'tail2' },
        { role: 'user', content: 'tail3' },
        { role: 'assistant', content: 'tail4' },
      ];
      const result = Provider.compactMessagesForRetry(messages)!;
      const summary = result[1].content as string;
      expect(summary).toContain('click: 1 calls');
      expect(summary).toContain('1 failed');
      expect(summary).toContain('Not found');
    });

    it('should cap failed attempts at 10', () => {
      const calls = Array.from({ length: 15 }, (_, i) => ({
        id: `c${i}`,
        name: 'click',
        input: { locator: `btn${i}` },
      }));
      const results = Array.from({ length: 15 }, (_, i) => ({
        id: `c${i}`,
        name: 'click',
        output: { success: false, message: `Error ${i}` },
      }));

      const messages: ModelMessage[] = [{ role: 'system', content: 'system' }, makeToolCallMessage(calls), makeToolResultMessage(results), { role: 'user', content: 'tail1' }, { role: 'assistant', content: 'tail2' }, { role: 'user', content: 'tail3' }, { role: 'assistant', content: 'tail4' }];
      const result = Provider.compactMessagesForRetry(messages)!;
      const summary = result[1].content as string;
      const failedLines = summary.split('\n').filter((l) => l.startsWith('- click("'));
      expect(failedLines.length).toBe(10);
    });

    it('should not contain XML tags in summary', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: '<html>some html</html>' },
        { role: 'assistant', content: 'response' },
        { role: 'user', content: 'more context' },
        { role: 'assistant', content: 'more response' },
        { role: 'user', content: 'tail1' },
        { role: 'assistant', content: 'tail2' },
        { role: 'user', content: 'tail3' },
        { role: 'assistant', content: 'tail4' },
      ];
      const result = Provider.compactMessagesForRetry(messages)!;
      const summary = result[1].content as string;
      expect(summary).not.toContain('<html>');
      expect(summary).not.toContain('</html>');
    });
  });

  describe('tryReduceMessages', () => {
    it('should try trim first at level 0', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: `<data>${'x'.repeat(5000)}</data>` },
        { role: 'assistant', content: 'response' },
      ];
      const result = (provider as any).tryReduceMessages(messages, 0);
      expect(result).not.toBeNull();
      expect(result.nextLevel).toBe(1);
      expect(result.messages[1].content as string).toContain('[...trimmed...]');
    });

    it('should fall back to compact at level 0 when trim returns null', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'short1' },
        { role: 'assistant', content: 'short2' },
        { role: 'user', content: 'short3' },
        { role: 'assistant', content: 'short4' },
        { role: 'user', content: 'short5' },
        { role: 'assistant', content: 'short6' },
      ];
      const result = (provider as any).tryReduceMessages(messages, 0);
      expect(result).not.toBeNull();
      expect(result.nextLevel).toBe(2);
      expect(result.messages[1].content as string).toContain('[Previous conversation compacted');
    });

    it('should try compact only at level 1', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'msg1' },
        { role: 'assistant', content: 'msg2' },
        { role: 'user', content: 'msg3' },
        { role: 'assistant', content: 'msg4' },
        { role: 'user', content: 'msg5' },
        { role: 'assistant', content: 'msg6' },
      ];
      const result = (provider as any).tryReduceMessages(messages, 1);
      expect(result).not.toBeNull();
      expect(result.nextLevel).toBe(2);
    });

    it('should return null at level 2', () => {
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'msg1' },
      ];
      const result = (provider as any).tryReduceMessages(messages, 2);
      expect(result).toBeNull();
    });
  });

  describe('getTelemetry', () => {
    it('honors the telemetryFunctionId option shorthand', () => {
      (provider as any).telemetryEnabled = true;
      const telemetry = (provider as any).getTelemetry({ telemetryFunctionId: 'researcher.textContent' });
      expect(telemetry?.functionId).toBe('researcher.textContent');
    });

    it('lets an explicit telemetry.functionId win over the shorthand', () => {
      (provider as any).telemetryEnabled = true;
      const telemetry = (provider as any).getTelemetry({ telemetry: { functionId: 'explicit' }, telemetryFunctionId: 'shorthand' });
      expect(telemetry?.functionId).toBe('explicit');
    });
  });

  describe('context length recovery', () => {
    it('reduces messages and retries when a context-length error is thrown', async () => {
      let calls = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'ctx-model',
        doGenerate: async () => {
          calls++;
          if (calls === 1) throw new Error('context length exceeded');
          return {
            text: 'recovered',
            finishReason: 'stop' as const,
            usage: { inputTokens: 5, outputTokens: 5 },
            content: [{ type: 'text' as const, text: 'recovered' }],
          };
        },
      });
      const messages: ModelMessage[] = [
        { role: 'system', content: 'system' },
        { role: 'user', content: `<data>${'x'.repeat(5000)}</data>` },
        { role: 'assistant', content: 'response' },
      ];

      const response = await provider.chat(messages, model, { maxRetries: 1 });

      expect(response.text).toBe('recovered');
      expect(calls).toBe(2);
    });

    it('keeps tool steps that already ran when it reduces messages', async () => {
      const prompts: any[] = [];
      let calls = 0;
      let created = 0;
      const model = new MockLanguageModelV3({
        provider: 'test',
        modelId: 'ctx-tools-model',
        doGenerate: async (params: any) => {
          calls++;
          prompts.push(params.prompt);
          if (calls === 1) {
            return {
              text: undefined,
              toolCalls: [{ toolCallId: 'c1', toolName: 'create', args: { name: 'suite' } }],
              finishReason: { unified: 'tool-calls' as const, raw: 'tool_calls' },
              usage: { inputTokens: 1, outputTokens: 1 },
              content: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'create', input: JSON.stringify({ name: 'suite' }) }],
            };
          }
          if (calls === 2) throw new Error('context length exceeded');
          return { text: 'recovered', finishReason: 'stop' as const, usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text: 'recovered' }] };
        },
      });
      const tools = {
        create: tool({
          description: 'Create a record',
          inputSchema: z.object({ name: z.string() }),
          execute: async () => {
            created++;
            return { id: 1 };
          },
        }),
      };
      const messages: ModelMessage[] = [{ role: 'user', content: `<data>${'x'.repeat(5000)}</data>` }];

      const response = await provider.generateWithTools(messages, model, tools, { maxRetries: 1 });

      expect(created).toBe(1);
      expect(response.text).toBe('recovered');
      expect(JSON.stringify(prompts[2])).toContain('c1');
      expect(response.responseMessages.filter((m: any) => m.role === 'tool')).toHaveLength(1);
    });
  });

  describe('score', () => {
    let fetchSpy: ReturnType<typeof spyOn>;
    let spanSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"id":"s1"}'));
      spanSpy = spyOn(Observability, 'getSpan').mockReturnValue({ spanContext: () => ({ traceId: 'trace-1' }) } as any);
      aiConfig.langfuse = { enabled: true, publicKey: 'pk', secretKey: 'sk', baseUrl: 'http://langfuse.test' };
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      spanSpy.mockRestore();
    });

    it('attaches a categorical score to the trace being recorded', async () => {
      (provider as any).telemetryEnabled = true;
      await provider.score('test_result', 'passed', 'all good');
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('http://langfuse.test/api/public/scores');
      expect(init.headers.Authorization).toBe(`Basic ${btoa('pk:sk')}`);
      expect(JSON.parse(init.body)).toEqual({ traceId: 'trace-1', name: 'test_result', value: 'passed', comment: 'all good', dataType: 'CATEGORICAL' });
    });

    it('sends nothing when tracing is off', async () => {
      await provider.score('test_result', 'passed');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('does not fail the run when Langfuse is unreachable', async () => {
      (provider as any).telemetryEnabled = true;
      fetchSpy.mockRejectedValue(new Error('offline'));
      await provider.score('test_result', 'failed');
    });
  });

  describe('abort on idle timeout', () => {
    it('retries an internal idle timeout instead of treating it as a user abort', async () => {
      const capture: { signal?: AbortSignal; calls?: number } = {};
      const model = buildHangingModel(capture);
      const messages: ModelMessage[] = [{ role: 'user', content: 'hi' }];

      await expect(provider.generateObject(messages, z.object({ name: z.string() }), model, { timeout: 20, maxRetries: 2 })).rejects.toThrow('AI request timeout');

      expect(capture.calls).toBe(2);
    });

    it('aborts the in-flight request when the idle timeout fires', async () => {
      const capture: { signal?: AbortSignal } = {};
      const model = buildHangingModel(capture);
      const messages: ModelMessage[] = [{ role: 'user', content: 'hi' }];

      const rejected = await provider
        .generateWithTools(messages, model, {}, { timeout: 20, maxRetries: 1 })
        .then(() => false)
        .catch(() => true);

      expect(rejected).toBe(true);
      expect(capture.signal?.aborted).toBe(true);
    });

    it('propagates the global execution abort through the combined signal', async () => {
      executionController.startExecution();
      const capture: { signal?: AbortSignal; calls?: number } = {};
      const model = buildHangingModel(capture);
      const messages: ModelMessage[] = [{ role: 'user', content: 'hi' }];

      const pending = provider.generateWithTools(messages, model, {}, { timeout: 60000, maxRetries: 3 });
      while (!capture.signal) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      executionController.interrupt();

      const rejected = await pending.then(() => false).catch(() => true);
      const aborted = capture.signal?.aborted === true;
      executionController.reset();

      expect(rejected).toBe(true);
      expect(aborted).toBe(true);
      expect(capture.calls).toBe(1);
    });
  });
});
