import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import figureSet from 'figures';
import { ConfigMissingError, ConfigParser, type ModelRole, PROVIDERS, missingModelRoles, modelProvider } from '../config.ts';
import { UrlMissingError, findGlobalConfig, globalConfigPath, globalDir, globalEnvPath, isGlobalConfigPath } from '../global-config.ts';
import type { ExplorBot } from '../explorbot.ts';
import { ensureGitignored } from '../utils/gitignore.ts';
import { isSecretName, registerSecret } from '../utils/secrets.ts';
import { compactErrorMessage } from '../utils/strings.ts';
import { AuthOption } from './options/auth-option.ts';
import { getCliName } from '../utils/cli-name.ts';
import { log, tag } from '../utils/logger.js';
import { type NextStepCommand, type NextStepSection, printNextSteps, relativeToCwd } from '../utils/next-steps.ts';

function defaultConfigTemplate(provider: string, url?: string): string {
  const appUrl = url || 'http://<your-app-host-here>';
  return `// 'provider/model-id' uses a bundled provider.
// It is also possible to import provider as a module from Vercel AI SDK.
// https://testomat.ai/docs/explorbot

const config = {
  web: {
    // use application host without path prefix (e.g., http://localhost:3000)
    url: '${appUrl}',
  },

  ai: {
    // every role (model, visionModel, agenticModel) takes the recommended ${provider} models bundled with this version
    // override a single role as 'provider/model-id':
    // model: '${provider}/<model-id>',
    recommendedModels: '${provider}',
  },

  reporter: {
    // Save a local HTML report after each run.
    html: true,
    // Save a local markdown report after each run.
    markdown: true,
    // Group runs by title in Testomat.io / HTML reports. Defaults to today's date — customize or remove.
    runGroup: new Date().toISOString().slice(0, 10),
  },
};

export default config;
`;
}

export function envTemplate(provider: string): string {
  const { keyUrl } = PROVIDERS[provider];
  const keyLines = Object.entries(PROVIDERS).map(([name, { envKey }]) => {
    if (name === provider) return `# Create a key at ${keyUrl} and paste it after '='\n${envKey}=`;
    return `# ${envKey}=`;
  });

  return `# AI provider API keys
${keyLines.join('\n')}

# Langfuse Tracing
LANGFUSE_SECRET_KEY=
LANGFUSE_PUBLIC_KEY=
LANGFUSE_BASE_URL=

# Testomat.io API key to publish run results
TESTOMATIO=`;
}

export async function runInit(options: InitCommandOptions): Promise<void> {
  if (!options.global) {
    runInitCommand(options);
    return;
  }

  const cli = getCliName();
  if (!options.provider) {
    if (process.stdin.isTTY) {
      log(`Guided setup in a terminal: run ${cli}`);
      log(`Or name the provider and key: ${cli} init --global --provider ${Object.keys(PROVIDERS)[0]} --api-key <key>`);
      return;
    }
    log('Cannot choose a provider outside an interactive terminal');
    log(`Pass it instead: ${cli} init --global --provider ${Object.keys(PROVIDERS)[0]}`);
    process.exit(1);
  }

  const existing = findGlobalConfig();
  if (existing && !options.force) {
    log(`Global config already exists: ${existing}`);
    log('Use --force to overwrite existing file');
    process.exit(1);
  }
  writeGlobalConfig(options.provider, options.apiKey);
}

export function writeGlobalConfig(provider: string, apiKey?: string): void {
  saveGlobalConfig(provider);
  tag('success').log(`${figureSet.tick} Created global config: ${globalConfigPath()}`);

  const envKey = PROVIDERS[provider].envKey;
  writeEnvKey(envKey, apiKey || '');
  tag('success').log(`${figureSet.tick} Stored ${envKey} in ${globalEnvPath()}`);

  const missing = missingModelRoles(provider);
  if (missing.length) {
    tag('warning').log(`No recommended ${missing.join(' and ')} for ${provider} — set the model ids in ${globalConfigPath()}`);
  }
  if (!apiKey && !process.env[envKey]) {
    printApiKeySteps(provider, globalEnvPath());
  }

  log('');
  log(`${figureSet.star} What's next:`);
  printInitNextSteps({
    siteCommands: [
      { label: 'Any site', command: `${getCliName()} explore https://your-app.example.com` },
      { label: 'Saved sites', command: `${getCliName()} sites` },
    ],
  });
}

export function saveGlobalConfig(provider: string): void {
  if (!PROVIDERS[provider]) {
    throw new Error(`Unknown AI provider "${provider}". Supported providers: ${Object.keys(PROVIDERS).join(', ')}`);
  }
  mkdirSync(globalDir(), { recursive: true });
  writeFileSync(globalConfigPath(), globalConfigTemplate(provider), 'utf8');
}

export function saveProviderKey(provider: string, apiKey: string): void {
  saveEnvValue(PROVIDERS[provider].envKey, apiKey);
}

export function saveEnvValue(name: string, value: string): void {
  mkdirSync(globalDir(), { recursive: true });
  writeEnvKey(name, value);
  process.env[name] = value;
  registerSecret(value);
}

export function saveLoginKnowledge(explorBot: ExplorBot, text: string): void {
  const saved = explorBot.knowledgeTracker().addKnowledge('*', text);
  tag('success').log(`Login details saved to ${saved.filePath}`);
}

export function setupStepFor(error: unknown): SetupStep {
  if (error instanceof UrlMissingError) return { stage: 'url' };
  if (error instanceof ConfigMissingError) return { stage: 'provider' };
  return { stage: 'provider', error: compactErrorMessage(error) };
}

export function applySetup(choice: SetupChoice): void {
  const parser = ConfigParser.getInstance();
  const configPath = parser.getConfigPath();
  let currentProvider = '';
  if (configPath) currentProvider = modelProvider(parser.getConfig().ai.model);
  ConfigParser.resetForTesting();
  for (const [name, value] of Object.entries(choice.vars || {})) saveEnvValue(name, value);
  if (choice.auth && !choice.saveAuth) AuthOption.use(choice.auth);
  if (!choice.provider) return;
  if (choice.apiKey) {
    saveProviderKey(choice.provider, choice.apiKey);
    tag('success').log(`${figureSet.tick} ${PROVIDERS[choice.provider].envKey} stored in ${globalEnvPath()}`);
  }
  if (!configPath) {
    saveGlobalConfig(choice.provider);
    tag('success').log(`${figureSet.tick} Global config written to ${globalConfigPath()}`);
    return;
  }
  if (!isGlobalConfigPath(configPath) || currentProvider === choice.provider) return;
  saveGlobalConfig(choice.provider);
}

/** The words of a login line whose value is a secret, in the forms the --auth option documents: `password: x` and `password x`. */
const SECRET_WORDS = ['password', 'passwd', 'pwd', 'secret', 'token', 'apikey', 'api_key', 'pin', 'otp'];

/**
 * Moves the secret values of a login line into `${env.NAME}` placeholders so the line can be saved to knowledge:
 * `login admin password secret` becomes `login admin password ${env.APP_PASSWORD}`. The names are the placeholders
 * it added; the secrets are the values it moved, to register before anything else.
 */
export function protectLoginSecrets(text: string): { text: string; names: string[]; secrets: string[] } {
  const tokens = text.split(' ').filter(Boolean);
  const out: string[] = [];
  const names: string[] = [];
  const secrets: string[] = [];

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const named = token.endsWith(':');
    let key = token;
    if (named) key = token.slice(0, -1);
    let isKey = SECRET_WORDS.includes(key.toLowerCase());
    if (named) isKey = isSecretName(key);
    const value = tokens[index + 1];
    if (!isKey || !value || value.includes('${env.') || value.endsWith(':')) {
      out.push(token);
      continue;
    }

    const base = `APP_${key.toUpperCase().split('-').join('_')}`;
    let name = base;
    for (let copy = 2; names.includes(name); copy++) name = `${base}_${copy}`;
    out.push(`${token} \${env.${name}}`);
    names.push(name);
    secrets.push(value);
    index++;
  }

  return { text: out.join(' '), names, secrets };
}

export function runInitCommand(options: InitCommandOptions): void {
  const provider = options.provider || 'openrouter';
  const force = options.force ?? false;
  const customPath = options.path;
  const originalCwd = process.cwd();

  if (customPath) {
    const dir = resolve(customPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      log(`Created directory: ${relativeToCwd(dir)}`);
    }
    process.chdir(dir);
    log(`Working in directory: ${relativeToCwd(dir)}`);
  }

  const configName = 'explorbot.config.js';
  const configPath = options.configPath ?? `./${configName}`;

  try {
    let outPath = resolve(configPath);
    if (existsSync(outPath) && statSync(outPath).isDirectory()) {
      outPath = join(outPath, configName);
    } else if (!extname(outPath)) {
      outPath = join(outPath, configName);
    }

    const dir = dirname(outPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      log(`Created directory: ${relativeToCwd(dir)}`);
    }

    if (existsSync(outPath) && !force) {
      log(`Config file already exists: ${relativeToCwd(outPath)}`);
      log('Use --force to overwrite existing file');
      process.exit(1);
    }

    writeFileSync(outPath, defaultConfigTemplate(provider, options.url), 'utf8');
    tag('success').log(`${figureSet.tick} Created config file: ${relativeToCwd(outPath)}`);

    const envKey = PROVIDERS[provider].envKey;
    const envPath = resolve(process.cwd(), '.env');
    let keyFile = globalEnvPath();
    if (options.env) keyFile = relativeToCwd(envPath);
    if (options.env) {
      if (!existsSync(envPath)) {
        writeFileSync(envPath, `${envTemplate(provider)}\n`, 'utf8');
        tag('success').log(`${figureSet.tick} Created env file: ${relativeToCwd(envPath)}`);
      }
      if (ensureGitignored('.', ['.env']).length) tag('success').log(`${figureSet.tick} Added to .gitignore: .env`);
      if (options.apiKey) writeEnvKey(envKey, options.apiKey, envPath);
    }
    if (options.apiKey) {
      if (!options.env) saveProviderKey(provider, options.apiKey);
      tag('success').log(`${figureSet.tick} Stored ${envKey} in ${keyFile}`);
    }
    if (!options.apiKey && !process.env[envKey]) {
      printApiKeySteps(provider, keyFile);
    }
    if (!options.url) {
      tag('warning').log(`Set your application URL in web.url: ${relativeToCwd(outPath)}`);
    }

    const missing = missingModelRoles(provider);
    if (missing.length) {
      tag('warning').log(`No recommended ${missing.join(' and ')} for ${provider} — set the model ids in ${relativeToCwd(outPath)}`);
    }

    if (!existsSync('./output')) {
      mkdirSync('./output', { recursive: true });
      tag('success').log(`${figureSet.tick} Created directory: output`);
    }
    if (ensureGitignored('.', ['output/']).length) tag('success').log(`${figureSet.tick} Added to .gitignore: output/`);
    tag('substep').log(`output/ holds everything explorbot generates; knowledge/ appears with the first ${getCliName()} learn and is meant to be committed`);

    log('');
    log(`${figureSet.star} What's next:`);
    printInitNextSteps({ url: options.url });
  } catch (error) {
    log('Failed to create config file:', error);
    process.exit(1);
  } finally {
    if (process.cwd() !== originalCwd) {
      process.chdir(originalCwd);
    }
  }
}

export function modelLines(provider: string, only?: ModelRole[]): string {
  const recommended = ConfigParser.recommendedModels()[provider] || {};
  const roles: Array<[ModelRole, string]> = [
    ['model', 'fast model with tool calling capabilities'],
    ['visionModel', 'vision model for screenshot analysis'],
    ['agenticModel', 'agentic model for decision making'],
  ];

  let selected = roles;
  if (only) selected = roles.filter(([role]) => only.includes(role));

  const lines = selected.map(([role, comment]) => `    // ${comment}\n    ${role}: '${provider}/${recommended[role] || '<model-id>'}',`);
  if (!only && recommended.decisionModel) lines.push(`    // decision model judging ambiguous outcomes\n    decisionModel: { provider: '${provider}', model: '${recommended.decisionModel}' },`);
  if (!only && recommended.toolChoice) lines.push(`    // the only tool-choice mode these models' providers accept\n    toolChoice: '${recommended.toolChoice}',`);
  return lines.join('\n');
}

function globalConfigTemplate(provider: string): string {
  const { envKey } = PROVIDERS[provider];

  return `// Global Explorbot configuration — used by every directory without its own explorbot.config.js.
// Settings shared by every site. Each site extends them in
// ~/.explorbot/sites/<host>/explorbot.config.js, written on its first run.
// Models are written as 'provider/model-id' so they resolve without a local node_modules.
// The key is read from ${envKey} in ~/.explorbot/.env
// Model ids are snapshotted from the recommendations of this Explorbot version.
// https://testomat.ai/docs/explorbot
const config = {
  ai: {
${modelLines(provider)}
  },

  reporter: {
    // Save a local HTML report after each run.
    html: true,
    // Save a local markdown report after each run.
    markdown: true,
  },
};

export default config;
`;
}

function printInitNextSteps(options: { url?: string; siteCommands?: NextStepCommand[] }): void {
  const cli = getCliName();
  const sections: NextStepSection[] = [
    {
      label: 'Try the demo on a sample app',
      commands: [{ command: `${cli} explore https://todomvc.com/examples/react/dist/` }],
    },
  ];

  if (options.url) {
    sections.push({
      label: 'Explore your app',
      commands: [
        { label: 'Whole site', command: `${cli} explore ${options.url}` },
        { label: 'One page', command: `${cli} explore /dashboard` },
      ],
    });
  }

  if (options.siteCommands) sections.push({ label: 'Explore any site', commands: options.siteCommands });

  sections.push({
    label: 'Log in for one run (kept in memory, never saved)',
    commands: [{ command: `${cli} explore /dashboard --auth 'login: admin@example.com password: secret123'` }],
  });

  sections.push(
    {
      label: 'Run it from VS Code',
      commands: [{ command: 'https://testomat.ai/explorbot' }],
    },
    {
      label: 'Docs',
      commands: [{ command: 'https://testomat.ai/docs/explorbot' }],
    }
  );

  sections.push({
    label: 'Add knowledge (logins, credentials) — created on first use in ./knowledge',
    commands: [{ command: `${cli} learn '*' 'to authorize use these credentials: admin@example.com / secret123'` }],
  });

  printNextSteps(sections);

  tag('substep').log('You can use ${env.LOGIN} and ${env.PASSWORD} to reference environment variables.');
}

function writeEnvKey(key: string, value: string, envPath = globalEnvPath()): void {
  let content = '# AI provider API keys';
  if (existsSync(envPath)) content = readFileSync(envPath, 'utf8').trimEnd();

  const lines = content.split('\n');
  const index = lines.findIndex((line) => line.startsWith(`${key}=`));

  if (index < 0) lines.push(`${key}=${value}`);
  if (index >= 0 && value) lines[index] = `${key}=${value}`;

  writeFileSync(envPath, `${lines.join('\n').trimEnd()}\n`, 'utf8');
  chmodSync(envPath, 0o600);
}

function printApiKeySteps(provider: string, envPath: string): void {
  const { envKey, keyUrl } = PROVIDERS[provider];
  tag('warning').log(`No API key yet — explorbot needs one to connect to ${provider}`);
  tag('substep').log(`1. Create a key at ${keyUrl}`);
  tag('substep').log(`2. Paste it into ${envPath}: ${envKey}=<your-key>`);
}

export interface SetupStep {
  stage: 'provider' | 'url';
  error?: string;
}

export interface SetupChoice {
  provider?: string;
  apiKey?: string;
  url?: string;
  auth?: string;
  saveAuth?: boolean;
  vars?: Record<string, string>;
}

type InitCommandOptions = {
  configPath?: string;
  force?: boolean;
  path?: string;
  global?: boolean;
  provider?: string;
  apiKey?: string;
  url?: string;
  auth?: string;
  env?: boolean;
};
