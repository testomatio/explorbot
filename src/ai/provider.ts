import { AsyncLocalStorage } from 'node:async_hooks';
import { OpenTelemetry } from '@ai-sdk/otel';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { APICallError, NoObjectGeneratedError, NoOutputGeneratedError, Output, RetryError, ToolChoiceViolationError, asSchema, extractJsonMiddleware, generateText, isStepCount, parsePartialJson, registerTelemetry, tool, wrapLanguageModel } from 'ai';
import type { ModelMessage } from 'ai';
import dedent from 'dedent';
import { z } from 'zod';
import { clearActivity, setActivity } from '../activity.ts';
import { type AIConfig, PROVIDERS, configuredModels, modelName as getModelName, modelProvider } from '../config.js';
import { executionController } from '../execution-controller.ts';
import { Observability } from '../observability.ts';
import { Stats } from '../stats.ts';
import { getCliName } from '../utils/cli-name.js';
import { createDebug, tag } from '../utils/logger.js';
import { type RetryOptions, withRetry } from '../utils/retry.js';
import { RulesLoader } from '../utils/rules-loader.ts';
import { Conversation, NARRATION_TOOL, toToolExecution } from './conversation.js';
import type { Judge } from './judge.ts';

const debugLog = createDebug('explorbot:provider');
const promptLog = createDebug('explorbot:provider:out');
const responseLog = createDebug('explorbot:provider:in');

class AiError extends Error {}
export class ContextLengthError extends Error {}

const DEFAULT_PARALLEL_REQUESTS = 4;

const modelSlotContext = new AsyncLocalStorage<boolean>();

const HARMONY_CHANNELS = ['commentary', 'analysis', 'final'];

function createHarmonyChannelFallbackTool() {
  return tool({
    description: 'Internal compatibility fallback for model channel output. Do not call directly.',
    inputSchema: z.record(z.string(), z.any()),
    execute: async () => ({ message: 'Noted. Continue with your next action.' }),
  });
}

function withHarmonyChannelFallback(tools: any): any {
  if (tools?.commentary) return tools;
  return { ...tools, commentary: createHarmonyChannelFallbackTool() };
}

let telemetryRegistered = false;
let beforeExitFlushHooked = false;
let activeOtelSdk: NodeSDK | null = null;

export async function flushTelemetry(): Promise<void> {
  const sdk = activeOtelSdk;
  activeOtelSdk = null;
  if (!sdk) return;
  await sdk.shutdown().catch((error) => debugLog(`Telemetry flush failed: ${error instanceof Error ? error.message : error}`));
}

const CONTEXT_LENGTH_PATTERNS = ['reduce the length', 'context length', 'maximum context', 'token limit', 'too many tokens', 'max_tokens', 'context_length_exceeded', 'output truncated at maxtokens'];

function extractCachedTokens(usage: any): number {
  return usage?.inputTokenDetails?.cacheReadTokens ?? 0;
}

function abortAfterIdle(ms: number, state: { cancelled: boolean; timedOut: boolean }, controller: AbortController, busy: { tools: number }): Promise<never> {
  return new Promise((_, reject) => {
    const tick = () => {
      if (state.cancelled) return;
      if (executionController.isAwaitingInput() || busy.tools > 0) {
        setTimeout(tick, ms);
        return;
      }
      state.timedOut = true;
      controller.abort();
      reject(new Error('AI request timeout'));
    };
    setTimeout(tick, ms);
  });
}

function combinedAbortSignal(controller: AbortController): AbortSignal {
  const executionSignal = executionController.getAbortSignal();
  if (!executionSignal) return controller.signal;
  return AbortSignal.any([controller.signal, executionSignal]);
}

export class Provider {
  private config: AIConfig;
  private judge: Judge | null = null;
  private telemetryEnabled = false;
  private otelSdk: NodeSDK | null = null;
  private defaultRetryOptions: RetryOptions = {
    maxAttempts: 3,
    baseDelay: 1000,
    maxDelay: 10000,
    retryCondition: (error: Error) => {
      return (
        (error.name === 'AI_APICallError' ||
          error.name === 'AI_ToolChoiceViolationError' ||
          error.message.includes('timeout') ||
          error.message.includes('network') ||
          error.message.includes('rate limit') ||
          error.message.includes('AI request timeout') ||
          error.message.includes('schema') ||
          error.message.includes('No object generated') ||
          error.message.includes('No output generated') ||
          error.message.includes('No response text') ||
          error.message.includes('validate JSON')) &&
        !error.message.includes('output truncated at maxTokens')
      );
    },
  };

  lastConversation: Conversation | null = null;
  private activeModelCalls = 0;
  private modelCallWaiters: (() => void)[] = [];
  private modelsRejectingNarration = new Set<string>();

  constructor(config: AIConfig) {
    if (!config?.model) {
      throw new AiError(`AI model is not configured. Set ai.model in your config file, or pick one with ${getCliName()} recommended-models`);
    }
    this.config = config;
    this.initLangfuse();
  }

  async validateConnection(): Promise<void> {
    try {
      await generateText({
        model: this.config.model,
        prompt: 'hi',
      });
    } catch (error: any) {
      const envKey = PROVIDERS[modelProvider(this.config.model)]?.envKey;
      const apiKey = envKey && process.env[envKey];
      if (envKey && !apiKey) throw new AiError(`AI connection failed: ${envKey} is not set. ${error.message}`);
      if (apiKey && [401, 403].includes(error.statusCode)) {
        throw new AiError(`AI connection failed: ${error.message}. ${envKey}=${apiKey.slice(0, 5)}**${apiKey.slice(-3)} was rejected, check the key`);
      }
      throw new AiError(`AI connection failed: ${error.message}`);
    }
  }

  async stop(): Promise<void> {
    await flushTelemetry();
  }

  getModelForAgent(agentName?: string): any {
    if (!agentName) {
      return this.config.model;
    }

    const agentConfig = this.config.agents?.[agentName as keyof typeof this.config.agents];
    return agentConfig?.model || this.config.model;
  }

  setJudge(judge: Judge | null): void {
    this.judge = judge;
  }

  async oracle(statement: string, state: unknown, options: any = {}): Promise<boolean | null> {
    const { screenshot, ...generateOptions } = options;
    let judgeState = state;
    if (screenshot) judgeState = { ...(state as object), screenshot: `data:image/png;base64,${screenshot.toString('base64')}` };
    const judged = await this.judge?.assert(statement, judgeState);
    if (typeof judged === 'boolean') return judged;

    const schema = z.object({ holds: z.boolean().describe('whether the statement is true') });
    let content: any = `${statement}\n\n${JSON.stringify(state, null, 2)}`;
    if (screenshot)
      content = [
        { type: 'text', text: content },
        { type: 'file', mediaType: 'image/png', data: screenshot },
      ];
    const response = await this.generateObject([{ role: 'user' as const, content }], schema, this.getAgenticModel(generateOptions.agentName), generateOptions).catch(() => null);
    if (!response) return null;
    return response.object?.holds === true;
  }

  getAgenticModel(agentName?: string): any {
    if (agentName) {
      const agentConfig = this.config.agents?.[agentName as keyof typeof this.config.agents];
      if (agentConfig?.model) return agentConfig.model;
    }
    return this.config.agenticModel || this.config.model;
  }

  getVisionModel(): any {
    return this.config.visionModel;
  }

  getConfiguredModels(): Record<string, string> {
    const models: Record<string, string> = {};
    for (const [role, model] of Object.entries(configuredModels(this.config))) models[role] = model.name;
    return models;
  }

  getSystemPromptForAgent(agentName: string, currentUrl?: string): string | undefined {
    const agentConfig = this.config.agents?.[agentName as keyof typeof this.config.agents];
    const parts: string[] = [];

    if (agentConfig?.rules && currentUrl) {
      const rulesText = RulesLoader.loadRules(agentName, agentConfig.rules, currentUrl);
      if (rulesText) parts.push(rulesText);
    }

    if (agentConfig?.systemPrompt) parts.push(agentConfig.systemPrompt);

    return parts.length > 0 ? parts.join('\n\n') : undefined;
  }

  private getProviderOptionsForAgent(agentName: string): Record<string, any> | undefined {
    const agentConfig = this.config.agents?.[agentName as keyof typeof this.config.agents];
    return agentConfig?.providerOptions;
  }

  private getReasoningForAgent(agentName?: string): string | undefined {
    if (!agentName) return undefined;
    const agentConfig = this.config.agents?.[agentName as keyof typeof this.config.agents];
    return agentConfig?.reasoning;
  }

  private getRetryOptions(options: any = {}): RetryOptions {
    return {
      ...this.defaultRetryOptions,
      maxAttempts: options.maxRetries || this.config.retryAttempts || this.defaultRetryOptions.maxAttempts,
      baseDelay: this.config.retryDelay || this.defaultRetryOptions.baseDelay,
    };
  }

  private async withModelRequestSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (modelSlotContext.getStore()) return fn();
    const limit = Math.max(1, this.config.maxParallelRequests ?? DEFAULT_PARALLEL_REQUESTS);
    if (this.activeModelCalls >= limit || this.modelCallWaiters.length > 0) {
      await new Promise<void>((resolve) => this.modelCallWaiters.push(resolve));
    } else {
      this.activeModelCalls++;
    }
    try {
      return await modelSlotContext.run(true, fn);
    } finally {
      const next = this.modelCallWaiters.shift();
      if (next) next();
      else this.activeModelCalls--;
    }
  }

  private mergeProviderOptions(config: Record<string, any>, agentName?: string): Record<string, any> {
    if (!agentName) return config;
    const agentOptions = this.getProviderOptionsForAgent(agentName);
    if (!agentOptions) return config;
    return {
      ...config,
      providerOptions: { ...config.providerOptions, ...agentOptions },
    };
  }

  private finalizeConfig(config: Record<string, any>, options: any, telemetry: any): void {
    if (telemetry) config.telemetry = telemetry;
    const reasoning = this.getReasoningForAgent(options.agentName);
    if (reasoning) config.reasoning ??= reasoning;
  }

  private buildGenerateConfig(defaults: Record<string, any>, overrides: Record<string, any>, options: any): Record<string, any> {
    const telemetry = this.getTelemetry(options);
    const config = this.mergeProviderOptions(
      {
        ...defaults,
        allowSystemInMessages: true,
        ...(this.config.config || {}),
        ...options,
        ...overrides,
      },
      options.agentName
    );
    this.finalizeConfig(config, options, telemetry);
    return config;
  }

  private recordUsage(agentName: string, modelName: string, usage: any): void {
    if (!usage) return;
    Stats.recordTokens(agentName, modelName, {
      input: usage.inputTokens ?? 0,
      output: usage.outputTokens ?? 0,
      total: usage.totalTokens ?? 0,
      cached: extractCachedTokens(usage),
    });
  }

  private async raceWithIdleTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, timeoutMs: number, busy: { tools: number } = { tools: 0 }): Promise<T> {
    const state = { cancelled: false, timedOut: false };
    const controller = new AbortController();
    const combinedSignal = combinedAbortSignal(controller);
    try {
      return await Promise.race([fn(combinedSignal), abortAfterIdle(timeoutMs, state, controller, busy)]);
    } catch (error) {
      if (state.timedOut && !executionController.getAbortSignal()?.aborted) {
        throw new Error('AI request timeout', { cause: error });
      }
      throw error;
    } finally {
      state.cancelled = true;
    }
  }

  private async recoverFromContextLength(error: any, messages: ModelMessage[], options: any, retry: (messages: ModelMessage[], options: any) => Promise<any>): Promise<any> {
    const reduced = this.tryReduceMessages(messages, options._contextRetryLevel || 0);
    if (!reduced) throw new ContextLengthError(error.message || error.toString());
    tag('warning').log('Context length exceeded, retrying with reduced messages...');
    return retry(reduced.messages, { ...options, _contextRetryLevel: reduced.nextLevel });
  }

  private async recoverWithPlainJson(messages: ModelMessage[], schema: any, model: any, options: any): Promise<any> {
    const target = asSchema(schema);
    tag('warning').log(`${getModelName(model)} returned no structured output, asking for plain JSON instead`);
    const instruction = dedent`
      Respond with a single JSON object that matches this JSON Schema, and nothing else:
      ${JSON.stringify(await target.jsonSchema)}
    `;
    const response = await this.chat([...messages, { role: 'user', content: instruction }], wrapLanguageModel({ model, middleware: extractJsonMiddleware() }), options);

    const parsed = await parsePartialJson(response.text);
    if (parsed.state !== 'successful-parse') throw new AiError('No object generated: plain JSON fallback returned no parsable JSON');
    const validated = await target.validate?.(parsed.value);
    if (validated && !validated.success) throw new AiError(`No object generated: plain JSON fallback did not match the schema: ${validated.error.message}`);

    responseLog(parsed.value);
    return { ...response, object: validated?.value ?? parsed.value };
  }

  private initLangfuse() {
    const { enabled, publicKey, secretKey, baseUrl } = this.config.langfuse || {};

    if (!enabled || !publicKey || !secretKey) {
      return;
    }

    const processor = new LangfuseSpanProcessor({
      publicKey,
      secretKey,
      baseUrl,
    });
    this.otelSdk = new NodeSDK({
      spanProcessors: [processor],
      instrumentations: [],
    });
    activeOtelSdk = this.otelSdk;
    void this.otelSdk.start();
    if (!beforeExitFlushHooked) {
      process.on('beforeExit', () => void flushTelemetry());
      beforeExitFlushHooked = true;
    }
    if (!telemetryRegistered) {
      registerTelemetry(new OpenTelemetry());
      telemetryRegistered = true;
    }
    this.telemetryEnabled = true;
  }

  private getTelemetry(options: any) {
    if (!this.telemetryEnabled) {
      return undefined;
    }

    const runTelemetry = Observability.getTelemetry();

    let optionTelemetry = options.telemetry;
    if (options.telemetryFunctionId && !optionTelemetry?.functionId) {
      optionTelemetry = { ...optionTelemetry, functionId: options.telemetryFunctionId };
    }

    if (!optionTelemetry) {
      return runTelemetry;
    }

    if (!runTelemetry) {
      return optionTelemetry;
    }

    return {
      ...runTelemetry,
      ...optionTelemetry,
      metadata: {
        ...runTelemetry.metadata,
        ...optionTelemetry.metadata,
      },
    };
  }

  startConversation(systemMessage: string, agentName?: string, model?: any) {
    const resolvedModel = model || this.getModelForAgent(agentName);
    return new Conversation(
      [
        {
          role: 'system',
          content: systemMessage,
        },
      ],
      resolvedModel
    );
  }

  async invokeConversation(conversation: Conversation, tools?: any, options: any = {}): Promise<{ conversation: Conversation; response: any; toolExecutions?: any[] } | null> {
    const response = tools ? await this.generateWithTools(conversation.messages, conversation.model, tools, options) : await this.chat(conversation.messages, conversation.model, options);

    const responseMessages = response.responseMessages || [];
    if (responseMessages.length > 0) {
      conversation.messages.push(...responseMessages);
      tag('debug').log('Added', responseMessages.length, 'messages from response');
    } else {
      conversation.addAssistantText(response.text || '');
    }

    this.lastConversation = conversation;

    const toolCalls = response.toolCalls || [];
    const toolResults = response.toolResults || [];

    const resultsById = new Map(toolResults.map((r: any) => [r.toolCallId, r]));
    const toolExecutions = toolCalls.filter((call: any) => call.toolName !== NARRATION_TOOL).map((call: any) => toToolExecution(call.toolName || '', call.input, resultsById.get(call.toolCallId)?.output));

    return { conversation, response, toolExecutions };
  }

  async chat(messages: ModelMessage[], model: any, options: any = {}): Promise<any> {
    const modelName = getModelName(model);
    setActivity(`🤖 Asking ${modelName}`, 'ai');
    promptLog(`Using model: ${modelName}`);

    const config = this.buildGenerateConfig({ maxOutputTokens: 16384 }, { model, abortSignal: executionController.getAbortSignal() }, options);

    promptLog(messages[messages.length - 1].content);
    try {
      const response = await this.withModelRequestSlot(() =>
        withRetry(async () => {
          const result = await generateText({ messages, ...config });
          this.recordUsage(options.agentName || 'unknown', modelName, result.usage);
          if (!result.text) {
            debugLog(result);
            if (result.finishReason === 'length') {
              throw new ContextLengthError('AI response empty: output truncated at maxTokens. Increase maxOutputTokens in config or use a model with higher output capacity.');
            }
            throw new Error('No response text from AI');
          }
          if (result.finishReason === 'length') {
            debugLog('finishReason=length, response may be truncated');
          }
          return result;
        }, this.getRetryOptions(options))
      );

      clearActivity();
      responseLog(response.text);

      return response;
    } catch (error: any) {
      clearActivity();
      if (error?.name === 'AbortError') throw error;
      if (error instanceof ContextLengthError) throw error;
      if (Provider.isContextLengthError(error)) {
        return this.recoverFromContextLength(error, messages, options, (m, o) => this.chat(m, model, o));
      }
      const message = error.message || error.toString();
      if (message !== 'No response text from AI') {
        tag('error').log(message);
      }
      throw new AiError(message);
    }
  }

  async generateWithTools(messages: ModelMessage[], model: any, tools: any, options: any = {}): Promise<any> {
    const modelName = getModelName(model);
    const busy = { tools: 0 };
    tools = withIdleExemption(tools, busy);
    setActivity(`🤖 Asking ${modelName} with dynamic tools`, 'ai');
    promptLog(`Using model: ${modelName}`);

    const agentToolChoice = this.config.agents?.[options.agentName as keyof typeof this.config.agents]?.toolChoice || this.config.toolChoice;
    if (agentToolChoice) options = { ...options, toolChoice: agentToolChoice };

    let narrationTools = withHarmonyChannelFallback(tools);
    if (this.modelsRejectingNarration.has(modelName)) narrationTools = tools;
    let toolsWithCommentary = tools;
    if (options.toolChoice !== 'required') toolsWithCommentary = narrationTools;
    const toolNames = Object.keys(toolsWithCommentary || {});
    tag('debug').log(`Tools enabled: [${toolNames.join(', ')}]`);
    promptLog('Available tools:', toolNames);
    promptLog(messages[messages.length - 1].content);

    const maxRoundtrips = options.maxToolRoundtrips ?? 5;
    const extraStop = options.stopWhen;
    const stopConditions: any[] = [isStepCount(maxRoundtrips)];
    if (extraStop) stopConditions.push(extraStop);
    let config = this.buildGenerateConfig({ tools: toolsWithCommentary, maxOutputTokens: 16384, toolChoice: 'auto', experimental_repairToolCall: repairToolCall }, { stopWhen: stopConditions, model }, options);
    let attemptMessages = messages;
    let invalidRequestFeedbackAdded = false;
    let requiredToolChoiceRelaxed = false;
    let narrationRejection: APICallError | null = null;
    const executedStepMessages: ModelMessage[] = [];
    try {
      let response = await this.withModelRequestSlot(() =>
        withRetry(async () => {
          const stepMessages: ModelMessage[] = [];
          const onStepEnd = (step: any) => {
            stepMessages.push(...(step.response?.messages || []));
          };
          const result = (await this.raceWithIdleTimeout((signal) => generateText({ messages: attemptMessages, ...config, abortSignal: signal, onStepEnd }), config.timeout || 30000, busy).catch((error) => {
            if (stepMessages.length > 0) {
              tag('warning').log(`Keeping ${stepMessages.length} messages from tool steps that already ran before the failure`);
              executedStepMessages.push(...stepMessages);
              attemptMessages = [...attemptMessages, ...stepMessages];
            }
            let rejection = error;
            if (RetryError.isInstance(error)) rejection = error.lastError;
            if (!narrationRejection && config.tools?.[NARRATION_TOOL] && APICallError.isInstance(rejection) && rejection.statusCode !== 429 && (invalidRequestFeedbackAdded || (rejection.statusCode ?? 0) >= 500)) {
              narrationRejection = rejection;
              narrationTools = tools;
              config = { ...config, tools };
              tag('warning').log(`${modelName} rejected a request offering the ${NARRATION_TOOL} fallback tool — retrying without it`);
              throw rejection;
            }
            if (!invalidRequestFeedbackAdded) {
              const amended = withInvalidRequestFeedback(attemptMessages, error);
              invalidRequestFeedbackAdded = amended !== attemptMessages;
              attemptMessages = amended;
            }
            if (!requiredToolChoiceRelaxed && isRequiredToolChoiceError(error)) {
              requiredToolChoiceRelaxed = true;
              config = { ...config, tools: narrationTools, toolChoice: 'auto' };
              tag('warning').log('Provider rejected required tool choice — retrying with automatic tool choice and channel fallback');
            }
            throw error;
          })) as any;
          this.recordUsage(options.agentName || 'unknown', modelName, result.usage);
          const hasToolCall = (result.toolCalls?.length || 0) > 0;
          if (!result.text && !hasToolCall && result.finishReason === 'length') {
            throw new ContextLengthError('AI response empty: output truncated at maxTokens. Increase maxOutputTokens in config or use a model with higher output capacity.');
          }
          return result;
        }, this.getRetryOptions(options))
      );

      clearActivity();

      if (narrationRejection?.statusCode && narrationRejection.statusCode < 500) this.modelsRejectingNarration.add(modelName);

      response = withExecutedSteps(response, executedStepMessages);

      // Log tool usage summary
      if (response.toolCalls && response.toolCalls.length > 0) {
        responseLog(response.toolCalls);
        response.toolCalls.forEach((call: any) => {
          tag('debug').log(`${call.toolName} > ${Object.values(call?.input || []).join(', ')}`);
        });
      }

      responseLog(response.text);

      return response;
    } catch (error: any) {
      clearActivity();
      if (isRequiredToolChoiceError(error)) {
        return { text: '', toolCalls: [], toolResults: [], responseMessages: executedStepMessages, usage: null };
      }
      if (error?.name === 'AbortError') throw error;
      if (error instanceof ContextLengthError) throw error;
      if (Provider.isContextLengthError(error)) {
        const recovered = await this.recoverFromContextLength(error, attemptMessages, options, (m, o) => this.generateWithTools(m, model, tools, o));
        return withExecutedSteps(recovered, executedStepMessages);
      }
      if (error.constructor?.name === 'AI_APICallError') {
        responseLog(error.message);
        throw new AiError(error.message);
      }
      throw error;
    }
  }

  async generateObject(messages: ModelMessage[], schema: any, model?: any, options: any = {}): Promise<any> {
    const modelToUse = model || this.config.model;
    const modelName = getModelName(modelToUse);
    setActivity(`🤖 Asking ${modelName} for structured output`, 'ai');
    promptLog(`Using model: ${modelName}`);

    try {
      const { timeout, ...config } = this.buildGenerateConfig({ output: Output.object({ schema }) }, { model: modelToUse }, options);
      promptLog(messages[messages.length - 1].content);
      const response = await this.withModelRequestSlot(() =>
        withRetry(async () => {
          const result = (await this.raceWithIdleTimeout((signal) => generateText({ messages, ...config, abortSignal: signal }), timeout || 30000)) as any;
          return { object: result.output, usage: result.usage };
        }, this.getRetryOptions(options))
      );

      clearActivity();
      responseLog(response.object);

      this.recordUsage(options.agentName || 'unknown', modelName, response.usage);

      return response;
    } catch (error: any) {
      clearActivity();
      if (error?.name === 'AbortError') throw error;
      if (error instanceof ContextLengthError) throw error;
      if (Provider.isContextLengthError(error)) {
        return this.recoverFromContextLength(error, messages, options, (m, o) => this.generateObject(m, schema, model, o));
      }
      if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) return this.recoverWithPlainJson(messages, schema, modelToUse, options);
      throw new AiError(error.message || error.toString());
    }
  }

  static isContextLengthError(error: any): boolean {
    const msg = (error?.message || error?.toString() || '').toLowerCase();
    return CONTEXT_LENGTH_PATTERNS.some((p) => msg.includes(p));
  }

  static trimMessagesForRetry(messages: ModelMessage[]): ModelMessage[] | null {
    const tagRegex = /<(\w[\w-]*)>([\s\S]*?)<\/\1>/g;
    let didTrim = false;

    const trimmed = messages.map((msg, idx) => {
      if (typeof msg.content === 'string') {
        const newContent = msg.content.replace(tagRegex, (match, tagName, content) => {
          if (content.length > 2000) {
            didTrim = true;
            return `<${tagName}>${content.substring(0, Math.floor(content.length / 2))}\n[...trimmed...]</${tagName}>`;
          }
          return match;
        });
        return { ...msg, content: newContent };
      }

      if (msg.role === 'tool' && Array.isArray(msg.content) && idx < messages.length - 3) {
        const newContent = (msg.content as any[]).map((part: any) => {
          if (part.type !== 'tool-result' || !part.output) return part;
          const output = part.output?.type === 'json' ? part.output.value : part.output;
          if (!output || typeof output !== 'object') return part;
          const json = JSON.stringify(output);
          if (json.length < 2000) return part;
          didTrim = true;
          const trimmedOutput = { success: output.success, action: output.action, trimmed: true };
          return { ...part, output: part.output?.type === 'json' ? { type: 'json', value: trimmedOutput } : trimmedOutput };
        });
        return { ...msg, content: newContent };
      }

      return msg;
    });

    return didTrim ? trimmed : null;
  }

  static compactMessagesForRetry(messages: ModelMessage[]): ModelMessage[] | null {
    if (messages.length <= 5) return null;

    const head = messages[0];
    let tailStart = messages.length - 4;

    if (messages[tailStart]?.role === 'tool' && tailStart > 1) {
      tailStart--;
    }

    const tail = messages.slice(tailStart);
    const middle = messages.slice(1, tailStart);

    if (middle.length === 0) return null;

    const executions = new Conversation(middle).getToolExecutions();
    const toolStats = new Map<string, { total: number; success: number; fail: number }>();
    const urls = new Set<string>();
    const failedAttempts: string[] = [];

    for (const exec of executions) {
      const stats = toolStats.get(exec.toolName) || { total: 0, success: 0, fail: 0 };
      stats.total++;
      if (exec.wasSuccessful) stats.success++;
      else stats.fail++;
      toolStats.set(exec.toolName, stats);

      const url = exec.output?.url || exec.output?.pageDiff?.currentUrl;
      if (url) urls.add(url);

      if (!exec.wasSuccessful && failedAttempts.length < 10) {
        const inputLabel = exec.input ? Object.values(exec.input)[0] : '';
        const errorMsg = exec.output?.message || exec.output?.error || 'failed';
        failedAttempts.push(`- ${exec.toolName}("${inputLabel}"): ${errorMsg}`);
      }
    }

    let lastUserText = '';
    for (let i = middle.length - 1; i >= 0; i--) {
      if (middle[i].role === 'user' && typeof middle[i].content === 'string') {
        lastUserText = middle[i].content as string;
        break;
      }
    }

    const lines: string[] = [`[Previous conversation compacted - ${middle.length} messages summarized]`];

    if (toolStats.size > 0) {
      lines.push('', 'Actions performed:');
      for (const [name, stats] of toolStats) {
        lines.push(`- ${name}: ${stats.total} calls (${stats.success} successful${stats.fail > 0 ? `, ${stats.fail} failed` : ''})`);
      }
    }

    if (urls.size > 0) {
      lines.push('', `Pages visited: ${[...urls].join(', ')}`);
    }

    if (failedAttempts.length > 0) {
      lines.push('', 'Failed attempts:', ...failedAttempts);
    }

    if (lastUserText) {
      const truncated = lastUserText.length > 1000 ? `${lastUserText.substring(0, 1000)}...` : lastUserText;
      lines.push('', 'Last context before compaction:', truncated);
    }

    const summary: ModelMessage = { role: 'user', content: lines.join('\n') };
    return [head, summary, ...tail];
  }

  private tryReduceMessages(messages: ModelMessage[], retryLevel: number): { messages: ModelMessage[]; nextLevel: number } | null {
    if (retryLevel >= 2) return null;

    if (retryLevel === 0) {
      const trimmed = Provider.trimMessagesForRetry(messages);
      if (trimmed) return { messages: trimmed, nextLevel: 1 };
    }

    const compacted = Provider.compactMessagesForRetry(messages);
    if (compacted) return { messages: compacted, nextLevel: 2 };

    return null;
  }

  async processImage(prompt: string, image: string): Promise<any> {
    if (!this.config.visionModel) {
      throw new Error(`Vision model not configured. Set ai.visionModel in your config; ${getCliName()} recommended-models lists the providers that serve one`);
    }

    setActivity(`🤖 Processing image with ${getModelName(this.config.visionModel)}`, 'ai');

    const messages: ModelMessage[] = [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: prompt,
          },
          {
            type: 'file',
            mediaType: 'image/png',
            data: image,
          },
        ],
      },
    ];

    const telemetry = this.getTelemetry({});
    const config: Record<string, any> = {
      maxOutputTokens: 16384,
      ...(this.config.config || {}),
      model: this.config.visionModel,
      abortSignal: executionController.getAbortSignal(),
    };
    if (telemetry) config.telemetry = telemetry;

    try {
      promptLog(`Processing image with prompt: ${prompt}`);
      const response = await this.withModelRequestSlot(() =>
        withRetry(async () => {
          return await generateText({
            messages,
            ...config,
          });
        }, this.getRetryOptions())
      );

      clearActivity();
      responseLog(response.text);

      this.recordUsage('vision', getModelName(this.config.visionModel), response.usage);

      return response;
    } catch (error: any) {
      clearActivity();
      if (error?.name === 'AbortError') throw error;
      throw new AiError(error.message || error.toString());
    }
  }

  hasVision(): boolean {
    return this.config.visionModel !== undefined && !Stats.visionDisabled;
  }
}

function repairToolCall(options: ToolCallRepairOptions): any | null {
  if (options.toolCall.toolName.includes('<|channel|>')) return repairChannelMarker(options);
  return repairHarmonyChannel(options);
}

function withExecutedSteps(result: any, executed: ModelMessage[]): any {
  if (executed.length === 0) return result;
  return Object.defineProperty(result, 'responseMessages', { value: [...executed, ...(result.responseMessages || [])], configurable: true, enumerable: true });
}

function withInvalidRequestFeedback(messages: ModelMessage[], error: unknown): ModelMessage[] {
  if (!APICallError.isInstance(error) || error.statusCode !== 400) return messages;
  tag('warning').log('Provider rejected the request as invalid — relaying its reason before the retry');
  return [
    ...messages,
    {
      role: 'user',
      content: dedent`
        The previous request was rejected by the provider as invalid:
        "${error.message}"
        Fix what it describes and re-issue the request.
      `,
    },
  ];
}

function isRequiredToolChoiceError(error: unknown): boolean {
  if (ToolChoiceViolationError.isInstance(error)) return true;
  return error instanceof Error && error.message.includes('Tool choice is required');
}

function repairChannelMarker({ toolCall, tools }: ToolCallRepairOptions): any | null {
  const markerIndex = toolCall.toolName.indexOf('<|channel|>');
  if (markerIndex <= 0) return null;
  const toolName = toolCall.toolName.slice(0, markerIndex);
  if (!tools[toolName]) return null;
  tag('warning').log(`Repaired tool name '${toolCall.toolName}' → '${toolName}'`);
  return { ...toolCall, toolName };
}

function repairHarmonyChannel({ toolCall, tools }: ToolCallRepairOptions): any | null {
  if (!HARMONY_CHANNELS.includes(toolCall.toolName)) return null;
  if (!tools.commentary) return null;
  let input = toolCall.input;
  if (typeof input !== 'string' || !input.trim().startsWith('{')) {
    input = JSON.stringify({ content: typeof input === 'string' ? input : JSON.stringify(input ?? null) });
  }
  tag('warning').log(`Repaired tool name '${toolCall.toolName}' → 'commentary'`);
  return { ...toolCall, toolName: NARRATION_TOOL, input };
}

function withIdleExemption(tools: any, busy: { tools: number }): any {
  if (!tools) return tools;
  const wrapped: any = {};
  for (const [name, definition] of Object.entries<any>(tools)) {
    if (typeof definition?.execute !== 'function') {
      wrapped[name] = definition;
      continue;
    }
    wrapped[name] = {
      ...definition,
      execute: async (...args: any[]) => {
        busy.tools++;
        try {
          return await definition.execute(...args);
        } finally {
          busy.tools--;
        }
      },
    };
  }
  return wrapped;
}

export { AiError, Provider as AIProvider };

type ToolCallRepairOptions = { toolCall: any; tools: any };
