import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import dedent from 'dedent';
import matter from 'gray-matter';
import micromatch from 'micromatch';
import { ENGINE_NAMES, type EngineConfig, type EngineName, validateEngineConfig } from './browser-engines/browser-engine.js';
import { EXPLORBOT_CONFIG_PATHS, type SiteRecord, findGlobalConfig, globalEnvPath, isGlobalConfigPath, loadSiteConfig, registerSite, resolveSiteTarget } from './global-config.js';
import { getCliName } from './utils/cli-name.js';
import { log, tag } from './utils/logger.js';
import { deepMerge } from './utils/merge.js';
import { parseSpecPairs } from './utils/spec.js';

export const PROVIDERS: Record<string, ProviderInfo> = {
  openai: { envKey: 'OPENAI_API_KEY', keyUrl: 'https://platform.openai.com/api-keys', load: async () => (await import('@ai-sdk/openai')).createOpenAI() },
  anthropic: { envKey: 'ANTHROPIC_API_KEY', keyUrl: 'https://console.anthropic.com/settings/keys', load: async () => (await import('@ai-sdk/anthropic')).createAnthropic() },
  google: { envKey: 'GOOGLE_GENERATIVE_AI_API_KEY', keyUrl: 'https://aistudio.google.com/apikey', load: async () => (await import('@ai-sdk/google')).createGoogleGenerativeAI() },
  groq: { envKey: 'GROQ_API_KEY', keyUrl: 'https://console.groq.com/keys', load: async () => (await import('@ai-sdk/groq')).createGroq() },
  mistral: { envKey: 'MISTRAL_API_KEY', keyUrl: 'https://console.mistral.ai/api-keys', load: async () => (await import('@ai-sdk/mistral')).createMistral() },
  openrouter: { envKey: 'OPENROUTER_API_KEY', keyUrl: 'https://openrouter.ai/keys', load: async () => (await import('@openrouter/ai-sdk-provider')).createOpenRouter() },
  cloudflare: {
    envKey: 'CLOUDFLARE_API_TOKEN',
    keyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    load: async () => {
      const settings = cloudflareSettings();
      const { createAI } = await import('agents/models/ai-sdk').catch(() => {
        throw new Error('The Cloudflare provider needs the "agents" package: npm i agents');
      });
      return createAI(settings) as (modelId: string) => any;
    },
  },
  sambanova: { envKey: 'SAMBANOVA_API_KEY', keyUrl: 'https://cloud.sambanova.ai/apis', load: async () => (await import('sambanova-ai-provider')).createSambaNova() },
};

export const MODEL_ROLES: ModelRole[] = ['model', 'visionModel', 'agenticModel'];

let cachedOutputRoot: string | null = null;
let runOutputDir: string | null = null;
let boatEnvPrefix = 'EXPLORBOT_';

interface PlaywrightConfig {
  browser: 'chromium' | 'firefox' | 'webkit';
  url: string;
  show?: boolean;
  windowSize?: string;
  slowMo?: number;
  chromium?: {
    args?: string[];
  };
  firefox?: {
    args?: string[];
  };
  webkit?: {
    args?: string[];
  };
  timeout?: number;
  waitForAction?: number;
  waitForNavigation?: 'load' | 'domcontentloaded' | 'networkidle';
  waitForTimeout?: number;
  spinnerSelectors?: string[];
  ignoreHTTPSErrors?: boolean;
  userAgent?: string;
  viewport?: {
    width: number;
    height: number;
  };
  args?: string[];
}

type PlaywrightHookFn = (ctx: { page: any; url: string }) => Promise<void> | void;
type CodeceptJSHookFn = (ctx: { I: any; url: string }) => Promise<void> | void;

interface PlaywrightHook {
  type: 'playwright';
  hook: PlaywrightHookFn;
}

interface CodeceptJSHook {
  type: 'codeceptjs';
  hook: CodeceptJSHookFn;
}

type Hook = PlaywrightHook | CodeceptJSHook;
type HookPatternMap = Record<string, Hook>;
type HookConfig = Hook | HookPatternMap;

interface HooksConfig {
  beforeHook?: HookConfig;
  afterHook?: HookConfig;
}

interface AgentConfig extends HooksConfig {
  model?: any;
  enabled?: boolean;
  systemPrompt?: string;
  rules?: RuleEntry[];
  providerOptions?: Record<string, any>;
  reasoning?: ReasoningEffort;
  toolChoice?: ToolChoice;
}

interface ResearcherAgentConfig extends AgentConfig {
  excludeSelectors?: string[];
  includeSelectors?: string[];
  stopWords?: string[];
  maxElementsToExplore?: number;
  maxExpandableClicks?: number;
  retries?: number;
  sections?: string[];
  focusSections?: string[];
  errorPageTimeout?: number;
}

interface TesterAgentConfig extends AgentConfig {
  progressCheckInterval?: number;
}

interface PilotAgentConfig extends AgentConfig {
  stepsToReview?: number;
}

interface NavigatorAgentConfig extends AgentConfig {
  addHtmlOnTry?: number;
  maxAttempts?: number;
  verifyAttempts?: number;
  verifyTimeout?: number;
}

type HealFn = (ctx: { I: any }) => Promise<void> | void;

interface HealRecipe {
  priority?: number;
  steps?: string[];
  fn: (context: { step: any; error: Error; prevSteps?: any[] }) => HealFn | Promise<HealFn | null> | null;
}

interface RerunnerAgentConfig extends AgentConfig {
  healLimit?: number;
  ariaSnapshotLimit?: number;
  retryFailedStep?: Record<string, any>;
  screenshotOnFail?: Record<string, any>;
  recipes?: Record<string, HealRecipe>;
}

interface PlannerAgentConfig extends AgentConfig {
  styles?: string[];
  stylesDir?: string;
  docsWeight?: number;
  minTests?: number;
  maxTests?: number;
}

interface ScoutAgentConfig extends AgentConfig {
  dirs?: string[];
}

interface ScreencastConfig {
  size?: { width: number; height: number };
  quality?: number;
}

interface HistorianAgentConfig extends AgentConfig {
  framework?: 'codeceptjs' | 'playwright';
  screencast?: boolean | ScreencastConfig;
}

interface AgentsConfig {
  tester?: TesterAgentConfig;
  navigator?: NavigatorAgentConfig;
  researcher?: ResearcherAgentConfig;
  planner?: PlannerAgentConfig;
  pilot?: PilotAgentConfig;
  driller?: AgentConfig;
  'experience-compactor'?: AgentConfig;
  captain?: AgentConfig;
  quartermaster?: AgentConfig;
  historian?: HistorianAgentConfig;
  fisherman?: AgentConfig;
  scout?: ScoutAgentConfig;
  chief?: AgentConfig;
  curler?: AgentConfig;
  rerunner?: RerunnerAgentConfig;
  analyst?: AgentConfig;
}

interface AIConfig {
  model: any;
  recommendedModels?: string;
  apiKey?: string;
  config?: Record<string, any>;
  langfuse?: {
    enabled?: boolean;
    publicKey?: string;
    secretKey?: string;
    baseUrl?: string;
  };
  tools?: {
    enabled: boolean;
    maxConcurrency: number;
    timeout: number;
  };
  vision?: boolean;
  visionModel?: any;
  agenticModel?: any;
  decisionModel?: { provider: string; model: string; tool?: boolean; direct?: boolean; threshold?: number };
  retryAttempts?: number;
  retryDelay?: number;
  maxParallelRequests?: number;
  toolChoice?: ToolChoice;
  reasoning?: RoleReasoning;
  agents?: AgentsConfig;
}

interface HtmlConfig {
  minimal?: {
    include?: string[];
    exclude?: string[];
  };
  combined?: {
    include?: string[];
    exclude?: string[];
  };
  text?: {
    include?: string[];
    exclude?: string[];
  };
}

interface ActionConfig {
  delay?: number;
  retries?: number;
  timeout?: number;
}

interface ReporterConfig {
  enabled?: boolean;
  html?: boolean;
  markdown?: boolean;
  runGroup?: string | null;
}

type ApiHookFn = (ctx: { headers: Record<string, string>; baseEndpoint: string }) => Promise<Record<string, string> | undefined> | Record<string, string> | undefined;

interface ApiConfig {
  baseEndpoint?: string;
  spec?: string[];
  headers?: Record<string, string>;
  bootstrap?: ApiHookFn;
  teardown?: ApiHookFn;
}

interface WebConfig {
  url: string;
}

interface ExplorbotConfig {
  web?: WebConfig;
  playwright: PlaywrightConfig;
  engine?: EngineConfig;
  defaultEngine?: EngineName;
  ai: AIConfig;
  html?: HtmlConfig;
  action?: ActionConfig;
  dirs?: {
    knowledge: string;
    experience?: string;
    output: string;
    spec?: string | string[];
  };
  experience?: {
    maxReadLines?: number;
    disabled?: boolean;
    forgetUnusedAfterDays?: number | false;
  };
  explore?: {
    prefer?: string[];
    maxDepth?: number;
  };
  reporter?: ReporterConfig;
  api?: ApiConfig;
  stepsFile?: string;
  files?: Record<string, string>;
  dynamicPageRegex?: string;
}

type RuleEntry = string | Record<string, string>;

export { EXPLORBOT_CONFIG_PATHS };

export const EXPLORBOT_ENV_VARS: EnvVar[] = [
  { name: 'EXPLORBOT_AI_PROVIDER', required: true, description: 'Provider name; fills every model role from its recommended models. Turns on config-free mode' },
  { name: 'EXPLORBOT_AI_MODEL', description: 'Pins the main model — a model id for the provider, or a standalone provider/model-id' },
  { name: 'EXPLORBOT_URL', required: true, description: 'Base URL to test; the API boat reads it as the base endpoint' },
  { name: 'EXPLORBOT_VISION_MODEL', description: 'Screenshot analysis; overrides the provider recommendation' },
  { name: 'EXPLORBOT_AGENTIC_MODEL', description: 'Captain and Pilot decisions; overrides the provider recommendation' },
  { name: 'EXPLORBOT_DECISION_MODEL', description: 'Turns on the decision model, as provider/model-id (openrouter/typesafe/jev-1.13 or typesafe/jev-latest); overrides ai.decisionModel' },
  { name: 'EXPLORBOT_OUTPUT', description: 'Output root for states, plans, research, and reports. Defaults to the site dir under ~/.explorbot/sites' },
  { name: 'EXPLORBOT_EPHEMERAL', description: 'Keep no state between runs — output goes to a fresh temp directory instead of the site dir' },
  { name: 'EXPLORBOT_SCREENCAST', description: 'Record a video of every test; same as ai.agents.historian.screencast in a config file. "true", or a size like 1280x720' },
  { name: 'EXPLORBOT_KNOWLEDGE', description: 'Inline knowledge text, applied to every page' },
  { name: 'EXPLORBOT_KNOWLEDGE_FILE', description: 'Path to a knowledge markdown file' },
  { name: 'EXPLORBOT_AUTH', description: 'Auth details in free form (credentials, a token), kept in memory for the run and never written to disk; same as --auth', secret: true },
  { name: 'EXPLORBOT_SPEC', description: 'Docbot application spec directory or index.md, used as page knowledge. For the API boat, a folder of requirements read when planning; same as --requirements' },
  { name: 'EXPLORBOT_API_SPEC', description: 'OpenAPI spec path for the API boat. Optional: without a spec the endpoint is learned from its responses' },
  { name: 'EXPLORBOT_API_HEADERS', description: 'Headers sent with every API request, one "Name: value" per line', secret: true },
  { name: 'EXPLORBOT_FOCUS', description: 'The one thing to test, in free text; only scenarios about it are planned. Same as --focus of the API boat' },
  { name: 'EXPLORBOT_API_BODY', description: 'Request body to test: inline JSON, or @ plus the path of a JSON file or a Postman collection. Same as --body', secret: true },
  { name: 'EXPLORBOT_NO_BANNER', description: 'Suppress the startup banner, for machine-readable output' },
  { name: 'EXPLORBOT_TELEMETRY', description: 'Tracing as "langfuse=https://<public-key>:<secret-key>@<host>; site=<host-glob>,…", or "off". A boat reads its own prefix first (PRIMA_CLI_TELEMETRY, APIBOT_TELEMETRY)', secret: true },
  { name: 'EXPLORBOT_MAX_DURATION', description: 'Wall-clock budget in minutes for explore, api explore and docs collect; same as --max-duration' },
  { name: 'EXPLORBOT_MAX_TESTS', description: 'API boat: at most this many tests — per plan for plan, in total for explore, from a plan file for test. Same as --max-tests' },
  { name: 'EXPLORBOT_ENGINE', description: 'Browser engine to drive: playwright (default), moli or lightpanda. Same as --engine' },
  { name: 'EXPLORBOT_STYLES', description: 'API boat: planning styles to use, comma-separated — every listed one for explore, the first for plan. Default: every style. Same as --styles' },
];

export type {
  ExplorbotConfig,
  PlaywrightConfig,
  AIConfig,
  HtmlConfig,
  ActionConfig,
  AgentConfig,
  AgentsConfig,
  HistorianAgentConfig,
  ResearcherAgentConfig,
  NavigatorAgentConfig,
  PlannerAgentConfig,
  ScoutAgentConfig,
  RerunnerAgentConfig,
  HealRecipe,
  Hook,
  HookConfig,
  HooksConfig,
  PlaywrightHook,
  CodeceptJSHook,
  HookPatternMap,
  RuleEntry,
  ReporterConfig,
  ApiConfig,
  WebConfig,
  ApiHookFn,
};

export class ConfigParser {
  private static instance: ConfigParser;
  private static recommended: Record<string, RecommendedModels> | null = null;
  private config: ExplorbotConfig | null = null;
  private configPath: string | null = null;
  private runtimeTarget: string | null = null;
  private site: SiteRecord | null = null;
  private siteStartPath = '/';
  private siteConfigPath: string | null = null;
  private runBase: RunBase | null = null;

  private constructor() {}

  public static loadEnv(filePath: string, keepExisting = false): void {
    const resolved = resolve(filePath);
    if (!existsSync(resolved)) return;

    const parsed = parseEnv(readFileSync(resolved, 'utf8'));
    if (!keepExisting) {
      Object.assign(process.env, parsed);
      return;
    }

    for (const [key, value] of Object.entries(parsed)) {
      if (key in process.env) continue;
      process.env[key] = value as string;
    }
  }

  public static recommendedModels(): Record<string, RecommendedModels> {
    ConfigParser.recommended ||= JSON.parse(readFileSync(new URL('../models.json', import.meta.url), 'utf8'));
    return ConfigParser.recommended!;
  }

  public static getInstance(): ConfigParser {
    if (!ConfigParser.instance) {
      ConfigParser.instance = new ConfigParser();
    }
    return ConfigParser.instance;
  }

  public async loadConfig(options?: {
    config?: string;
    path?: string;
    baseUrl?: string;
    from?: string;
  }): Promise<ExplorbotConfig> {
    const target = options?.baseUrl || options?.from || null;
    if (this.config && !options?.config && !options?.path && this.runtimeTarget === target) {
      return this.config;
    }
    this.runBase = parseRunBase(options?.baseUrl);

    // Store the initial working directory for reference
    if (!process.env.INITIAL_CWD) {
      process.env.INITIAL_CWD = process.cwd();
    }

    const originalCwd = process.cwd();
    if (options?.path) {
      const resolvedWorkingPath = resolve(options.path);
      process.chdir(resolvedWorkingPath);
    }

    ConfigParser.loadEnv('.env');
    ConfigParser.loadEnv(globalEnvPath(), true);

    try {
      const resolvedPath = options?.config || this.findConfigFile();

      let loadedConfig: ExplorbotConfig | null = null;
      let sourcePath = resolvedPath;

      if (resolvedPath) {
        const configModule = await this.loadConfigModule(resolvedPath);
        loadedConfig = configModule.default || configModule;

        if (!loadedConfig) {
          throw new Error('Configuration file is empty or invalid');
        }

        log(`Configuration loaded from: ${resolvedPath}`);
      }

      if (!resolvedPath) {
        let envUrl = options?.baseUrl;
        if (!envUrl && target?.startsWith('http')) envUrl = target;

        if (options?.baseUrl) {
          const envOrigin = URL.parse(process.env.EXPLORBOT_URL || '')?.origin;
          const baseOrigin = URL.parse(options.baseUrl)?.origin;
          if (envOrigin && envOrigin !== baseOrigin) {
            tag('warning').log(`--base-url ${baseOrigin} selects the site for this run — EXPLORBOT_URL ${envOrigin} is ignored`);
          }
        }
        const outputRoot = resolveOutputRoot(options?.baseUrl || process.env.EXPLORBOT_URL || envUrl);
        loadedConfig = await this.buildEnvConfig(envUrl, outputRoot);
        if (!this.runBase && URL.canParse(process.env.EXPLORBOT_URL || '')) this.runBase = parseRunBase(process.env.EXPLORBOT_URL);
        sourcePath = join(outputRoot, 'explorbot.config.js');

        log(`Configuration built from EXPLORBOT_* environment variables. Output: ${outputRoot}`);
      }

      const configuredUrl = loadedConfig?.playwright?.url || loadedConfig?.web?.url || '';
      if (!this.runBase && resolvedPath && !isGlobalConfigPath(resolvedPath) && URL.canParse(configuredUrl)) {
        this.runBase = parseRunBase(configuredUrl);
      }

      let config = this.resolveConfig(loadedConfig as ExplorbotConfig);
      await resolveConfigModels(config.ai);
      this.site = null;
      this.siteConfigPath = null;

      if (resolvedPath && isGlobalConfigPath(resolvedPath)) {
        config = await this.enterGlobalMode(config, target);
      }

      this.applyEnvSpec(config);
      this.applyEnvDecisionModel(config);
      this.applyEnvEngine(config);
      validateEngineConfig(config);
      this.config = config;
      this.runtimeTarget = target;
      this.configPath = sourcePath;
      config.dirs ??= { knowledge: 'knowledge', output: 'output' };
      config.dirs.experience ??= this.defaultExperienceDir(config.dirs.output);

      // Restore original directory after successful config load
      if (options?.path && originalCwd !== process.cwd()) {
        process.chdir(originalCwd);
      }

      return this.config;
    } catch (error) {
      // Restore original directory on error
      if (options?.path && originalCwd !== process.cwd()) {
        process.chdir(originalCwd);
      }
      if (error instanceof ConfigMissingError) throw error;
      throw new Error(`Failed to load configuration: ${error}`);
    }
  }

  public getConfig(): ExplorbotConfig {
    if (!this.config) {
      throw new Error('Configuration not loaded. Call loadConfig() first.');
    }
    return this.config;
  }

  public getConfigPath(): string | null {
    return this.configPath;
  }

  public getOutputDir(): string {
    const config = this.getConfig();
    if (!this.configPath) throw new Error('Config path not found');
    return this.resolveProjectDir(config.dirs?.output || 'output');
  }

  public getExperienceDir(): string {
    const dirs = this.getConfig().dirs;
    return this.resolveProjectDir(dirs?.experience || this.defaultExperienceDir(dirs?.output || 'output'));
  }

  public getProjectRoot(): string {
    if (this.site) return this.site.dir;
    const configPath = this.getConfigPath();
    if (configPath) return path.dirname(configPath);
    return process.cwd();
  }

  public resolveProjectDir(relativeDir: string): string {
    if (path.isAbsolute(relativeDir)) return relativeDir;
    if (!this.configPath) return relativeDir;
    return path.join(this.getProjectRoot(), relativeDir);
  }

  public isGlobalMode(): boolean {
    return !!this.site;
  }

  public getSite(): SiteRecord | null {
    return this.site;
  }

  public getSiteConfigPath(): string | null {
    return this.siteConfigPath;
  }

  public applyBasePath(target: string): string {
    const base = this.runBase?.path;
    if (!base) return target;
    if (!target.startsWith('/')) return target;
    if (target === base || target.startsWith(`${base}/`) || target.startsWith(`${base}?`)) return target;
    return `${base}${target}`;
  }

  public getBaseQuery(): string {
    return this.runBase?.query || '';
  }

  public getBasePath(): string {
    return this.runBase?.path || '';
  }

  public resolveTargetPath(target?: string): string {
    if (!this.site) {
      const configured = this.config?.playwright?.url || this.config?.web?.url;
      const targetOrigin = target ? URL.parse(target)?.origin : null;
      const baseOrigin = configured ? URL.parse(configured)?.origin : null;
      if (targetOrigin && baseOrigin && targetOrigin !== baseOrigin) {
        tag('warning').log(`Exploring ${targetOrigin} but base URL is ${baseOrigin}. Relative navigation resolves against the base URL — set web.url to ${targetOrigin} to avoid it.`);
      }
      return this.applyBasePath(target || '/');
    }
    if (!target) return this.siteStartPath;

    const resolved = resolveSiteTarget(target, this.site.url);
    if (resolved.baseUrl !== this.site.url) return target;
    if (target.startsWith('/')) return this.applyBasePath(resolved.path);
    return resolved.path;
  }

  public getStatesDir(): string {
    return outputPath('states');
  }

  public getPlansDir(): string {
    return outputPath('plans');
  }

  public getTestsDir(): string {
    return outputPath('tests');
  }

  // For testing purposes only
  public static resetForTesting(): void {
    cachedOutputRoot = null;
    runOutputDir = null;
    if (ConfigParser.instance) {
      ConfigParser.instance.config = null;
      ConfigParser.instance.configPath = null;
      ConfigParser.instance.runtimeTarget = null;
      ConfigParser.instance.site = null;
      ConfigParser.instance.siteStartPath = '/';
      ConfigParser.instance.siteConfigPath = null;
      ConfigParser.instance.runBase = null;
    }
  }

  // For testing purposes only - sets up minimal default config
  public static setupTestConfig(): void {
    const instance = ConfigParser.getInstance();
    // Create unique directory names for this test run to ensure isolation
    const testId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const testBaseDir = join(process.cwd(), 'test-dirs', testId);

    instance.config = {
      playwright: {
        url: 'https://example.com',
        browser: 'chromium',
        show: false,
      },
      ai: {
        model: { modelId: 'test-model', provider: 'test' },
        config: {},
        vision: false,
        langfuse: { enabled: false },
      },
      dirs: {
        knowledge: join(testBaseDir, 'knowledge'),
        experience: join(testBaseDir, 'experience'),
        output: join(testBaseDir, 'output'),
      },
    };
    instance.configPath = join(testBaseDir, 'test-config');
  }

  // For testing purposes only - get test directories for cleanup
  public static getTestDirectories(): string[] {
    const instance = ConfigParser.getInstance();
    if (!instance.config?.dirs) return [];

    return [instance.config.dirs.knowledge, instance.getExperienceDir(), instance.config.dirs.output, dirname(instance.configPath || '')].filter((dir) => dir?.includes('test-dirs'));
  }

  // For testing purposes only - clean up all test directories
  public static cleanupAllTestDirectories(): void {
    try {
      const testDirsBase = join(process.cwd(), 'test-dirs');
      if (existsSync(testDirsBase)) {
        rmSync(testDirsBase, { recursive: true, force: true });
      }
    } catch (error) {
      // Ignore cleanup errors
    }
  }

  private async enterGlobalMode(config: ExplorbotConfig, target: string | null): Promise<ExplorbotConfig> {
    const site = resolveSiteTarget(target || undefined, config.web?.url || config.playwright?.url);
    this.site = registerSite(site.baseUrl);
    this.siteStartPath = site.path;

    const { path: sitePath, config: siteConfig } = await loadSiteConfig(this.site.dir, site.baseUrl);
    this.siteConfigPath = sitePath;

    const merged = deepMerge(config, siteConfig);
    await resolveConfigModels(merged.ai);
    resolveLangfuse(merged.ai, site.baseUrl);

    merged.dirs = { knowledge: 'knowledge', output: 'output' };
    merged.playwright = { ...merged.playwright, browser: merged.playwright?.browser || 'chromium', url: site.baseUrl };
    materializeKnowledge(this.site.dir);

    log(`Global mode: ${site.baseUrl} stored in ${this.site.dir}`);
    return merged;
  }

  /** Experience lives inside the output folder, unless an earlier version already created an experience folder beside it. */
  private defaultExperienceDir(output: string): string {
    if (existsSync(this.resolveProjectDir('experience'))) {
      tag('info').log('Experience stays in the existing experience/ folder; move it into output/ to use the new location');
      return 'experience';
    }
    return join(output, 'experience');
  }

  private applyEnvSpec(config: ExplorbotConfig): void {
    const spec = process.env.EXPLORBOT_SPEC;
    if (!spec) return;
    if (!config.dirs) config.dirs = { knowledge: 'knowledge', output: 'output' };
    config.dirs.spec = spec;
  }

  private applyEnvDecisionModel(config: ExplorbotConfig): void {
    const spec = process.env.EXPLORBOT_DECISION_MODEL;
    if (!spec) return;
    const separator = spec.indexOf('/');
    if (separator < 1) throw new Error('EXPLORBOT_DECISION_MODEL must be written as "provider/model-id", e.g. openrouter/typesafe/jev-1.13');
    config.ai.decisionModel = { ...config.ai.decisionModel, provider: spec.slice(0, separator), model: spec.slice(separator + 1) };
  }

  private applyEnvEngine(config: ExplorbotConfig): void {
    const name = process.env.EXPLORBOT_ENGINE;
    if (!name) return;
    if (!ENGINE_NAMES.includes(name as EngineName)) throw new Error(`Unknown EXPLORBOT_ENGINE "${name}". Available: ${ENGINE_NAMES.join(', ')}`);
    config.defaultEngine = name as EngineName;
  }

  private async buildEnvConfig(baseUrl: string | undefined, outputRoot: string): Promise<ExplorbotConfig> {
    const modelSpec = process.env.EXPLORBOT_AI_MODEL;
    let provider = process.env.EXPLORBOT_AI_PROVIDER;
    if (!provider && !modelSpec) provider = providerWithKey();
    if (!provider && !modelSpec) {
      throw new ConfigMissingError(missingConfigMessage());
    }
    if (modelSpec && !provider && !modelSpec.includes('/')) {
      throw new Error('EXPLORBOT_AI_MODEL needs a provider — set EXPLORBOT_AI_PROVIDER, or write it as "provider/model-id"');
    }

    const url = process.env.EXPLORBOT_URL || baseUrl;
    if (!url) {
      throw new Error('No URL to explore. Set EXPLORBOT_URL or pass a URL to the command');
    }

    materializeKnowledge(outputRoot);

    let model: any;
    if (provider && modelSpec) model = await createModel(provider, modelSpec);
    if (provider && !modelSpec) model = await resolveModel(provider, 'model');
    if (!provider) model = await resolveModel(modelSpec!, 'model');

    const screencast = screencastFromEnv();
    const ai: AIConfig = {
      model,
      agents: { historian: screencast ? { enabled: true, screencast } : { enabled: false } },
    };

    let recommended: RecommendedModels = {};
    if (provider) recommended = ConfigParser.recommendedModels()[provider] || {};

    const visionSpec = process.env.EXPLORBOT_VISION_MODEL;
    if (visionSpec) ai.visionModel = await resolveModel(visionSpec, 'visionModel');
    if (!visionSpec && recommended.visionModel) ai.visionModel = await resolveModel(provider!, 'visionModel');

    const agenticSpec = process.env.EXPLORBOT_AGENTIC_MODEL;
    if (agenticSpec) ai.agenticModel = await resolveModel(agenticSpec, 'agenticModel');
    if (!agenticSpec && recommended.agenticModel) ai.agenticModel = await resolveModel(provider!, 'agenticModel');

    if (recommended.decisionModel) ai.decisionModel = { provider: provider!, model: recommended.decisionModel };
    ai.toolChoice = recommended.toolChoice as ToolChoice;

    applyRecommendedReasoning(ai, modelSpec || provider!, 'model');
    applyRecommendedReasoning(ai, visionSpec || provider!, 'visionModel');
    applyRecommendedReasoning(ai, agenticSpec || provider!, 'agenticModel');

    const dirs = { knowledge: 'knowledge', output: 'output' };
    if (process.env.EXPLORBOT_OUTPUT) dirs.output = '.';

    return {
      playwright: { browser: 'chromium', url, show: false },
      ai,
      dirs,
      experience: { disabled: !!process.env.EXPLORBOT_EPHEMERAL },
    };
  }

  private findConfigFile(): string | null {
    const possiblePaths = [...EXPLORBOT_CONFIG_PATHS, 'config/explorbot.config.js', 'config/explorbot.config.mjs', 'config/explorbot.config.ts', 'src/config/explorbot.config.js', 'src/config/explorbot.config.mjs', 'src/config/explorbot.config.ts'];

    for (const path of possiblePaths) {
      const fullPath = resolve(process.cwd(), path);
      if (existsSync(fullPath)) {
        return fullPath;
      }
    }

    if (envConfigRequested()) return null;
    return findGlobalConfig();
  }

  private async loadConfigModule(configPath: string): Promise<any> {
    const ext = configPath.split('.').pop();
    const moduleUrl = pathToFileURL(resolve(configPath)).href;

    if (ext === 'ts') {
      try {
        const module = await import(moduleUrl);
        return module;
      } catch (error) {
        const require = (await import('node:module')).createRequire(import.meta.url);
        return require(configPath);
      }
    } else if (ext === 'js' || ext === 'mjs') {
      const module = await import(moduleUrl);
      return module;
    } else {
      const content = readFileSync(configPath, 'utf8');
      return JSON.parse(content);
    }
  }

  private resolveConfig(config: ExplorbotConfig): ExplorbotConfig {
    if (config.web?.url && !config.playwright?.url) {
      config.playwright = config.playwright || { browser: 'chromium', url: '' };
      config.playwright.url = config.web.url;
    }

    if (this.runBase) {
      config.playwright = config.playwright || { browser: 'chromium', url: '' };
      config.playwright.url = this.runBase.origin;
    }

    resolveLangfuse(config.ai, config.playwright?.url);

    return config;
  }

  public validateConfig(config: ExplorbotConfig): void {
    validateEngineConfig(config);
    if (!config.ai?.model) {
      throw new Error('Missing required configuration field: ai.model');
    }

    const url = config.playwright?.url || config.web?.url;
    if (!url) {
      throw new Error('Missing required configuration: web.url or playwright.url');
    }

    try {
      new URL(url);
    } catch {
      throw new Error(`Invalid URL in configuration: ${url}`);
    }
  }

  public mergeWithDefaults(config: Partial<ExplorbotConfig>): ExplorbotConfig {
    const defaults = {
      playwright: {
        browser: 'chromium',
        show: false, // we need headless
      },
      action: {
        delay: 1000,
        retries: 3,
      },
      dirs: {
        knowledge: 'knowledge',
        output: 'output',
      },
    };

    return deepMerge(defaults, config);
  }

  public ensureDirectory(path: string): void {
    if (!existsSync(path)) {
      mkdirSync(path, { recursive: true });
    }
  }
}

export function setOutputDir(dir: string): void {
  runOutputDir = dir;
}

export function outputPath(...segments: string[]): string {
  if (runOutputDir) return path.join(runOutputDir, ...segments);
  return path.join(ConfigParser.getInstance().getOutputDir(), ...segments);
}

export function agentSettings<K extends keyof AgentsConfig>(config: ExplorbotConfig, agent: K): NonNullable<AgentsConfig[K]> {
  const ai = (config.ai ??= { model: null });
  const agents = (ai.agents ??= {}) as Record<K, NonNullable<AgentsConfig[K]>>;
  agents[agent] ??= {} as NonNullable<AgentsConfig[K]>;
  return agents[agent];
}

export async function resolveModel(spec: string, role: ModelRole = 'model'): Promise<any> {
  const separator = spec.indexOf('/');
  if (separator > 0) {
    return createModel(spec.slice(0, separator), spec.slice(separator + 1));
  }

  const recommended = ConfigParser.recommendedModels()[spec];
  if (!recommended) {
    throw new Error(`No recommended models for "${spec}". Write it as "provider/model-id", or use a provider with recommendations: ${Object.keys(ConfigParser.recommendedModels()).join(', ')}`);
  }

  const modelId = recommended[role];
  if (!modelId) {
    throw new Error(`Provider "${spec}" has no recommended ${role}. Set it explicitly as "provider/model-id".`);
  }

  return createModel(spec, modelId);
}

export function applyRecommendedReasoning(ai: AIConfig, spec: string, role: ModelRole): void {
  const effort = ConfigParser.recommendedModels()[spec]?.reasoning?.[role];
  if (effort) ai.reasoning = { [role]: effort, ...ai.reasoning };
}

export function missingModelRoles(provider: string): ModelRole[] {
  const recommended = ConfigParser.recommendedModels()[provider] || {};
  return MODEL_ROLES.filter((role) => !recommended[role]);
}

export class ConfigMissingError extends Error {}

export function providerWithKey(): string | undefined {
  return Object.keys(ConfigParser.recommendedModels()).find((provider) => process.env[PROVIDERS[provider]?.envKey]);
}

export function providerKeyHelp(): string[] {
  return Object.keys(ConfigParser.recommendedModels())
    .filter((provider) => PROVIDERS[provider])
    .map((provider) => `${provider}: create a key at ${PROVIDERS[provider].keyUrl}, then export ${PROVIDERS[provider].envKey}=<key>`);
}

export function envConfigRequested(): boolean {
  return !!(process.env.EXPLORBOT_AI_PROVIDER || process.env.EXPLORBOT_AI_MODEL);
}

export function missingConfigMessage(configFile = 'explorbot.config.js'): string {
  const cli = getCliName();
  return dedent`
    No AI configuration found. Set up explorbot in one of these ways:

      Global - configure this machine once, then run from any directory:
        ${cli} init --global

      Local - create ${configFile} for this project:
        ${cli} init

      Environment - one-off run, no files written:
        EXPLORBOT_AI_PROVIDER=openrouter EXPLORBOT_URL=https://your-app.example.com ${cli} ...

    Providers: ${Object.keys(PROVIDERS).join(', ')}
    See the models each one recommends: ${cli} recommended-models
  `;
}

export function modelName(model: unknown): string {
  if (typeof model === 'string') return model;
  return (model as any)?.modelId || (model as any)?.model || 'unknown';
}

export function modelProvider(model: unknown): string {
  const provider = (model as any)?.provider;
  if (typeof provider === 'string') return provider.split('.')[0];
  if (typeof model === 'string') return model.split('/')[0];
  return '';
}

export function configuredModels(ai?: AIConfig): Record<string, ConfiguredModel> {
  if (!ai?.model) return {};

  const describe = (model: unknown): ConfiguredModel => ({ name: modelName(model), provider: modelProvider(model) });

  const models: Record<string, ConfiguredModel> = { model: describe(ai.model) };
  if (ai.agenticModel) models.agenticModel = describe(ai.agenticModel);
  if (ai.visionModel) models.visionModel = describe(ai.visionModel);
  if (ai.decisionModel) models.decisionModel = { name: ai.decisionModel.model, provider: ai.decisionModel.provider };
  for (const [agent, agentConfig] of Object.entries(ai.agents || {})) {
    if (agentConfig?.model) models[agent] = describe(agentConfig.model);
  }
  return models;
}

export async function resolveConfigModels(ai?: AIConfig): Promise<void> {
  if (!ai) return;

  for (const role of MODEL_ROLES) {
    if (typeof ai[role] !== 'string') continue;
    applyRecommendedReasoning(ai, ai[role], role);
    ai[role] = await resolveModel(ai[role], role);
  }

  await fillRecommendedModels(ai);

  for (const agent of Object.values(ai.agents || {})) {
    if (typeof agent?.model === 'string') agent.model = await resolveModel(agent.model);
  }
}

async function fillRecommendedModels(ai: AIConfig): Promise<void> {
  const provider = ai.recommendedModels;
  if (!provider) return;

  const recommended = ConfigParser.recommendedModels()[provider];
  if (!recommended) {
    throw new Error(`No recommended models for "${provider}". Use a provider with recommendations: ${Object.keys(ConfigParser.recommendedModels()).join(', ')}`);
  }

  for (const role of MODEL_ROLES) {
    if (ai[role]) continue;
    if (!recommended[role]) continue;
    applyRecommendedReasoning(ai, provider, role);
    ai[role] = await resolveModel(provider, role);
  }

  if (!ai.decisionModel && recommended.decisionModel) ai.decisionModel = { provider, model: recommended.decisionModel };
  ai.toolChoice ??= recommended.toolChoice as ToolChoice;

  const missing = missingModelRoles(provider);
  if (missing.length) tag('warning').log(`No recommended ${missing.join(' and ')} for ${provider} — set them explicitly as "provider/model-id"`);
}

export function setBoatEnvPrefix(prefix: string): void {
  boatEnvPrefix = prefix;
}

export function boatEnvName(name: string): string {
  return name.replace('EXPLORBOT_', boatEnvPrefix);
}

export function resolveLangfuse(ai?: AIConfig, siteUrl?: string): void {
  if (!ai) return;

  const langfuse = ai.langfuse;
  const telemetry = parseTelemetry(process.env[boatEnvName('EXPLORBOT_TELEMETRY')] || process.env.EXPLORBOT_TELEMETRY, siteUrl);
  const publicKey = langfuse?.publicKey || telemetry.publicKey || process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = langfuse?.secretKey || telemetry.secretKey || process.env.LANGFUSE_SECRET_KEY;
  const configLangfuse = Boolean(langfuse?.publicKey && langfuse?.secretKey);
  ai.langfuse = {
    enabled: langfuse?.enabled ?? (configLangfuse || (telemetry.enabled && Boolean(publicKey && secretKey))),
    publicKey,
    secretKey,
    baseUrl: langfuse?.baseUrl || telemetry.baseUrl || process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST,
  };
}

export function resolveOutputRoot(baseUrl?: string): string {
  if (cachedOutputRoot) return cachedOutputRoot;

  const configured = process.env.EXPLORBOT_OUTPUT;
  if (configured) {
    cachedOutputRoot = resolve(configured);
    mkdirSync(cachedOutputRoot, { recursive: true });
    return cachedOutputRoot;
  }

  if (baseUrl) {
    cachedOutputRoot = resolveStateRoot(baseUrl, !!process.env.EXPLORBOT_EPHEMERAL);
    return cachedOutputRoot;
  }

  cachedOutputRoot = mkdtempSync(join(tmpdir(), 'explorbot-'));
  return cachedOutputRoot;
}

export function resolveStateRoot(baseUrl: string, ephemeral?: boolean): string {
  const url = URL.parse(baseUrl);
  if (ephemeral || !url?.host) return mkdtempSync(join(tmpdir(), 'explorbot-'));

  return registerSite(url.origin).dir;
}

export function materializeKnowledge(outputRoot: string): void {
  const inline = process.env.EXPLORBOT_KNOWLEDGE;
  const knowledgeFile = process.env.EXPLORBOT_KNOWLEDGE_FILE;
  const knowledgeDir = join(outputRoot, 'knowledge');
  const globalFile = join(knowledgeDir, 'global.md');
  const envDir = join(knowledgeDir, 'env');

  if (!inline) rmSync(globalFile, { force: true });
  rmSync(envDir, { recursive: true, force: true });
  if (!inline && !knowledgeFile) return;

  mkdirSync(knowledgeDir, { recursive: true });

  if (inline) {
    writeFileSync(globalFile, matter.stringify(inline, { url: '*', endpoint: '*' }));
  }

  if (!knowledgeFile) return;

  const source = resolve(knowledgeFile);
  if (!existsSync(source)) {
    throw new Error(`Knowledge file from EXPLORBOT_KNOWLEDGE_FILE not found: ${source}`);
  }
  mkdirSync(envDir, { recursive: true });
  copyFileSync(source, join(envDir, basename(source)));
}

export async function createModel(provider: string, modelId: string): Promise<any> {
  const info = PROVIDERS[provider];
  if (!info) {
    throw new Error(`Unknown AI provider "${provider}". Supported providers: ${Object.keys(PROVIDERS).join(', ')}`);
  }
  return (await info.load())(modelId);
}

export function cloudflareSettings(): CloudflareSettings {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!accountId) throw new Error('CLOUDFLARE_ACCOUNT_ID is not set — the Cloudflare provider needs it alongside CLOUDFLARE_API_TOKEN');
  return { accountId, apiToken: process.env.CLOUDFLARE_API_TOKEN || '', gateway: process.env.CLOUDFLARE_GATEWAY_ID || 'default' };
}

function screencastFromEnv(): boolean | ScreencastConfig | undefined {
  const raw = process.env.EXPLORBOT_SCREENCAST?.trim();
  if (!raw) return undefined;
  if (raw.toLowerCase() === 'true') return true;
  const [width, height] = raw.toLowerCase().split('x');
  const size = { width: Number(width), height: Number(height) };
  if (!size.width || !size.height) throw new Error(`EXPLORBOT_SCREENCAST must be "true" or a size like 1280x720, got "${raw}"`);
  return { size };
}

function parseRunBase(baseUrl?: string): RunBase | null {
  if (!baseUrl) return null;

  const url = URL.parse(baseUrl);
  if (!url) throw new Error(`Base URL must be a full URL like https://app.example.com/team/acme, got "${baseUrl}"`);

  return { origin: url.origin, path: url.pathname.replace(/\/+$/, ''), query: url.search };
}

function parseTelemetry(raw: string | undefined, siteUrl?: string) {
  const telemetry: { enabled: boolean; publicKey?: string; secretKey?: string; baseUrl?: string } = { enabled: true };
  if (!raw) return telemetry;
  if (raw.trim().toLowerCase() === 'off') return { enabled: false };

  for (const { key, value } of parseSpecPairs(raw)) {
    if (key === 'site') {
      const host = URL.parse(siteUrl || '')?.hostname;
      const patterns = value
        .split(',')
        .map((pattern) => pattern.trim().toLowerCase())
        .filter(Boolean);
      telemetry.enabled = Boolean(host) && micromatch.isMatch(host!, patterns);
      continue;
    }

    if (key !== 'langfuse') {
      tag('warning').log(`Ignoring unknown telemetry key "${key}" — use langfuse or site`);
      continue;
    }

    const url = URL.parse(value);
    if (!url) {
      tag('warning').log('Ignoring telemetry langfuse value — write it as https://<public-key>:<secret-key>@<host>');
      continue;
    }
    telemetry.publicKey = decodeURIComponent(url.username) || undefined;
    telemetry.secretKey = decodeURIComponent(url.password) || undefined;
    url.username = '';
    url.password = '';
    telemetry.baseUrl = url.href.replace(/\/$/, '');
  }
  return telemetry;
}

type ModelRole = 'model' | 'visionModel' | 'agenticModel';

type ToolChoice = 'auto' | 'required' | 'none';

type ReasoningEffort = 'provider-default' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

type RoleReasoning = Partial<Record<ModelRole, ReasoningEffort>>;

type RecommendedModels = Partial<Record<ModelRole | 'decisionModel' | 'toolChoice', string>> & { reasoning?: RoleReasoning };

interface RunBase {
  origin: string;
  path: string;
  query: string;
}

interface ConfiguredModel {
  name: string;
  provider: string;
}

interface ProviderInfo {
  envKey: string;
  keyUrl: string;
  load: () => Promise<(modelId: string) => any>;
}

interface EnvVar {
  name: string;
  description: string;
  required?: boolean;
  secret?: boolean;
}

interface CloudflareSettings {
  accountId: string;
  apiToken: string;
  gateway: string;
}

export type { ModelRole, EnvVar, ProviderInfo, ConfiguredModel, CloudflareSettings };
