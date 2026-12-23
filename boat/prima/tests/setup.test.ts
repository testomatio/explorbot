import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable, type Writable } from 'node:stream';
import { ConfigParser } from '../../../src/config.ts';
import { globalConfigPath, globalDir, globalEnvPath } from '../../../src/global-config.ts';
import { PrimaHelp } from '../src/help.ts';
import { ask, setupPrima } from '../src/setup.ts';

const help = new PrimaHelp('prima-cli');
let home = '';
let homedir: ReturnType<typeof spyOn>;
let originalIsTTY: boolean | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'prima-setup-'));
  homedir = spyOn(os, 'homedir').mockReturnValue(home);
  if (!globalDir().startsWith(home)) throw new Error('global dir is not isolated, refusing to write');
  originalIsTTY = process.stdin.isTTY;
  Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
  for (const key of Object.keys(process.env)) {
    if (key.endsWith('_API_KEY') || key.endsWith('_API_TOKEN')) delete process.env[key];
  }
  ConfigParser.resetForTesting();
});

afterEach(() => {
  Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
  homedir.mockRestore();
  rmSync(home, { recursive: true, force: true });
  ConfigParser.resetForTesting();
});

describe('prima setup', () => {
  it('stores the provider and key for the whole machine from the flags', async () => {
    const printed: string[] = [];
    const spy = spyOn(console, 'log').mockImplementation((line: string) => printed.push(line));
    try {
      await setupPrima({ provider: 'groq', apiKey: 'gsk-test' }, help);
    } finally {
      spy.mockRestore();
    }

    expect(readFileSync(globalEnvPath(), 'utf8')).toContain('GROQ_API_KEY=gsk-test');
    expect(readFileSync(globalConfigPath(), 'utf8')).toContain("model: 'groq/");
    expect(printed.join('\n')).toContain('prima-cli uses groq');
    expect(printed.join('\n')).toContain('prima-cli skill --install');
  });

  it('needs no key when the provider already has one in the environment', async () => {
    process.env.GROQ_API_KEY = 'gsk-from-env';

    await setupPrima({ provider: 'groq' }, help);

    expect(existsSync(globalEnvPath())).toBe(false);
    expect(readFileSync(globalConfigPath(), 'utf8')).toContain("model: 'groq/");
  });

  it('picks the provider whose key is set when none is named', async () => {
    process.env.MISTRAL_API_KEY = 'mistral-key';

    await setupPrima({}, help);

    expect(readFileSync(globalConfigPath(), 'utf8')).toContain("model: 'mistral/");
  });

  it('names the flag to pass outside a terminal instead of hanging on a question', async () => {
    await expect(setupPrima({ provider: 'groq' }, help)).rejects.toThrow('Pass --api-key, or set GROQ_API_KEY');
    await expect(setupPrima({}, help)).rejects.toThrow('Pass --provider');
    expect(existsSync(globalConfigPath())).toBe(false);
  });

  it('refuses a provider that is not bundled', async () => {
    await expect(setupPrima({ provider: 'nope', apiKey: 'k' }, help)).rejects.toThrow('Unknown provider "nope"');
  });
});

describe('ask', () => {
  it('echoes an ordinary answer and keeps a secret one off the screen', async () => {
    const typed = new PassThrough();
    const screen = new PassThrough();
    let shown = '';
    screen.on('data', (chunk) => (shown += chunk));
    const answer = ask('API key: ', '', true, typed as unknown as Readable, screen as unknown as Writable);
    typed.write('sk-secret-value\r');
    expect(await answer).toBe('sk-secret-value');

    const plainTyped = new PassThrough();
    const plainScreen = new PassThrough();
    let plainShown = '';
    plainScreen.on('data', (chunk) => (plainShown += chunk));
    const plain = ask('Provider [groq]: ', 'groq', false, plainTyped as unknown as Readable, plainScreen as unknown as Writable);
    plainTyped.write('mistral\r');
    expect(await plain).toBe('mistral');

    expect(shown).not.toContain('sk-secret-value');
    expect(shown).toContain('***************');
    expect(plainShown).toContain('mistral');
  });

  it('falls back to the default on an empty answer', async () => {
    const typed = new PassThrough();
    const answer = ask('Provider [groq]: ', 'groq', false, typed as unknown as Readable, new PassThrough() as unknown as Writable);
    typed.write('\r');
    expect(await answer).toBe('groq');
  });
});

describe('PrimaHelp.notConfigured', () => {
  it('names the setup command and the env alternative', () => {
    const text = help.notConfigured();

    expect(text).toContain('prima-cli is not configured');
    expect(text).toContain('prima-cli setup --provider <provider> --api-key <key>');
    expect(text).toContain('EXPLORBOT_AI_PROVIDER=openrouter');
    expect(help.bare()).toContain('prima-cli setup');
  });
});
