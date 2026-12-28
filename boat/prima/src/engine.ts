import { spawn } from 'cross-spawn';
import { createHash } from 'node:crypto';
import dedent from 'dedent';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ENGINE_NAMES, type EngineName, sessionEngineName } from '../../../src/browser-engines/browser-engine.ts';
import { engineAlive } from '../../../src/browser-engines/cdp-engine.ts';
import type { ExplorbotConfig } from '../../../src/config.ts';
import { globalDir } from '../../../src/global-config.ts';
import { safeFilename } from '../../../src/utils/strings.ts';

const START_TIMEOUT_MS = 60_000;
const START_POLL_MS = 250;
const STOP_TIMEOUT_MS = 3_000;

export type { EngineName };
export { ENGINE_NAMES };

/** The engine of a run: `--engine`, then `PRIMA_CLI_ENGINE`, then the engine the explorbot command line enabled, then playwright-cli. */
export function engineFrom(options: { engine?: string }): EngineName {
  const name = options.engine || process.env.PRIMA_CLI_ENGINE || sessionEngineName();
  if (!name) return 'playwright';
  if (!ENGINE_NAMES.includes(name as EngineName)) throw new Error(`Unknown engine "${name}". Use one of: ${ENGINE_NAMES.join(', ')}`);
  return name as EngineName;
}

/** The settings of an engine in the explorbot config: where its binary is and how it is served. */
export interface EngineSettings {
  binary?: string;
  args?: string[];
}

/** What a `serve` child needs: the config's binary and args; Moli is served with `--realtime` unless the config says otherwise, because its lazy layout leaves prima's screenshots and video stale. */
export function engineSettingsFrom(config: Pick<ExplorbotConfig, 'engine'> | null, name: EngineName): EngineSettings {
  const settings = config?.engine?.[name];
  const result: EngineSettings = { binary: settings?.binary };
  if (settings?.args) result.args = settings.args;
  else if (name === 'moli') result.args = ['--realtime'];
  return result;
}

/** What a server that outlived its supervisor is told apart by, for the person who has to end it by hand. */
export interface StopResult {
  stopped: boolean;
  endpoint?: string;
  pid?: number;
}

/** Why a server could not be stopped from here, and the command that ends it. */
export function stopHint(name: EngineName, result: StopResult): string {
  let command = `kill ${result.pid}`;
  if (process.platform === 'win32') command = `Stop-Process -Id ${result.pid}`;
  return dedent`
    The ${name} server at ${result.endpoint} (pid ${result.pid}) is still running: its supervisor was stopped unexpectedly, and prima ends no process by its pid.
    End it yourself: ${command}
  `;
}

/**
 * One engine server per working directory and session, kept alive between commands so the page survives
 * from `do` to `check` the way a playwright-cli session does. The server is a detached `engine serve` child
 * of this CLI that reports its endpoint in a state file and ends, engine included, when that file goes away;
 * a server that died is replaced on the next command. Nothing here kills a process by its pid.
 */
export class EngineServer {
  readonly name: EngineName;
  readonly dir: string;

  constructor(name: EngineName, workspaceDir: string, session = 'default') {
    this.name = name;
    const hash = createHash('sha1').update(workspaceDir).digest('hex').slice(0, 8);
    this.dir = path.join(globalDir(), 'engines', safeFilename(`${path.basename(workspaceDir)}-${session}-${hash}-${name}`));
  }

  /**
   * The endpoint to drive: the one given, the server already running, or a server started now. Settings are
   * asked for only when a server has to be started, and a start already in progress is waited for, not repeated.
   */
  async endpoint(endpoint: string | undefined, settings: () => EngineSettings | Promise<EngineSettings> = () => ({})): Promise<string> {
    if (endpoint) {
      if (!(await engineAlive(endpoint))) throw new Error(`No ${this.name} server answers at ${endpoint}. Start one yourself or drop --endpoint to let prima start it.`);
      return endpoint;
    }

    const running = await this.running();
    if (running) return running;

    const owner = await this.claimStart();
    const file = this.stateFile();
    if (owner) {
      rmSync(file, { force: true });
      const child = spawn(process.execPath, [...process.execArgv, ...this.entry(), 'engine', 'serve', this.name, '--state-file', file, ...serveSettings(await settings())], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    }

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const state = this.read();
      if (state?.error) {
        if (owner) rmSync(this.dir, { recursive: true, force: true });
        throw new Error(`${this.name} engine did not start: ${state.error}`);
      }
      if (state?.endpoint && (await engineAlive(state.endpoint))) {
        rmSync(this.startFile(), { force: true });
        return state.endpoint;
      }
      await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
    }
    throw new Error(`${this.name} engine did not report an endpoint within ${START_TIMEOUT_MS / 1000} s`);
  }

  /** Takes the start of this directory's server unless another command took it a moment ago. */
  private async claimStart(): Promise<boolean> {
    mkdirSync(this.dir, { recursive: true });
    const marker = this.startFile();
    if (existsSync(marker) && Date.now() - statSync(marker).mtimeMs < START_TIMEOUT_MS) return false;
    writeFileSync(marker, '', 'utf8');
    await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
    return true;
  }

  /** The endpoint of the server of this directory, or null when there is none or it no longer answers. */
  async running(): Promise<string | null> {
    const state = this.read();
    if (!state?.endpoint) return null;
    if (await engineAlive(state.endpoint)) return state.endpoint;
    rmSync(this.dir, { recursive: true, force: true });
    return null;
  }

  /**
   * Asks the server of this directory to end by removing its state, and waits until it is gone. A server that
   * outlived its supervisor ignores the request; it is reported with its pid instead of being killed.
   */
  async stop(): Promise<StopResult> {
    const state = this.read();
    if (!state?.endpoint) return { stopped: false };
    rmSync(this.dir, { recursive: true, force: true });

    const deadline = Date.now() + STOP_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!(await engineAlive(state.endpoint))) return { stopped: true, endpoint: state.endpoint };
      await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
    }
    return { stopped: false, endpoint: state.endpoint, pid: state.pid };
  }

  /** The script that runs this CLI, with `prima` in front when prima is reached through the explorbot CLI. */
  private entry(): string[] {
    const script = process.argv[1] || '';
    if (path.basename(script).startsWith('explorbot')) return [script, 'prima'];
    return [script];
  }

  private stateFile(): string {
    return path.join(this.dir, 'state.json');
  }

  private startFile(): string {
    return path.join(this.dir, 'starting');
  }

  private read(): EngineState | null {
    const file = this.stateFile();
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as EngineState;
    } catch {
      return null;
    }
  }
}

interface EngineState {
  pid: number;
  endpoint?: string;
  error?: string;
}

function serveSettings(settings: EngineSettings): string[] {
  const args: string[] = [];
  if (settings.binary) args.push('--binary', settings.binary);
  if (settings.args) args.push('--args', JSON.stringify(settings.args));
  return args;
}

/**
 * Runs an engine server until its state file is removed, for an `engine serve` child: starts the engine the way
 * explorbot does, reports the endpoint next to the pid, and stops the engine with itself.
 */
export async function serveEngine(name: EngineName, stateFile: string, settings: EngineSettings = {}): Promise<never> {
  const { createCdpEngine } = await import('../../../src/browser-engines/cdp-engine.ts');
  const engine = createCdpEngine(name, settings);
  const endpoint = await engine.resolveEndpoint().catch((error: Error) => {
    writeFileSync(stateFile, JSON.stringify({ pid: process.pid, error: error.message }), 'utf8');
    return process.exit(1);
  });
  writeFileSync(stateFile, JSON.stringify({ pid: process.pid, endpoint }), 'utf8');

  const finish = () => void engine.stop().then(() => process.exit(0));
  process.once('SIGTERM', finish);
  process.once('SIGINT', finish);
  setInterval(() => {
    if (!existsSync(stateFile)) finish();
  }, START_POLL_MS);
  return new Promise(() => {});
}
