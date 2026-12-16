import type { EngineCapabilities } from './capabilities.ts';
import type { BrowserEngine, EngineConfig, EngineName } from './browser-engine.ts';
import { EngineProcess, engineAlive, freePort } from './engine-process.ts';
import type { CdpEngineSpec } from './cdp-engines.ts';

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
