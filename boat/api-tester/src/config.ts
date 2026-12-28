import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path, { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import {
  type AIConfig,
  type ApiHookFn,
  type ApiConfig as BaseApiConfig,
  ConfigMissingError,
  EXPLORBOT_CONFIG_PATHS,
  applyRecommendedReasoning,
  createModel,
  envConfigRequested,
  materializeKnowledge,
  missingConfigMessage,
  resolveConfigModels,
  resolveLangfuse,
  resolveModel,
  resolveOutputRoot,
  setBoatEnvPrefix,
  setOutputDir,
} from '../../../src/config.ts';
import { type SiteRecord, findGlobalConfig, globalEnvPath, isGlobalConfigPath, loadSiteConfig, registerSite, resolveSiteTarget } from '../../../src/global-config.ts';
import { deepMerge } from '../../../src/utils/merge.ts';

export type { AIConfig };

type HookFn = ApiHookFn;

interface ApiConfig extends BaseApiConfig {
  baseEndpoint: string;
  specs?: string[];
}

interface ApibotConfig {
  ai: AIConfig;
  api: ApiConfig;
  dirs?: {
    output: string;
    knowledge?: string;
    styles?: string;
  };
}

function isAbsoluteEndpoint(value?: string): boolean {
  return !!value && (value.startsWith('http://') || value.startsWith('https://'));
}

function parseHeaders(raw: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const separator = line.indexOf(':');
    if (separator < 1) continue;
    headers[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return headers;
}

export class ApibotConfigParser {
  private static instance: ApibotConfigParser;
  private config: ApibotConfig | null = null;
  private configPath: string | null = null;
  private site: SiteRecord | null = null;
  private siteConfigPath: string | null = null;

  private constructor() {}

  static getInstance(): ApibotConfigParser {
    if (!ApibotConfigParser.instance) {
      ApibotConfigParser.instance = new ApibotConfigParser();
    }
    return ApibotConfigParser.instance;
  }

  static loadEnv(filePath: string): void {
    const resolved = resolve(filePath);
    if (!existsSync(resolved)) return;
    Object.assign(process.env, parseEnv(readFileSync(resolved, 'utf8')));
  }

  async loadConfig(options?: ApibotRunOptions): Promise<ApibotConfig> {
    if (this.config && !options?.config && !options?.path) return this.config;

    const originalCwd = process.cwd();
    if (options?.path) {
      process.chdir(resolve(options.path));
    }

    setBoatEnvPrefix('APIBOT_');
    ApibotConfigParser.loadEnv(globalEnvPath());
    ApibotConfigParser.loadEnv('.env');
    this.applyRunOptions(options);

    const resolvedPath = options?.config || this.findConfigFile();
    if (!resolvedPath) {
      try {
        return await this.loadEnvConfig();
      } finally {
        if (options?.path && originalCwd !== process.cwd()) process.chdir(originalCwd);
      }
    }

    try {
      const configModule = await this.loadConfigModule(resolvedPath);
      let loadedConfig = configModule.default || configModule;

      if (!loadedConfig) {
        throw new Error('Configuration file is empty or invalid');
      }

      if (loadedConfig.playwright || loadedConfig.web) {
        loadedConfig = {
          ai: loadedConfig.ai,
          api: loadedConfig.api || {},
          dirs: loadedConfig.dirs,
        };
      }

      let config = this.mergeWithDefaults(loadedConfig);
      this.applyEnvSpec(config.api);
      this.applyEnvHeaders(config.api);
      if (options?.baseEndpoint) config.api.baseEndpoint = options.baseEndpoint.replace(/\/$/, '');
      await resolveConfigModels(config.ai);
      resolveLangfuse(config.ai, config.api.baseEndpoint);
      this.site = null;
      this.siteConfigPath = null;

      if (isGlobalConfigPath(resolvedPath)) {
        config = await this.enterGlobalMode(config, options?.endpoint);
      }

      this.validateConfig(config);
      this.config = config;
      this.configPath = resolvedPath;
      setOutputDir(this.getOutputDir());

      return this.config;
    } finally {
      if (options?.path && originalCwd !== process.cwd()) {
        process.chdir(originalCwd);
      }
    }
  }

  getConfig(): ApibotConfig {
    if (!this.config) throw new Error('Configuration not loaded. Call loadConfig() first.');
    return this.config;
  }

  getConfigPath(): string | null {
    return this.configPath;
  }

  getSiteConfigPath(): string | null {
    return this.siteConfigPath;
  }

  getOutputDir(): string {
    const config = this.getConfig();
    return path.join(this.getProjectRoot(), config.dirs?.output || 'output');
  }

  getProjectRoot(): string {
    if (this.site) return this.site.dir;
    const configPath = this.getConfigPath();
    if (!configPath) throw new Error('Config path not found');
    return path.dirname(configPath);
  }

  resolveEndpointPath(endpoint: string): string {
    const base = new URL(this.getConfig().api.baseEndpoint);
    let endpointPath = endpoint;

    if (this.site || isAbsoluteEndpoint(endpoint)) {
      const origin = this.site?.url || base.origin;
      const resolved = resolveSiteTarget(endpoint, origin);
      if (resolved.baseUrl !== origin) return endpoint;
      endpointPath = resolved.path;
    }

    const basePath = base.pathname.replace(/\/$/, '');
    if (!basePath) return endpointPath;
    endpointPath = fillPathParameters(endpointPath, basePath);
    if (endpointPath === basePath) return '/';
    if (endpointPath.startsWith(`${basePath}/`)) return endpointPath.slice(basePath.length);
    return endpointPath;
  }

  getPlansDir(): string {
    return path.join(this.getOutputDir(), 'plans');
  }

  getRequestsDir(): string {
    return path.join(this.getOutputDir(), 'requests');
  }

  getKnowledgeDir(): string {
    const config = this.getConfig();
    return path.join(this.getProjectRoot(), config.dirs?.knowledge || 'knowledge');
  }

  ensureDirectory(dirPath: string): void {
    if (!existsSync(dirPath)) {
      mkdirSync(dirPath, { recursive: true });
    }
  }

  private applyRunOptions(options?: ApibotRunOptions): void {
    if (options?.baseEndpoint) process.env.EXPLORBOT_URL = options.baseEndpoint;
    if (options?.spec) process.env.EXPLORBOT_API_SPEC = options.spec;
    if (options?.header?.length) process.env.EXPLORBOT_API_HEADERS = options.header.join('\n');
  }

  private applyEnvSpec(api: ApiConfig): void {
    if (!process.env.EXPLORBOT_API_SPEC) return;
    api.spec = [process.env.EXPLORBOT_API_SPEC];
  }

  private applyEnvHeaders(api: ApiConfig): void {
    if (!process.env.EXPLORBOT_API_HEADERS) return;
    api.headers = { ...api.headers, ...parseHeaders(process.env.EXPLORBOT_API_HEADERS) };
  }

  private async enterGlobalMode(config: ApibotConfig, endpoint?: string): Promise<ApibotConfig> {
    const site = resolveSiteTarget(endpoint);
    this.site = registerSite(site.baseUrl);

    const { path, config: siteConfig } = await loadSiteConfig(this.site.dir, site.baseUrl);
    this.siteConfigPath = path;

    const overrides: Partial<ApibotConfig> = {};
    if (siteConfig.ai) overrides.ai = siteConfig.ai;
    if (siteConfig.api) overrides.api = siteConfig.api;

    const merged = deepMerge(config, overrides);
    await resolveConfigModels(merged.ai);
    resolveLangfuse(merged.ai, site.baseUrl);

    let baseEndpoint = site.baseUrl;
    const envUrl = process.env.EXPLORBOT_URL;
    if (envUrl && URL.parse(envUrl)?.origin === site.baseUrl) baseEndpoint = envUrl.replace(/\/$/, '');

    merged.dirs = { output: 'output', knowledge: 'knowledge' };
    merged.api = { ...merged.api, baseEndpoint };
    materializeKnowledge(this.site.dir);
    return merged;
  }

  private async loadEnvConfig(): Promise<ApibotConfig> {
    const provider = process.env.EXPLORBOT_AI_PROVIDER;
    const modelSpec = process.env.EXPLORBOT_AI_MODEL;
    if (!provider && !modelSpec) {
      throw new ConfigMissingError(missingConfigMessage('apibot.config.js'));
    }
    if (modelSpec && !provider && !modelSpec.includes('/')) {
      throw new Error('EXPLORBOT_AI_MODEL needs a provider — set EXPLORBOT_AI_PROVIDER, or write it as "provider/model-id"');
    }

    const baseEndpoint = process.env.EXPLORBOT_URL?.replace(/\/$/, '');
    if (!baseEndpoint) {
      throw new Error('No API endpoint to test. Pass --endpoint or set EXPLORBOT_URL to the API base endpoint');
    }

    const outputRoot = resolveOutputRoot();
    materializeKnowledge(outputRoot);

    const api: ApiConfig = { baseEndpoint };
    this.applyEnvSpec(api);
    this.applyEnvHeaders(api);

    let model: any;
    if (provider && modelSpec) model = await createModel(provider, modelSpec);
    if (provider && !modelSpec) model = await resolveModel(provider, 'model');
    if (!provider) model = await resolveModel(modelSpec!, 'model');

    this.config = {
      ai: { model },
      api,
      dirs: { output: '.', knowledge: 'knowledge' },
    };
    applyRecommendedReasoning(this.config.ai, modelSpec || provider!, 'model');
    resolveLangfuse(this.config.ai, baseEndpoint);
    this.configPath = path.join(outputRoot, 'apibot.config.js');
    this.validateConfig(this.config);
    setOutputDir(this.getOutputDir());

    return this.config;
  }

  private findConfigFile(): string | null {
    const apibotPaths = ['apibot.config.js', 'apibot.config.mjs', 'apibot.config.ts'];
    for (const p of apibotPaths) {
      const fullPath = resolve(process.cwd(), p);
      if (existsSync(fullPath)) return fullPath;
    }

    for (const p of EXPLORBOT_CONFIG_PATHS) {
      const fullPath = resolve(process.cwd(), p);
      if (existsSync(fullPath)) return fullPath;
    }

    if (envConfigRequested()) return null;
    return findGlobalConfig();
  }

  private async loadConfigModule(configPath: string): Promise<any> {
    const ext = configPath.split('.').pop();
    const moduleUrl = pathToFileURL(resolve(configPath)).href;

    if (ext === 'ts') {
      try {
        return await import(moduleUrl);
      } catch {
        const require = (await import('node:module')).createRequire(import.meta.url);
        return require(configPath);
      }
    }

    if (ext === 'js' || ext === 'mjs') {
      return await import(moduleUrl);
    }

    const content = readFileSync(configPath, 'utf8');
    return JSON.parse(content);
  }

  private validateConfig(config: ApibotConfig): void {
    if (!config.ai?.model) {
      throw new Error('Missing required configuration: ai.model');
    }
    if (!config.api?.baseEndpoint) {
      throw new Error('Missing required configuration: api.baseEndpoint');
    }
    if (config.api.specs && !config.api.spec) {
      config.api.spec = config.api.specs;
    }
  }

  private mergeWithDefaults(config: Partial<ApibotConfig>): ApibotConfig {
    return deepMerge({ dirs: { output: 'output' }, api: {} }, config);
  }
}

export function focusOption(flag?: string): string | undefined {
  return flag || process.env.EXPLORBOT_FOCUS;
}

export function bodyOption(flag?: string): string | undefined {
  return flag || process.env.EXPLORBOT_API_BODY;
}

export function maxTestsOption(flag?: string): number | undefined {
  const raw = flag || process.env.EXPLORBOT_MAX_TESTS;
  if (!raw) return undefined;
  const value = Number.parseInt(raw, 10);
  if (!value || value < 1) throw new Error(`--max-tests needs a positive number, got "${raw}"`);
  return value;
}

export function requirementsOption(flag?: string): string | undefined {
  return flag || process.env.EXPLORBOT_SPEC || undefined;
}

export function stylesOption(flag?: string): string[] | undefined {
  const names = (flag || process.env.EXPLORBOT_STYLES || '').split(',').map((name) => name.trim().toLowerCase());
  const styles = names.filter(Boolean);
  if (!styles.length) return undefined;
  return styles;
}

function fillPathParameters(endpointPath: string, basePath: string): string {
  const segments = endpointPath.split('/');
  const baseSegments = basePath.split('/');
  for (const [index, segment] of baseSegments.entries()) {
    if (segments[index] === segment) continue;
    if (!segments[index]?.startsWith('{')) return endpointPath;
    segments[index] = segment;
  }
  return segments.join('/');
}

interface ApibotRunOptions {
  config?: string;
  path?: string;
  endpoint?: string;
  baseEndpoint?: string;
  spec?: string;
  header?: string[];
  focus?: string;
  body?: string;
  maxTests?: number;
  styles?: string[];
  requirements?: string;
}

export type { ApibotConfig, ApiConfig, HookFn, ApibotRunOptions };
