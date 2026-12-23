import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateText } from 'ai';
import { type AIConfig, ConfigParser, EXPLORBOT_ENV_VARS, PROVIDERS, materializeKnowledge, resolveConfigModels, resolveLangfuse, resolveModel, resolveOutputRoot, setBoatEnvPrefix } from '../../src/config.ts';

describe('ConfigParser runtime baseUrl overrides', () => {
  beforeEach(() => {
    ConfigParser.resetForTesting();
  });

  it('reloads config when runtime baseUrl override changes', async () => {
    const parser = ConfigParser.getInstance();
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    const originalFindConfigFile = (parser as any).findConfigFile;

    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: {
          url: 'https://default.example.com',
          browser: 'chromium',
        },
        ai: {
          model: { modelId: 'test-model', provider: 'test' },
          config: {},
        },
      },
    });

    try {
      const first = await parser.loadConfig({ baseUrl: 'https://one.example.com' });
      const second = await parser.loadConfig({ baseUrl: 'https://two.example.com' });
      const fallback = await parser.loadConfig();

      expect(first.playwright.url).toBe('https://one.example.com');
      expect(second.playwright.url).toBe('https://two.example.com');
      expect(fallback.playwright.url).toBe('https://default.example.com');
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
      (parser as any).findConfigFile = originalFindConfigFile;
      ConfigParser.resetForTesting();
    }
  });

  it('treats a path in the configured url as the base path', async () => {
    const parser = ConfigParser.getInstance();
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    const originalFindConfigFile = (parser as any).findConfigFile;

    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://default.example.com/apps/todo/', browser: 'chromium' },
        ai: { model: { modelId: 'test-model', provider: 'test' }, config: {} },
      },
    });

    try {
      const config = await parser.loadConfig();

      expect(config.playwright.url).toBe('https://default.example.com');
      expect(parser.getBasePath()).toBe('/apps/todo');
      expect(parser.resolveTargetPath()).toBe('/apps/todo/');
      expect(parser.resolveTargetPath('/apps/todo/')).toBe('/apps/todo/');
      expect(parser.resolveTargetPath('/active')).toBe('/apps/todo/active');

      const overridden = await parser.loadConfig({ baseUrl: 'https://default.example.com/other' });
      expect(overridden.playwright.url).toBe('https://default.example.com');
      expect(parser.getBasePath()).toBe('/other');
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
      (parser as any).findConfigFile = originalFindConfigFile;
      ConfigParser.resetForTesting();
    }
  });
});

const ENV_KEYS = ['EXPLORBOT_AI_PROVIDER', 'EXPLORBOT_AI_MODEL', 'EXPLORBOT_VISION_MODEL', 'EXPLORBOT_AGENTIC_MODEL', 'EXPLORBOT_URL', 'EXPLORBOT_OUTPUT', 'EXPLORBOT_EPHEMERAL', 'EXPLORBOT_KNOWLEDGE', 'EXPLORBOT_KNOWLEDGE_FILE', ...Object.values(PROVIDERS).map((provider) => provider.envKey)];

let savedEnv: Record<string, string | undefined> = {};
let scratchDir: string;
let homedirSpy: ReturnType<typeof spyOn>;

describe('ConfigParser environment mode', () => {
  let parser: ConfigParser;
  let originalFindConfigFile: any;

  beforeEach(() => {
    savedEnv = {};
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    scratchDir = mkdtempSync(join(tmpdir(), 'env-config-test-'));
    homedirSpy = spyOn(os, 'homedir').mockReturnValue(scratchDir);
    ConfigParser.resetForTesting();

    parser = ConfigParser.getInstance();
    originalFindConfigFile = (parser as any).findConfigFile;
    (parser as any).findConfigFile = () => null;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    (parser as any).findConfigFile = originalFindConfigFile;
    homedirSpy.mockRestore();
    rmSync(scratchDir, { recursive: true, force: true });
    ConfigParser.resetForTesting();
  });

  it('reports both options when no provider or model is set', async () => {
    process.env.EXPLORBOT_URL = 'https://example.com';
    await expect(parser.loadConfig()).rejects.toThrow(/EXPLORBOT_AI_PROVIDER/);
  });

  it('prefers a config file over env vars', async () => {
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const originalLoadConfigModule = (parser as any).loadConfigModule;
    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://file.example.com', browser: 'chromium' },
        ai: { model: { modelId: 'test-model', provider: 'test' } },
      },
    });

    try {
      const config = await parser.loadConfig();
      expect(config.playwright.url).toBe('https://file.example.com');
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
    }
  });

  it('throws when no URL comes from env or argument', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    await expect(parser.loadConfig()).rejects.toThrow(/EXPLORBOT_URL/);
  });

  it('keeps scout and planner documentation options from a config file', async () => {
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    const originalFindConfigFile = (parser as any).findConfigFile;

    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://file.example.com', browser: 'chromium' },
        ai: {
          model: { modelId: 'test-model', provider: 'test' },
          agents: {
            scout: { enabled: true, dirs: ['docs', 'output/docs'] },
            planner: { docsWeight: 30 },
          },
        },
      },
    });

    try {
      const config = await parser.loadConfig();
      expect(config.ai.agents?.scout?.enabled).toBe(true);
      expect(config.ai.agents?.scout?.dirs).toEqual(['docs', 'output/docs']);
      expect(config.ai.agents?.planner?.docsWeight).toBe(30);
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
      (parser as any).findConfigFile = originalFindConfigFile;
    }
  });

  it('uses the baseUrl argument when EXPLORBOT_URL is unset', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig({ baseUrl: 'https://from-argument.example.com' });

    expect(config.playwright.url).toBe('https://from-argument.example.com');
  });

  it('lets the baseUrl argument pick the site over EXPLORBOT_URL', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const config = await parser.loadConfig({ baseUrl: 'https://flag.example.com/teams/acme/' });

    expect(config.playwright.url).toBe('https://flag.example.com');
    expect(parser.getProjectRoot()).toBe(join(scratchDir, '.explorbot', 'sites', 'flag.example.com'));
  });

  it('treats a path and query in EXPLORBOT_URL as the base path and query', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_OUTPUT = scratchDir;
    process.env.EXPLORBOT_URL = 'https://env.example.com/projects/demo/?preview=pr-42';

    const config = await parser.loadConfig();

    expect(config.playwright.url).toBe('https://env.example.com');
    expect(parser.getBasePath()).toBe('/projects/demo');
    expect(parser.getBaseQuery()).toBe('?preview=pr-42');
  });

  it('splits the model spec on the first slash only', async () => {
    const model = await resolveModel('openrouter/openai/gpt-oss-120b:nitro');
    expect(model.modelId).toBe('openai/gpt-oss-120b:nitro');
  });

  it('rejects an unknown provider and lists supported ones', async () => {
    await expect(resolveModel('nosuchprovider/some-model')).rejects.toThrow(/openrouter/);
  });

  it('resolves a bare provider name to its recommended model', async () => {
    const recommended = ConfigParser.recommendedModels().openrouter;
    expect((await resolveModel('openrouter')).modelId).toBe(recommended.model);
    expect((await resolveModel('openrouter', 'visionModel')).modelId).toBe(recommended.visionModel);
    expect((await resolveModel('openrouter', 'agenticModel')).modelId).toBe(recommended.agenticModel);
  });

  it('rejects a bare name with no recommendations and lists the providers that have them', async () => {
    await expect(resolveModel('gpt-oss-120b')).rejects.toThrow(/openrouter/);
  });

  it('rejects a role the provider has no recommendation for', async () => {
    await expect(resolveModel('poolside', 'visionModel')).rejects.toThrow(/has no recommended/);
  });

  it('fills every role from one provider name', async () => {
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const recommended = ConfigParser.recommendedModels().openrouter;
    const config = await parser.loadConfig();

    expect(config.ai.model.modelId).toBe(recommended.model);
    expect(config.ai.visionModel.modelId).toBe(recommended.visionModel);
    expect(config.ai.agenticModel.modelId).toBe(recommended.agenticModel);
  });

  it('lets an explicit role override the provider recommendation', async () => {
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_AGENTIC_MODEL = 'groq/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig();

    expect(config.ai.model.modelId).toBe(ConfigParser.recommendedModels().openrouter.model);
    expect(config.ai.agenticModel.modelId).toBe('openai/gpt-oss-120b');
  });

  it('fills every role from ai.recommendedModels in a config file', async () => {
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://file.example.com', browser: 'chromium' },
        ai: { model: null, recommendedModels: 'openrouter' },
      },
    });

    try {
      const config = await parser.loadConfig();
      const recommended = ConfigParser.recommendedModels().openrouter;

      expect(config.ai.model.modelId).toBe(recommended.model);
      expect(config.ai.visionModel.modelId).toBe(recommended.visionModel);
      expect(config.ai.agenticModel.modelId).toBe(recommended.agenticModel);
      expect(config.ai.decisionModel).toEqual({ provider: 'openrouter', model: recommended.decisionModel });
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
    }
  });

  it('lets an explicit role in the config file override ai.recommendedModels', async () => {
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://file.example.com', browser: 'chromium' },
        ai: { model: null, recommendedModels: 'openrouter', agenticModel: 'groq/openai/gpt-oss-120b' },
      },
    });

    try {
      const config = await parser.loadConfig();
      const recommended = ConfigParser.recommendedModels().openrouter;

      expect(config.ai.model.modelId).toBe(recommended.model);
      expect(config.ai.visionModel.modelId).toBe(recommended.visionModel);
      expect(config.ai.agenticModel.modelId).toBe('openai/gpt-oss-120b');
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
    }
  });

  it('leaves roles unset when ai.recommendedModels has no recommendation for them', async () => {
    const originalRecommended = (ConfigParser as any).recommended;
    (ConfigParser as any).recommended = { groq: { model: 'openai/gpt-oss-20b' } };
    const ai = { model: null, recommendedModels: 'groq' };

    try {
      await resolveConfigModels(ai);
    } finally {
      (ConfigParser as any).recommended = originalRecommended;
    }

    expect(ai.model.modelId).toBe('openai/gpt-oss-20b');
    expect(ai.visionModel).toBeUndefined();
    expect(ai.agenticModel).toBeUndefined();
  });

  describe('reasoning effort per role', () => {
    const originalRecommended = (ConfigParser as any).recommended;
    const originalKey = process.env.MISTRAL_API_KEY;
    let fetchSpy: any;

    beforeEach(() => {
      process.env.MISTRAL_API_KEY = 'test-key';
      (ConfigParser as any).recommended = { mistral: { model: 'mistral-5-nano', agenticModel: 'mistral-5-flash', reasoning: { model: 'low' } } };
      fetchSpy = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      (ConfigParser as any).recommended = originalRecommended;
      if (originalKey) process.env.MISTRAL_API_KEY = originalKey;
      if (!originalKey) Reflect.deleteProperty(process.env, 'MISTRAL_API_KEY');
    });

    async function sentEffort(model: any, options = {}) {
      await generateText({ model, prompt: 'hi', maxRetries: 0, ...options }).catch(() => {});
      return JSON.parse(fetchSpy.mock.calls.at(-1)[1].body).reasoning_effort;
    }

    it('applies the recommended effort only to its role', async () => {
      const ai: AIConfig = { model: null, recommendedModels: 'mistral' };
      await resolveConfigModels(ai);

      expect(ai.model.modelId).toBe('mistral-5-nano');
      expect(await sentEffort(ai.model)).toBe('low');
      expect(await sentEffort(ai.agenticModel)).toBeUndefined();
    });

    it('lets the effort of a call win over the recommended one', async () => {
      expect(await sentEffort(await resolveModel('mistral'), { reasoning: 'high' })).toBe('high');
    });

    it('does not apply the recommended effort to an explicitly picked model', async () => {
      const ai: AIConfig = { model: 'mistral/mistral-5-flash', recommendedModels: 'mistral' };
      await resolveConfigModels(ai);

      expect(await sentEffort(ai.model)).toBeUndefined();
    });

    it('lets ai.reasoning override the recommended effort', async () => {
      const ai: AIConfig = { model: null, recommendedModels: 'mistral', reasoning: { model: 'high', agenticModel: 'low' } };
      await resolveConfigModels(ai);

      expect(await sentEffort(ai.model)).toBe('high');
      expect(await sentEffort(ai.agenticModel)).toBe('low');
    });
  });

  it('rejects ai.recommendedModels for a provider without recommendations', async () => {
    const originalLoadConfigModule = (parser as any).loadConfigModule;
    (parser as any).findConfigFile = () => '/virtual/explorbot.config.ts';
    (parser as any).loadConfigModule = async () => ({
      default: {
        playwright: { url: 'https://file.example.com', browser: 'chromium' },
        ai: { model: null, recommendedModels: 'nosuchprovider' },
      },
    });

    try {
      await expect(parser.loadConfig()).rejects.toThrow(/No recommended models for "nosuchprovider"/);
    } finally {
      (parser as any).loadConfigModule = originalLoadConfigModule;
    }
  });

  it('leaves other roles unset when an explicit model id is given', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig();

    expect(config.ai.model.modelId).toBe('openai/gpt-oss-120b');
    expect(config.ai.visionModel).toBeUndefined();
    expect(config.ai.agenticModel).toBeUndefined();
  });

  it('uses EXPLORBOT_AI_MODEL as the model id under EXPLORBOT_AI_PROVIDER', async () => {
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_AI_MODEL = 'openai/gpt-oss-120b:nitro';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig();

    expect(config.ai.model.modelId).toBe('openai/gpt-oss-120b:nitro');
    expect(config.ai.visionModel.modelId).toBe(ConfigParser.recommendedModels().openrouter.visionModel);
    expect(config.ai.agenticModel.modelId).toBe(ConfigParser.recommendedModels().openrouter.agenticModel);
  });

  it('rejects a bare model id when no provider is set', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'some-model';
    process.env.EXPLORBOT_URL = 'https://example.com';
    await expect(parser.loadConfig()).rejects.toThrow(/EXPLORBOT_AI_PROVIDER/);
  });

  it('respects EXPLORBOT_OUTPUT as the output root', () => {
    process.env.EXPLORBOT_OUTPUT = scratchDir;
    expect(resolveOutputRoot()).toBe(scratchDir);
  });

  it('creates a temp output root when EXPLORBOT_OUTPUT is unset', () => {
    const root = resolveOutputRoot();
    expect(root.startsWith(tmpdir())).toBe(true);
    expect(existsSync(root)).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps experience, disables historian and keeps output at the config root', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig();

    expect(config.dirs?.output).toBe('.');
    expect(config.experience?.disabled).toBe(false);
    expect(config.ai.agents?.historian?.enabled).toBe(false);
    expect(parser.getOutputDir()).toBe(scratchDir);
  });

  it('keeps absolute project directories unchanged', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'openrouter/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    await parser.loadConfig();

    expect(parser.resolveProjectDir(scratchDir)).toBe(scratchDir);
  });

  it('resolves optional vision and agentic models', async () => {
    process.env.EXPLORBOT_AI_MODEL = 'groq/openai/gpt-oss-20b';
    process.env.EXPLORBOT_VISION_MODEL = 'groq/meta-llama/llama-4-scout-17b-16e-instruct';
    process.env.EXPLORBOT_AGENTIC_MODEL = 'groq/openai/gpt-oss-120b';
    process.env.EXPLORBOT_URL = 'https://example.com';
    process.env.EXPLORBOT_OUTPUT = scratchDir;

    const config = await parser.loadConfig();

    expect(config.ai.visionModel.modelId).toBe('meta-llama/llama-4-scout-17b-16e-instruct');
    expect(config.ai.agenticModel.modelId).toBe('openai/gpt-oss-120b');
  });

  it('writes inline knowledge as a global file matching every url and endpoint', () => {
    process.env.EXPLORBOT_KNOWLEDGE = 'Use admin/admin123 to log in';

    materializeKnowledge(scratchDir);

    const content = readFileSync(join(scratchDir, 'knowledge', 'global.md'), 'utf8');
    expect(content).toContain("url: '*'");
    expect(content).toContain("endpoint: '*'");
    expect(content).toContain('Use admin/admin123 to log in');
  });

  it('copies EXPLORBOT_KNOWLEDGE_FILE by basename', () => {
    const source = join(scratchDir, 'login.md');
    writeFileSync(source, '---\nurl: /login\n---\n\nUse admin/admin123\n');
    process.env.EXPLORBOT_KNOWLEDGE_FILE = source;

    materializeKnowledge(scratchDir);

    expect(readFileSync(join(scratchDir, 'knowledge', 'env', 'login.md'), 'utf8')).toContain('url: /login');
  });

  it('throws when EXPLORBOT_KNOWLEDGE_FILE does not exist', () => {
    process.env.EXPLORBOT_KNOWLEDGE_FILE = join(scratchDir, 'missing.md');
    expect(() => materializeKnowledge(scratchDir)).toThrow(/not found/);
  });

  it('accepts inline knowledge and a knowledge file at once', () => {
    const source = join(scratchDir, 'checkout.md');
    writeFileSync(source, 'Checkout uses a test card\n');
    process.env.EXPLORBOT_KNOWLEDGE_FILE = source;
    process.env.EXPLORBOT_KNOWLEDGE = 'Global note';

    materializeKnowledge(scratchDir);

    expect(existsSync(join(scratchDir, 'knowledge', 'global.md'))).toBe(true);
    expect(existsSync(join(scratchDir, 'knowledge', 'env', 'checkout.md'))).toBe(true);
  });

  it('writes no knowledge dir when neither knowledge var is set', () => {
    materializeKnowledge(scratchDir);
    expect(existsSync(join(scratchDir, 'knowledge'))).toBe(false);
  });
});

describe('EXPLORBOT_ENV_VARS registry', () => {
  it('documents every EXPLORBOT_ variable the code reads', () => {
    const sources = ['src/config.ts', 'bin/explorbot-cli.ts', 'boat/api-tester/src/config.ts', 'boat/api-tester/src/cli.ts', 'boat/doc-collector/src/cli.ts'];
    const used = new Set<string>();

    for (const source of sources) {
      const code = readFileSync(source, 'utf8');
      for (const match of code.matchAll(/process\.env\.(EXPLORBOT_[A-Z_]+)/g)) {
        used.add(match[1]);
      }
    }

    const documented = new Set(EXPLORBOT_ENV_VARS.map((v) => v.name));
    const undocumented = [...used].filter((name) => !documented.has(name));

    expect(undocumented).toEqual([]);
  });

  it('lists no variable the code never reads', () => {
    const code = ['src/config.ts', 'bin/explorbot-cli.ts', 'src/commands/options/auth-option.ts', 'boat/api-tester/src/config.ts', 'boat/api-tester/src/cli.ts'].map((f) => readFileSync(f, 'utf8')).join('\n');
    const unused = EXPLORBOT_ENV_VARS.filter((v) => !code.includes(`process.env.${v.name}`));

    expect(unused.map((v) => v.name)).toEqual([]);
  });
});

describe('resolveLangfuse telemetry', () => {
  const TOUCHED = ['EXPLORBOT_TELEMETRY', 'PRIMA_CLI_TELEMETRY', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL', 'LANGFUSE_HOST'];
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of TOUCHED) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    setBoatEnvPrefix('EXPLORBOT_');
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  function resolved(siteUrl?: string, langfuse?: AIConfig['langfuse']) {
    const ai = { model: {}, langfuse } as AIConfig;
    resolveLangfuse(ai, siteUrl);
    return ai.langfuse;
  }

  it('reads keys and host from one langfuse URL', () => {
    process.env.EXPLORBOT_TELEMETRY = 'langfuse=https://pk-lf-1:sk-lf-2@langfuse.example.com';

    expect(resolved()).toEqual({ enabled: true, publicKey: 'pk-lf-1', secretKey: 'sk-lf-2', baseUrl: 'https://langfuse.example.com' });
  });

  it('accepts the colon separator and keeps LANGFUSE_* keys when the URL has none', () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pk-env';
    process.env.LANGFUSE_SECRET_KEY = 'sk-env';
    process.env.EXPLORBOT_TELEMETRY = 'langfuse:http://localhost:3001';

    expect(resolved()).toEqual({ enabled: true, publicKey: 'pk-env', secretKey: 'sk-env', baseUrl: 'http://localhost:3001' });
  });

  it('turns tracing off even when LANGFUSE_* keys are set', () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pk-env';
    process.env.LANGFUSE_SECRET_KEY = 'sk-env';
    process.env.EXPLORBOT_TELEMETRY = 'off';

    expect(resolved()?.enabled).toBe(false);
  });

  it('traces only sites matching the site globs', () => {
    process.env.EXPLORBOT_TELEMETRY = 'langfuse=https://pk:sk@langfuse.example.com; site=*.staging.example.com, app.example.com';

    expect(resolved('https://shop.staging.example.com/login')?.enabled).toBe(true);
    expect(resolved('https://app.example.com')?.enabled).toBe(true);
    expect(resolved('https://prod.example.com')?.enabled).toBe(false);
    expect(resolved()?.enabled).toBe(false);
  });

  it('matches the site globs against the hostname, ignoring the port', () => {
    process.env.EXPLORBOT_TELEMETRY = 'langfuse=https://pk:sk@langfuse.example.com; site=localhost, app.example.com';

    expect(resolved('http://localhost:8899/issues')?.enabled).toBe(true);
    expect(resolved('https://app.example.com:8443')?.enabled).toBe(true);
  });

  it('prefers the boat variable over EXPLORBOT_TELEMETRY', () => {
    process.env.EXPLORBOT_TELEMETRY = 'langfuse=https://pk:sk@langfuse.example.com';
    process.env.PRIMA_CLI_TELEMETRY = 'off';

    expect(resolved()?.enabled).toBe(true);
    setBoatEnvPrefix('PRIMA_CLI_');
    expect(resolved()?.enabled).toBe(false);
  });

  it('lets ai.langfuse in the config win over telemetry', () => {
    process.env.EXPLORBOT_TELEMETRY = 'off';

    expect(resolved(undefined, { enabled: true, publicKey: 'pk-cfg', secretKey: 'sk-cfg' })).toEqual({ enabled: true, publicKey: 'pk-cfg', secretKey: 'sk-cfg', baseUrl: undefined });
    expect(resolved(undefined, { publicKey: 'pk-cfg', secretKey: 'sk-cfg' })?.enabled).toBe(true);
  });
});
