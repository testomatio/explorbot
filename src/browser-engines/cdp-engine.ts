import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { type EngineCapabilities, LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from './capabilities.ts';
import type { BrowserContext, Page } from 'playwright';
import { type BrowserEngine, type EngineName, type EngineOptions, type TabListener } from './browser-engine.ts';
import { watchPopups } from './popups.ts';

const START_TIMEOUT_MS = 20_000;
const nodeRequire = createRequire(import.meta.url);

export class CdpEngine implements BrowserEngine {
  readonly name: EngineName;
  readonly cdp = true;
  readonly owned: boolean;
  readonly capabilities: EngineCapabilities;
  private server: CdpServer | null = null;

  constructor(
    private spec: CdpEngineSpec,
    private options: EngineOptions
  ) {
    this.name = spec.name;
    this.capabilities = spec.capabilities;
    this.owned = !this.options.endpoint;
  }

  async resolveEndpoint(): Promise<string | null> {
    if (this.options.endpoint) {
      if (!(await engineAlive(this.options.endpoint))) {
        throw new Error(`No ${this.spec.name} server answers at ${this.options.endpoint}. Start it with "${this.spec.startHint}" or drop the endpoint to let Explorbot start one.`);
      }
      return this.options.endpoint;
    }

    this.server ||= new CdpServer(this.spec, this.options);
    return this.server.endpoint();
  }

  async serveDetached(extraArgs: string[][]): Promise<DetachedServer> {
    if (this.owned) return new CdpServer(this.spec, this.options).startDetached(extraArgs);
    return { endpoint: (await this.resolveEndpoint())! };
  }

  async stop(): Promise<void> {
    await this.server?.stop();
    this.server = null;
  }

  watchPopups(context: BrowserContext, page: Page, onTab: TabListener): void {
    watchPopups(this.capabilities, context, page, onTab);
  }
}

const MOLI: CdpEngineSpec = {
  name: 'moli',
  helper: 'Moli',
  capabilities: MOLI_CAPABILITIES,
  binaryEnv: 'MOLI_PATH',
  defaultArgs: ['--realtime'],
  startHint: 'moli serve --realtime',
};

const LIGHTPANDA: CdpEngineSpec = {
  name: 'lightpanda',
  helper: 'Lightpanda',
  capabilities: LIGHTPANDA_CAPABILITIES,
  binaryEnv: 'LIGHTPANDA_PATH',
  defaultArgs: [],
  startHint: 'lightpanda serve',
};

const CDP_ENGINES: Partial<Record<EngineName, CdpEngineSpec>> = { moli: MOLI, lightpanda: LIGHTPANDA };

export function createCdpEngine(name: EngineName, options: EngineOptions): CdpEngine {
  const spec = CDP_ENGINES[name];
  if (!spec) throw new Error(`Unknown engine "${name}". Available: playwright, moli, lightpanda`);
  return new CdpEngine(spec, options);
}

class CdpServer {
  private helper: any = null;

  constructor(
    private spec: CdpEngineSpec,
    private options: EngineOptions
  ) {}

  async endpoint(): Promise<string> {
    if (!this.helper || this.hasExited()) await this.start();
    return this.helper.options.endpoint;
  }

  async stop(): Promise<void> {
    if (!this.helper) return;
    const helper = this.helper;
    this.helper = null;
    await helper._finishTest();
  }

  async startDetached(extraArgs: string[][]): Promise<DetachedServer> {
    const helper = this.createHelper();
    const port = await helper._findFreePort();
    const args = this.options.args || this.spec.defaultArgs;
    const added = extraArgs.filter(([flag]) => !args.includes(flag)).flat();
    helper.binaryPath = helper._resolveBinary();
    helper.options.port = port;

    const child = spawn(helper.binaryPath, ['serve', ...args, ...added, '--host', '127.0.0.1', '--port', String(port)], { detached: true, stdio: 'ignore' });
    child.once('error', (error) => {
      helper.serverError = error;
    });
    child.once('exit', (code) => {
      helper.serverError ||= new Error(`it exited with code ${code}`);
    });
    child.unref();

    await helper._waitForServer().catch((error: Error) => {
      child.kill('SIGKILL');
      throw error;
    });
    return { endpoint: `http://127.0.0.1:${port}`, pid: child.pid };
  }

  private createHelper(): any {
    const Helper = nodeRequire(`codeceptjs/lib/helper/${this.spec.helper}`).default;
    const helper = new Helper({ binaryPath: this.options.binary, serverStartTimeout: START_TIMEOUT_MS });
    if (helper._resolveBinary()) return helper;
    throw new Error(`No ${this.spec.name} binary found. Set ${this.spec.binaryEnv} or engine.binary, or start it yourself with "${this.spec.startHint}" and pass --engine-endpoint.`);
  }

  private async start(): Promise<void> {
    const helper = this.createHelper();
    const args = this.options.args || this.spec.defaultArgs;
    helper.server = { ...helper.server, args: (port: number) => ['serve', ...args, '--host', '127.0.0.1', '--port', String(port)] };
    this.helper = helper;
    await helper._resolveSelfManaged().catch(async (error: Error) => {
      await this.stop();
      throw error;
    });
    process.once('exit', () => helper.serverProcess?.kill());
  }

  private hasExited(): boolean {
    const child = this.helper?.serverProcess;
    if (!child) return false;
    return child.exitCode !== null || child.signalCode !== null;
  }
}

interface CdpEngineSpec {
  name: EngineName;
  helper: string;
  capabilities: EngineCapabilities;
  binaryEnv: string;
  defaultArgs: string[];
  startHint: string;
}

export interface DetachedServer {
  endpoint: string;
  pid?: number;
}

export async function engineAlive(endpoint: string): Promise<boolean> {
  const url = URL.parse(endpoint);
  if (!url) return false;
  url.pathname = '/json/version';
  url.search = '';
  const response = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null);
  if (!response) return false;
  return response.ok;
}
