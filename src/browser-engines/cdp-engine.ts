import type { BrowserEngine, EngineConfig, EngineName } from './browser-engine.ts';
import { type EngineCapabilities, LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from './capabilities.ts';
import { EngineProcess, engineAlive, freePort } from './engine-process.ts';

export class CdpEngine implements BrowserEngine {
  readonly name: EngineName;
  readonly cdp = true;
  readonly owned: boolean;
  readonly capabilities: EngineCapabilities;
  private process: EngineProcess | null = null;

  constructor(
    private spec: CdpEngineSpec,
    private config: EngineConfig
  ) {
    this.name = spec.name;
    this.capabilities = spec.capabilities;
    this.owned = !config.endpoint;
  }

  async resolveEndpoint(): Promise<string | null> {
    if (this.config.endpoint) {
      if (!(await engineAlive(this.config.endpoint))) {
        throw new Error(`No ${this.spec.name} server answers at ${this.config.endpoint}. Start it with "${this.spec.startHint}" or drop the endpoint to let Explorbot start one.`);
      }
      return this.config.endpoint;
    }

    if (!this.process) this.process = await this.startProcess();
    return this.process.endpoint();
  }

  async stop(): Promise<void> {
    await this.process?.stop();
  }

  private async startProcess(): Promise<EngineProcess> {
    const port = await freePort();
    const binary = this.config.binary || process.env[this.spec.binaryEnv] || this.spec.name;
    const command = [binary, 'serve', ...(this.config.args || this.spec.defaultArgs), '--host', '127.0.0.1', '--port', String(port)];
    return new EngineProcess(command, `http://127.0.0.1:${port}`, this.spec.env);
  }
}

const MOLI: CdpEngineSpec = {
  name: 'moli',
  capabilities: MOLI_CAPABILITIES,
  binaryEnv: 'MOLI_PATH',
  defaultArgs: ['--lazy'],
  startHint: 'moli serve --lazy',
};

const LIGHTPANDA: CdpEngineSpec = {
  name: 'lightpanda',
  capabilities: LIGHTPANDA_CAPABILITIES,
  binaryEnv: 'LIGHTPANDA_PATH',
  defaultArgs: [],
  startHint: 'lightpanda serve',
  env: { LIGHTPANDA_DISABLE_TELEMETRY: 'true' },
};

const CDP_ENGINES: Partial<Record<EngineName, CdpEngineSpec>> = { moli: MOLI, lightpanda: LIGHTPANDA };

export function createCdpEngine(name: EngineName, config: EngineConfig): CdpEngine {
  const spec = CDP_ENGINES[name];
  if (!spec) throw new Error(`Unknown engine "${name}". Available: playwright, moli, lightpanda`);
  return new CdpEngine(spec, config);
}

interface CdpEngineSpec {
  name: EngineName;
  capabilities: EngineCapabilities;
  binaryEnv: string;
  defaultArgs: string[];
  startHint: string;
  env?: Record<string, string>;
}
