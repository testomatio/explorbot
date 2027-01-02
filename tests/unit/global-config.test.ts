import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from 'ink-testing-library';
import React from 'react';
import { ApibotConfigParser } from '../../boat/api-tester/src/config.ts';
import { runInit, runInitCommand } from '../../src/commands/init-command.ts';
import InitWizard from '../../src/components/InitWizard.tsx';
import { ConfigParser, PROVIDERS } from '../../src/config.ts';
import { listSites, registerSite, resolveSiteTarget, siteFolderName } from '../../src/global-config.ts';

const ENV_KEYS = ['EXPLORBOT_AI_PROVIDER', 'EXPLORBOT_AI_MODEL', 'EXPLORBOT_URL', 'EXPLORBOT_OUTPUT', 'EXPLORBOT_SPEC', 'EXPLORBOT_API_SPEC', 'EXPLORBOT_KNOWLEDGE', 'EXPLORBOT_KNOWLEDGE_FILE', 'GLOBAL_ONLY_KEY', 'SHARED_KEY', ...Object.values(PROVIDERS).map((provider) => provider.envKey)];
const GLOBAL_CONFIG = "export default { ai: { model: { modelId: 'global-model' } } };\n";

let home: string;
let workDir: string;
let savedEnv: Record<string, string | undefined> = {};
let homedirSpy: ReturnType<typeof spyOn>;

function writeGlobalConfig(body = GLOBAL_CONFIG): string {
  const dir = join(home, '.explorbot');
  mkdirSync(dir, { recursive: true });
  const configPath = join(dir, 'config.js');
  writeFileSync(configPath, body, 'utf8');
  return configPath;
}

async function waitForFrame(wizard: ReturnType<typeof render>, text: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (wizard.lastFrame()?.includes(text)) return;
    await Bun.sleep(10);
  }
}

async function typeUntilFrame(wizard: ReturnType<typeof render>, input: string, text: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    wizard.stdin.write(input);
    for (let tick = 0; tick < 10; tick++) {
      if (wizard.lastFrame()?.includes(text)) return;
      await Bun.sleep(10);
    }
  }
}

function siteDir(folder: string): string {
  return join(home, '.explorbot', 'sites', folder);
}

function resetApibotParser(): ApibotConfigParser {
  const parser = ApibotConfigParser.getInstance();
  (parser as any).config = null;
  (parser as any).configPath = null;
  (parser as any).site = null;
  (parser as any).siteConfigPath = null;
  return parser;
}

beforeEach(() => {
  savedEnv = { HOME: process.env.HOME };
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }

  home = mkdtempSync(join(tmpdir(), 'explorbot-home-'));
  workDir = mkdtempSync(join(tmpdir(), 'explorbot-work-'));
  process.env.HOME = home;
  homedirSpy = spyOn(os, 'homedir').mockReturnValue(home);
  ConfigParser.resetForTesting();
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  homedirSpy.mockRestore();
  rmSync(home, { recursive: true, force: true });
  rmSync(workDir, { recursive: true, force: true });
  ConfigParser.resetForTesting();
});

describe('site folder names', () => {
  it('derives the folder from host and port', () => {
    expect(siteFolderName('http://localhost:3000/login')).toBe('localhost_3000');
    expect(siteFolderName('https://app.example.com/login')).toBe('app.example.com');
  });

  it('lowercases the host and replaces characters invalid in directory names', () => {
    expect(siteFolderName('https://APP.Example.COM')).toBe('app.example.com');
    expect(siteFolderName('http://192.168.0.5:8080')).toBe('192.168.0.5_8080');
  });

  it('treats every loopback address as localhost', () => {
    expect(siteFolderName('http://127.0.0.1:3000')).toBe('localhost_3000');
    expect(siteFolderName('http://[::1]:3000')).toBe('localhost_3000');
    expect(siteFolderName('http://127.0.0.1')).toBe('localhost');
  });
});

describe('site registration', () => {
  it('creates the site folder, meta file, and subdirectories once', () => {
    const site = registerSite('https://app.example.com');

    expect(site.dir).toBe(siteDir('app.example.com'));
    for (const subDir of ['knowledge', 'output']) {
      expect(existsSync(join(site.dir, subDir))).toBe(true);
    }
    expect(existsSync(join(site.dir, 'experience'))).toBe(false);
    expect(JSON.parse(readFileSync(join(site.dir, 'site.json'), 'utf8')).url).toBe('https://app.example.com');
  });

  it('keeps createdAt and updates lastRunAt on later runs', async () => {
    const first = registerSite('https://app.example.com');
    await Bun.sleep(2);
    const second = registerSite('https://app.example.com');

    expect(second.createdAt).toBe(first.createdAt);
    expect(second.lastRunAt > first.lastRunAt).toBe(true);
    expect(listSites().length).toBe(1);
  });
});

describe('site target resolution', () => {
  it('splits an absolute URL into base URL and path', () => {
    expect(resolveSiteTarget('https://app.example.com/login?next=1')).toEqual({
      baseUrl: 'https://app.example.com',
      path: '/login?next=1',
    });
  });

  it('resolves a bare reference by folder name and by host', () => {
    registerSite('http://localhost:3000');

    expect(resolveSiteTarget('localhost_3000/login')).toEqual({ baseUrl: 'http://localhost:3000', path: '/login' });
    expect(resolveSiteTarget('localhost:3000')).toEqual({ baseUrl: 'http://localhost:3000', path: '/' });
  });

  it('lists registered sites when the reference is unknown', () => {
    registerSite('https://app.example.com');

    expect(() => resolveSiteTarget('other.example.com/login')).toThrow(/Unknown site "other.example.com"/);
    expect(() => resolveSiteTarget('other.example.com/login')).toThrow(/app.example.com/);
  });

  it('resolves a leading-slash path against EXPLORBOT_URL', () => {
    process.env.EXPLORBOT_URL = 'https://app.example.com';

    expect(resolveSiteTarget('/login')).toEqual({ baseUrl: 'https://app.example.com', path: '/login' });
  });

  it('resolves a leading-slash path against EXPLORBOT_URL over the configured base URL', () => {
    process.env.EXPLORBOT_URL = 'https://app.example.com';

    expect(resolveSiteTarget('/login', 'http://localhost:3050')).toEqual({ baseUrl: 'https://app.example.com', path: '/login' });
  });

  it('rejects a leading-slash path when no base URL is known', () => {
    registerSite('https://app.example.com');

    expect(() => resolveSiteTarget('/login')).toThrow(/Cannot resolve path/);
  });
});

describe('config resolution ladder', () => {
  it('prefers a project config over the global one', async () => {
    writeGlobalConfig();
    writeFileSync(join(workDir, 'explorbot.config.js'), "export default { playwright: { browser: 'chromium', url: 'https://project.example.com' }, ai: { model: { modelId: 'project-model' } } };\n", 'utf8');

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir });

    expect(config.ai.model.modelId).toBe('project-model');
    expect(ConfigParser.getInstance().isGlobalMode()).toBe(false);
  });

  it('prefers EXPLORBOT_ environment variables over the global config', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const config = await parser.loadConfig({ path: workDir });

    expect(config.ai.model.modelId).toBe(ConfigParser.recommendedModels().openrouter.model);
    expect(config.playwright.url).toBe('https://env.example.com');
    expect(parser.isGlobalMode()).toBe(false);
  });

  it('prefers a project config over EXPLORBOT_ environment variables', async () => {
    writeGlobalConfig();
    writeFileSync(join(workDir, 'explorbot.config.js'), "export default { playwright: { browser: 'chromium', url: 'https://project.example.com' }, ai: { model: { modelId: 'project-model' } } };\n", 'utf8');
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir });

    expect(config.ai.model.modelId).toBe('project-model');
  });

  it('takes the env-mode URL from an absolute command target', async () => {
    writeGlobalConfig();
    process.env.EXPLORBOT_AI_PROVIDER = 'openrouter';

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://from-argument.example.com/login' });

    expect(config.playwright.url).toBe('https://from-argument.example.com/login');
  });

  it('picks the provider from an exported API key when nothing else is configured', async () => {
    process.env.GROQ_API_KEY = 'test-key';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir });

    expect(config.ai.model.modelId).toBe(ConfigParser.recommendedModels().groq.model);
  });

  it('keeps the global config when only an API key is exported', async () => {
    writeGlobalConfig();
    process.env.GROQ_API_KEY = 'test-key';
    process.env.EXPLORBOT_URL = 'https://env.example.com';

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir });

    expect(config.ai.model.modelId).toBe('global-model');
  });

  it('suggests init --global when no configuration is found at all', async () => {
    await expect(ConfigParser.getInstance().loadConfig({ path: workDir })).rejects.toThrow(/init --global/);
  });

  it('turns "provider/model-id" model specs into models', async () => {
    writeGlobalConfig("export default { ai: { model: 'groq/openai/gpt-oss-20b', agenticModel: 'openrouter', agents: { tester: { model: 'groq/qwen/qwen3-32b' } } } };\n");

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.ai.model.modelId).toBe('openai/gpt-oss-20b');
    expect(config.ai.agenticModel.modelId).toBe(ConfigParser.recommendedModels().openrouter.agenticModel);
    expect(config.ai.agents!.tester!.model.modelId).toBe('qwen/qwen3-32b');
  });
});

describe('env file loading', () => {
  it('loads the global env file', async () => {
    writeGlobalConfig();
    writeFileSync(join(home, '.explorbot', '.env'), 'GLOBAL_ONLY_KEY=from-global\n', 'utf8');

    await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(process.env.GLOBAL_ONLY_KEY).toBe('from-global');
  });

  it('lets the working directory env file override the global one', async () => {
    writeGlobalConfig();
    writeFileSync(join(home, '.explorbot', '.env'), 'SHARED_KEY=from-global\n', 'utf8');
    writeFileSync(join(workDir, '.env'), 'SHARED_KEY=from-cwd\n', 'utf8');

    await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(process.env.SHARED_KEY).toBe('from-cwd');
  });
});

describe('global mode', () => {
  it('stores knowledge, experience, and output under the site folder', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();

    const config = await parser.loadConfig({ path: workDir, from: 'https://app.example.com/login' });

    expect(parser.isGlobalMode()).toBe(true);
    expect(parser.getProjectRoot()).toBe(siteDir('app.example.com'));
    expect(parser.getOutputDir()).toBe(join(siteDir('app.example.com'), 'output'));
    expect(parser.resolveProjectDir(config.dirs!.knowledge)).toBe(join(siteDir('app.example.com'), 'knowledge'));
    expect(parser.getExperienceDir()).toBe(join(siteDir('app.example.com'), 'output', 'experience'));
    expect(config.playwright.url).toBe('https://app.example.com');
  });

  it('keeps experience where an earlier version put it', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();
    mkdirSync(join(siteDir('app.example.com'), 'experience'), { recursive: true });

    await parser.loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(parser.getExperienceDir()).toBe(join(siteDir('app.example.com'), 'experience'));
  });

  it('registers the site and updates lastRunAt on every run', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();

    await parser.loadConfig({ path: workDir, from: 'https://app.example.com/login' });
    const first = listSites()[0];

    ConfigParser.resetForTesting();
    await Bun.sleep(2);
    await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'app.example.com/dashboard' });
    const second = listSites()[0];

    expect(listSites().length).toBe(1);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.lastRunAt > first.lastRunAt).toBe(true);
  });

  it('ignores a dirs section in the global config', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig("export default { ai: { model: { modelId: 'global-model' } }, dirs: { knowledge: 'kb', experience: 'exp', output: 'out' } };\n");

    const config = await parser.loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.dirs).toEqual({ knowledge: 'knowledge', experience: join('output', 'experience'), output: 'output' });
    expect(parser.getOutputDir()).toBe(join(siteDir('app.example.com'), 'output'));
  });

  it('writes environment knowledge into the site knowledge directory', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();
    process.env.EXPLORBOT_KNOWLEDGE = 'Log in as admin@example.com / secret123';

    await parser.loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(readFileSync(join(siteDir('app.example.com'), 'knowledge', 'global.md'), 'utf8')).toContain('Log in as admin@example.com / secret123');
  });

  it('takes the application spec from the environment', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();
    process.env.EXPLORBOT_SPEC = join(workDir, 'docs');

    const config = await parser.loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.dirs?.spec).toBe(join(workDir, 'docs'));
  });

  it('falls back to a URL pinned in the global config when the command passes none', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig("export default { web: { url: 'https://pinned.example.com' }, ai: { model: { modelId: 'global-model' } } };\n");

    const config = await parser.loadConfig({ path: workDir });

    expect(config.playwright.url).toBe('https://pinned.example.com');
    expect(parser.getProjectRoot()).toBe(siteDir('pinned.example.com'));
  });

  it('lets the command URL win over a URL pinned in the global config', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig("export default { web: { url: 'https://pinned.example.com' }, ai: { model: { modelId: 'global-model' } } };\n");

    const config = await parser.loadConfig({ path: workDir, from: 'https://asked.example.com/login' });

    expect(config.playwright.url).toBe('https://asked.example.com');
    expect(parser.getProjectRoot()).toBe(siteDir('asked.example.com'));
  });

  it('keeps the fragment of a hash-routed URL', () => {
    expect(resolveSiteTarget('https://app.example.com/#/login')).toEqual({
      baseUrl: 'https://app.example.com',
      path: '/#/login',
    });
  });

  it('errors with the registered sites when no site is given', async () => {
    writeGlobalConfig();
    registerSite('https://app.example.com');

    await expect(ConfigParser.getInstance().loadConfig({ path: workDir })).rejects.toThrow(/app.example.com/);
  });

  it('turns command targets into paths within the site', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();

    await parser.loadConfig({ path: workDir, from: 'https://app.example.com/login' });

    expect(parser.resolveTargetPath()).toBe('/login');
    expect(parser.resolveTargetPath('/dashboard')).toBe('/dashboard');
    expect(parser.resolveTargetPath('https://app.example.com/settings')).toBe('/settings');
    expect(parser.resolveTargetPath('app.example.com/users')).toBe('/users');
  });

  it('scopes relative targets to the path of the base URL', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();

    const config = await parser.loadConfig({ path: workDir, baseUrl: 'https://app.example.com/teams/acme/?preview=pr-42' });

    expect(config.playwright.url).toBe('https://app.example.com');
    expect(parser.getBaseQuery()).toBe('?preview=pr-42');
    expect(parser.resolveTargetPath('/runs')).toBe('/teams/acme/runs');
    expect(parser.resolveTargetPath('/teams/acme/runs')).toBe('/teams/acme/runs');
    expect(parser.resolveTargetPath('https://app.example.com/users/sign_in')).toBe('/users/sign_in');
  });

  it('keeps targets outside the site untouched', async () => {
    const parser = ConfigParser.getInstance();
    writeGlobalConfig();

    await parser.loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(parser.resolveTargetPath('https://other.example.com/login')).toBe('https://other.example.com/login');
  });
});

describe('per-site config', () => {
  function siteConfig(folder: string): string {
    return join(siteDir(folder), 'explorbot.config.js');
  }

  it('scaffolds a config naming the site and never overwrites it', async () => {
    writeGlobalConfig();

    await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com/login' });

    const path = siteConfig('app.example.com');
    expect(readFileSync(path, 'utf8')).toContain("url: 'https://app.example.com'");

    const edited = "export default { web: { url: 'https://app.example.com' }, ai: { model: { modelId: 'edited' } } };\n";
    writeFileSync(path, edited, 'utf8');
    ConfigParser.resetForTesting();
    await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(readFileSync(path, 'utf8')).toBe(edited);
  });

  it('lets the site config override the global one', async () => {
    writeGlobalConfig("export default { ai: { model: { modelId: 'global-model' }, visionModel: { modelId: 'global-vision' } }, playwright: { show: false } };\n");
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { web: { url: 'https://app.example.com' }, ai: { model: { modelId: 'site-model' } }, playwright: { show: true } };\n", 'utf8');

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.ai.model.modelId).toBe('site-model');
    expect(config.ai.visionModel.modelId).toBe('global-vision');
    expect(config.playwright.show).toBe(true);
  });

  it('resolves a model spec written in the site config', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { web: { url: 'https://app.example.com' }, ai: { model: 'groq/llama-site' } };\n", 'utf8');

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.ai.model.modelId).toBe('llama-site');
  });

  it('keeps dirs and the site URL out of the site config', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { web: { url: 'https://app.example.com' }, dirs: { knowledge: 'kb', experience: 'exp', output: 'out' } };\n", 'utf8');

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' });

    expect(config.dirs).toEqual({ knowledge: 'knowledge', experience: join('output', 'experience'), output: 'output' });
    expect(config.playwright.url).toBe('https://app.example.com');
  });

  it('refuses a site config without web.url', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { ai: { model: { modelId: 'site-model' } } };\n", 'utf8');

    await expect(ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' })).rejects.toThrow('missing web.url');
  });

  it('refuses a site config declaring a different site', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { web: { url: 'https://staging.example.com' } };\n", 'utf8');

    await expect(ConfigParser.getInstance().loadConfig({ path: workDir, from: 'https://app.example.com' })).rejects.toThrow('declares a different site');
  });

  it('caches nothing when the site config is rejected', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('app.example.com'), { recursive: true });
    writeFileSync(siteConfig('app.example.com'), "export default { web: { url: 'https://staging.example.com' } };\n", 'utf8');

    const parser = ConfigParser.getInstance();
    await expect(parser.loadConfig({ path: workDir, from: 'https://app.example.com' })).rejects.toThrow('declares a different site');

    await expect(parser.loadConfig({ path: workDir, from: 'https://app.example.com' })).rejects.toThrow('declares a different site');
  });

  it('scaffolds nothing outside global mode', async () => {
    process.env.EXPLORBOT_AI_PROVIDER = 'groq';
    process.env.EXPLORBOT_URL = 'https://app.example.com';

    await ConfigParser.getInstance().loadConfig({ path: workDir });

    expect(existsSync(siteConfig('app.example.com'))).toBe(false);
  });
});

describe('global mode in the API boat', () => {
  it('derives the base endpoint and site folder from the endpoint host', async () => {
    writeGlobalConfig();
    const parser = resetApibotParser();

    const config = await parser.loadConfig({ path: workDir, endpoint: 'https://api.example.com/users' });

    expect(config.api.baseEndpoint).toBe('https://api.example.com');
    expect(parser.getOutputDir()).toBe(join(siteDir('api.example.com'), 'output'));
    expect(parser.getKnowledgeDir()).toBe(join(siteDir('api.example.com'), 'knowledge'));
    expect(parser.resolveEndpointPath('https://api.example.com/users')).toBe('/users');

    resetApibotParser();
  });

  it('keeps the path prefix of the endpoint option in the base endpoint', async () => {
    writeGlobalConfig();
    const parser = resetApibotParser();

    const config = await parser.loadConfig({ path: workDir, baseEndpoint: 'https://api.example.com/v2/team' });

    expect(config.api.baseEndpoint).toBe('https://api.example.com/v2/team');
    expect(parser.getOutputDir()).toBe(join(siteDir('api.example.com'), 'output'));
    expect(parser.resolveEndpointPath('/users')).toBe('/users');
    expect(parser.resolveEndpointPath('https://api.example.com/v2/team/users')).toBe('/users');
    expect(parser.resolveEndpointPath('https://api.example.com/v2/team')).toBe('/');

    resetApibotParser();
  });

  it('takes the spec from the command option over the config file', async () => {
    writeGlobalConfig("export default { ai: { model: { modelId: 'global-model' } }, api: { spec: ['from-config.yaml'] } };\n");
    const parser = resetApibotParser();

    const config = await parser.loadConfig({ path: workDir, baseEndpoint: 'https://api.example.com', spec: 'from-option.yaml' });

    expect(config.api.spec).toEqual(['from-option.yaml']);
    expect(process.env.EXPLORBOT_API_SPEC).toBe('from-option.yaml');

    resetApibotParser();
  });

  it('lets the site config override the global one', async () => {
    writeGlobalConfig("export default { ai: { model: { modelId: 'global-model' }, visionModel: { modelId: 'global-vision' } } };\n");
    mkdirSync(siteDir('api.example.com'), { recursive: true });
    writeFileSync(join(siteDir('api.example.com'), 'explorbot.config.js'), "export default { web: { url: 'https://api.example.com' }, ai: { model: 'groq/llama-site' } };\n", 'utf8');
    const parser = resetApibotParser();

    const config = await parser.loadConfig({ path: workDir, endpoint: 'https://api.example.com/users' });

    expect(config.ai.model.modelId).toBe('llama-site');
    expect(config.ai.visionModel.modelId).toBe('global-vision');
    expect(config.api.baseEndpoint).toBe('https://api.example.com');

    resetApibotParser();
  });

  it('refuses a site config declaring a different site', async () => {
    writeGlobalConfig();
    mkdirSync(siteDir('api.example.com'), { recursive: true });
    writeFileSync(join(siteDir('api.example.com'), 'explorbot.config.js'), "export default { web: { url: 'https://other.example.com' } };\n", 'utf8');
    const parser = resetApibotParser();

    await expect(parser.loadConfig({ path: workDir, endpoint: 'https://api.example.com/users' })).rejects.toThrow('declares a different site');

    resetApibotParser();
  });

  it('writes environment knowledge into the site knowledge directory', async () => {
    writeGlobalConfig();
    process.env.EXPLORBOT_KNOWLEDGE = 'Send a bearer token with every request';
    const parser = resetApibotParser();

    await parser.loadConfig({ path: workDir, baseEndpoint: 'https://api.example.com' });

    expect(readFileSync(join(siteDir('api.example.com'), 'knowledge', 'global.md'), 'utf8')).toContain('Send a bearer token with every request');

    resetApibotParser();
  });
});

describe('explorbot init', () => {
  it('quotes the wildcard in the suggested learn command', () => {
    const consoleSpy = spyOn(console, 'log').mockImplementation(() => {});

    try {
      runInitCommand({ path: workDir });

      const output = consoleSpy.mock.calls.flat().join('\n');
      expect(output).toContain("learn '*' 'to authorize use these credentials: admin@example.com / secret123'");
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('prints the demo command, extension and docs links without a config to read', () => {
    const consoleSpy = spyOn(console, 'log').mockImplementation(() => {});
    process.env.OPENROUTER_API_KEY = '';

    try {
      runInitCommand({ path: workDir });

      const output = consoleSpy.mock.calls.flat().join('\n');
      expect(output).toContain('explore https://todomvc.com/examples/react/dist/');
      expect(output).toContain('https://testomat.ai/explorbot');
      expect(output).toContain('https://testomat.ai/docs/explorbot');
      expect(output).toContain('No API key yet — explorbot needs one to connect to openrouter');
      expect(output).toContain('https://openrouter.ai/keys');
      expect(output).toContain('OPENROUTER_API_KEY=<your-key>');
      expect(output).toContain('Set your application URL in web.url:');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('writes the app url into the config and the api key into .env', () => {
    const consoleSpy = spyOn(console, 'log').mockImplementation(() => {});

    try {
      runInitCommand({ path: workDir, provider: 'groq', apiKey: 'test-key', url: 'http://localhost:3000' });

      const config = readFileSync(join(workDir, 'explorbot.config.js'), 'utf8');
      const env = readFileSync(join(workDir, '.env'), 'utf8');
      expect(config).toContain("url: 'http://localhost:3000'");
      expect(config).toContain("recommendedModels: 'groq'");
      expect(env).toContain('GROQ_API_KEY=test-key');
      expect(env).toContain('# OPENROUTER_API_KEY=');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('merges the api key into an existing .env without clobbering other lines', () => {
    const consoleSpy = spyOn(console, 'log').mockImplementation(() => {});
    writeFileSync(join(workDir, '.env'), '# AI provider API keys\nOPENAI_API_KEY=keep-me\n', 'utf8');

    try {
      runInitCommand({ path: workDir, provider: 'groq', apiKey: 'test-key' });

      const env = readFileSync(join(workDir, '.env'), 'utf8');
      expect(env).toContain('OPENAI_API_KEY=keep-me');
      expect(env).toContain('GROQ_API_KEY=test-key');
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it('writes the global config and env file without the wizard', async () => {
    await runInit({ global: true, provider: 'groq', apiKey: 'test-key' });

    const config = readFileSync(join(home, '.explorbot', 'config.js'), 'utf8');
    expect(config).toContain(`model: 'groq/${ConfigParser.recommendedModels().groq.model}'`);
    expect(config).not.toContain('web:');
    expect(config).not.toContain('dirs:');
    expect(readFileSync(join(home, '.explorbot', '.env'), 'utf8')).toContain('GROQ_API_KEY=test-key');
  });

  it('writes the recommended reasoning effort into the global config', async () => {
    const originalRecommended = (ConfigParser as any).recommended;
    (ConfigParser as any).recommended = { mistral: { model: 'mistral-5-nano', reasoning: { model: 'low' } } };

    try {
      await runInit({ global: true, provider: 'mistral', apiKey: 'test-key' });
    } finally {
      (ConfigParser as any).recommended = originalRecommended;
    }

    expect(readFileSync(join(home, '.explorbot', 'config.js'), 'utf8')).toContain('reasoning: {"model":"low"}');
  });

  it('uses an explicit provider locally when a project path is given', async () => {
    await runInit({ path: workDir, provider: 'anthropic' });

    const config = readFileSync(join(workDir, 'explorbot.config.js'), 'utf8');
    const env = readFileSync(join(workDir, '.env'), 'utf8');
    expect(config).toContain("recommendedModels: 'anthropic'");
    expect(env).toContain('ANTHROPIC_API_KEY=');
    expect(env).toContain('# OPENROUTER_API_KEY=');
    expect(existsSync(join(home, '.explorbot', 'config.js'))).toBe(false);
    expect(existsSync(join(workDir, '.gitignore'))).toBe(false);
  });

  it('adds output/ to the .gitignore of the project it initializes', async () => {
    mkdirSync(join(workDir, '.git'));

    await runInit({ path: workDir, provider: 'anthropic' });

    expect(readFileSync(join(workDir, '.gitignore'), 'utf8')).toContain('output/');
  });

  it('keeps an explicit provider global when no project path is given', async () => {
    await runInit({ provider: 'groq' });

    expect(readFileSync(join(home, '.explorbot', 'config.js'), 'utf8')).toContain("model: 'groq/");
    expect(existsSync(join(workDir, 'explorbot.config.js'))).toBe(false);
  });

  it('refuses to overwrite an existing global config without --force and keeps the stored key', async () => {
    await runInit({ global: true, provider: 'groq', apiKey: 'first-key' });

    const originalExit = process.exit;
    (process as any).exit = (code?: number) => {
      throw new Error(`exit:${code}`);
    };

    try {
      await expect(runInit({ global: true, provider: 'openai' })).rejects.toThrow('exit:1');
      expect(readFileSync(join(home, '.explorbot', 'config.js'), 'utf8')).toContain("model: 'groq/");

      await runInit({ global: true, provider: 'groq', force: true });
      expect(readFileSync(join(home, '.explorbot', 'config.js'), 'utf8')).toContain("model: 'groq/");
      expect(readFileSync(join(home, '.explorbot', '.env'), 'utf8')).toContain('GROQ_API_KEY=first-key');
    } finally {
      (process as any).exit = originalExit;
    }
  });

  it('never renders the API key in clear text', async () => {
    const noop = () => {};
    const wizard = render(React.createElement(InitWizard, { mode: 'global', globalConfigExists: false, onLocal: noop, onComplete: noop, onCancel: noop }));

    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Enter the API key');
    await typeUntilFrame(wizard, 'sk-secret-value', '•');

    expect(wizard.lastFrame()).toContain('Enter the API key');
    expect(wizard.lastFrame()).not.toContain('sk-secret-value');
    expect(wizard.lastFrame()).toContain('•');
  });

  it('collects the provider, api key and app url in the local flow', async () => {
    const noop = () => {};
    let setup: { provider: string; apiKey: string; url: string } | null = null;
    const wizard = render(
      React.createElement(InitWizard, {
        mode: 'local',
        globalConfigExists: false,
        onLocal: noop,
        onComplete: noop,
        onCancel: noop,
        onLocalSetup: (value) => {
          setup = value;
        },
      })
    );

    expect(wizard.lastFrame()).toContain('Pick an AI provider');
    expect(wizard.lastFrame()).toContain('the current directory');

    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Enter the API key');
    await Bun.sleep(50);

    wizard.stdin.write('sk-local-key');
    await Bun.sleep(50);
    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Check the key');
    await Bun.sleep(50);

    wizard.stdin.write('n');
    await waitForFrame(wizard, 'What is the URL');
    await Bun.sleep(50);

    wizard.stdin.write('http://localhost:3000');
    await Bun.sleep(50);
    wizard.stdin.write('\r');
    await Bun.sleep(50);

    expect(setup).toEqual({ provider: Object.keys(PROVIDERS)[0], apiKey: 'sk-local-key', url: 'http://localhost:3000' });
  });

  it('rejects an invalid url and stays on the url step', async () => {
    const noop = () => {};
    let setup: { provider: string; apiKey: string; url: string } | null = null;
    const wizard = render(
      React.createElement(InitWizard, {
        mode: 'local',
        globalConfigExists: false,
        onLocal: noop,
        onComplete: noop,
        onCancel: noop,
        onLocalSetup: (value) => {
          setup = value;
        },
      })
    );

    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Enter the API key');
    await Bun.sleep(50);

    wizard.stdin.write('sk-key');
    await Bun.sleep(50);
    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Check the key');
    await Bun.sleep(50);

    wizard.stdin.write('n');
    await waitForFrame(wizard, 'What is the URL');
    await Bun.sleep(50);

    wizard.stdin.write('not-a-url');
    await Bun.sleep(50);
    wizard.stdin.write('\r');
    await waitForFrame(wizard, 'Enter a full URL');

    expect(setup).toBeNull();
    expect(wizard.lastFrame()).toContain('What is the URL');
  });

  it('cancels the local provider flow without picking a provider', async () => {
    const noop = () => {};
    let cancelled = false;
    let setup: { provider: string; apiKey: string; url: string } | null = null;
    const wizard = render(
      React.createElement(InitWizard, {
        mode: 'local',
        globalConfigExists: false,
        onLocal: noop,
        onComplete: noop,
        onCancel: () => {
          cancelled = true;
        },
        onLocalSetup: (value) => {
          setup = value;
        },
      })
    );

    wizard.stdin.write('\u001b');
    await Bun.sleep(50);

    expect(cancelled).toBe(true);
    expect(setup).toBeNull();
  });

  it('offers both installations and marks global as installed', () => {
    const noop = () => {};
    const chooser = render(React.createElement(InitWizard, { mode: 'choose', globalConfigExists: true, onLocal: noop, onComplete: noop, onCancel: noop }));
    expect(chooser.lastFrame()).toContain('Local');
    expect(chooser.lastFrame()).toContain('(already installed)');

    const wizard = render(React.createElement(InitWizard, { mode: 'global', globalConfigExists: false, onLocal: noop, onComplete: noop, onCancel: noop }));
    expect(wizard.lastFrame()).toContain('Pick an AI provider');
    expect(wizard.lastFrame()).not.toContain('(already installed)');
  });

  it('falls back to the local flow outside an interactive terminal', async () => {
    const originalCwd = process.cwd();
    const originalIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    process.chdir(workDir);

    try {
      await runInit({});
      expect(existsSync(join(workDir, 'explorbot.config.js'))).toBe(true);
      expect(existsSync(join(home, '.explorbot', 'config.js'))).toBe(false);
    } finally {
      process.chdir(originalCwd);
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
    }
  });

  it('writes an ESM config whatever the project module type says', async () => {
    writeFileSync(join(workDir, 'package.json'), '{"name":"t","type":"module"}\n', 'utf8');

    runInitCommand({ path: workDir });
    expect(readFileSync(join(workDir, 'explorbot.config.js'), 'utf8')).toContain('export default config;');
    expect((await ConfigParser.getInstance().loadConfig({ path: workDir })).ai?.model).toBeTruthy();

    rmSync(join(workDir, 'explorbot.config.js'));
    writeFileSync(join(workDir, 'package.json'), '{"name":"t","type":"commonjs"}\n', 'utf8');

    runInitCommand({ path: workDir });
    const body = readFileSync(join(workDir, 'explorbot.config.js'), 'utf8');
    expect(body).toContain('export default config;');
    expect(body).not.toContain('module.exports');
  });

  it('writes an ESM global config', async () => {
    await runInit({ global: true, provider: 'groq', apiKey: 'test-key' });

    const body = readFileSync(join(home, '.explorbot', 'config.js'), 'utf8');
    expect(body).toContain('export default config;');
    expect(body).not.toContain('module.exports');
  });

  it('scaffolds a local config that loads without installing a provider package', async () => {
    runInitCommand({ path: workDir });

    const body = readFileSync(join(workDir, 'explorbot.config.js'), 'utf8');
    expect(body).not.toMatch(/^import /m);

    const config = await ConfigParser.getInstance().loadConfig({ path: workDir });
    expect(config.ai.model.modelId).toBe(ConfigParser.recommendedModels().openrouter.model);
    expect(config.ai.visionModel.modelId).toBe(ConfigParser.recommendedModels().openrouter.visionModel);
  });

  it('writes ESM when an .mjs config path is explicitly requested', () => {
    runInitCommand({ path: workDir, configPath: 'custom.mjs' });

    expect(readFileSync(join(workDir, 'custom.mjs'), 'utf8')).toContain('export default config;');
  });

  it('writes ESM into a nested path inside a CommonJS project', () => {
    writeFileSync(join(workDir, 'package.json'), '{"name":"root","type":"commonjs"}\n', 'utf8');
    mkdirSync(join(workDir, 'nested'));

    runInitCommand({ path: workDir, configPath: 'nested/explorbot.config.js' });

    expect(readFileSync(join(workDir, 'nested', 'explorbot.config.js'), 'utf8')).toContain('export default config;');
  });
});
