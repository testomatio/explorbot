import { createInterface } from 'node:readline/promises';
import { PassThrough, Writable, type Readable } from 'node:stream';
import { applySetup } from '../../../src/commands/init-command.ts';
import { providerChoices } from '../../../src/config.ts';
import { globalConfigPath, globalEnvPath } from '../../../src/global-config.ts';
import type { PrimaHelp } from './help.ts';

export interface SetupOptions {
  provider?: string;
  apiKey?: string;
}

/**
 * Stores the provider and its key where every prima on this machine reads them (~/.explorbot). What was not passed
 * is asked for in a terminal; outside one a missing value is an error that names the flag or the env variable.
 */
export async function setupPrima(options: SetupOptions, help: PrimaHelp): Promise<void> {
  const chosen = await choose(options);
  applySetup(chosen);
  console.log(`${help.name} uses ${chosen.provider}: key in ${globalEnvPath()}, models in ${globalConfigPath()}`);
  console.log(`Next: ${help.name} skill --install teaches your coding agent prima, then ${help.name} browser start <url>`);
}

async function choose(options: SetupOptions): Promise<{ provider: string; apiKey?: string }> {
  const choices = providerChoices();
  const ready = choices.find((choice) => choice.hasKey);
  const interactive = process.stdin.isTTY;

  let provider = options.provider || '';
  if (!provider && ready) provider = ready.provider;
  if (!provider && interactive) provider = await ask(`AI provider [${choices[0].provider}]: `, choices[0].provider);
  if (!provider) throw new Error(`Pass --provider (${choices.map((choice) => choice.provider).join(', ')}) or set one of its keys in the environment`);

  const choice = choices.find((item) => item.provider === provider);
  if (!choice?.bundled) throw new Error(`Unknown provider "${provider}". Use one of: ${choices.map((item) => item.provider).join(', ')}`);

  let apiKey = options.apiKey || '';
  if (!apiKey && !choice.hasKey && interactive) apiKey = await ask(`${choice.envKey} (create at ${choice.keyUrl}): `, '', true);
  if (!apiKey && !choice.hasKey) throw new Error(`Pass --api-key, or set ${choice.envKey} (create a key at ${choice.keyUrl})`);

  const chosen: { provider: string; apiKey?: string } = { provider: choice.provider };
  if (apiKey) chosen.apiKey = apiKey;
  return chosen;
}

/** Asks one line in the terminal; a secret answer shows a star per character instead of itself. */
export async function ask(question: string, fallback: string, secret = false, input: Readable = process.stdin, output: Writable = process.stdout): Promise<string> {
  const stars = (chunk: Buffer) => {
    for (const char of chunk.toString()) {
      if (char === '\r' || char === '\n') continue;
      if (char === '\x7f' || char === '\b') {
        output.write('\b \b');
        continue;
      }
      output.write('*');
    }
  };
  let echo: Writable = output;
  if (secret) {
    echo = new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    });
    input.on('data', stars);
  }
  const lines = createInterface({ input, output: echo, terminal: true });
  try {
    output.write(question);
    const answer = (await lines.question('')).trim();
    output.write('\n');
    return answer || fallback;
  } finally {
    if (secret) input.off('data', stars);
    lines.close();
  }
}
