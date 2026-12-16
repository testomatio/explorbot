import { ALL_CAPABILITIES, type EngineCapabilities } from './capabilities.ts';
import type { BrowserEngine, EngineConfig, EngineName } from './browser-engine.ts';
import { EngineProcess, engineAlive, freePort } from './engine-process.ts';

export const MOLI_CAPABILITIES: EngineCapabilities = ALL_CAPABILITIES;
const DEFAULT_ARGS = ['--lazy'];

export class MoliEngine implements BrowserEngine {
  readonly name: EngineName = 'moli';
  readonly cdp = true;
  readonly owned: boolean;
  readonly capabilities = MOLI_CAPABILITIES;
  private process: EngineProcess | null = null;

  constructor(private config: EngineConfig) {
    this.owned = !config.endpoint;
  }

  async resolveEndpoint(): Promise<string | null> {
    if (this.config.endpoint) {
      if (!(await engineAlive(this.config.endpoint))) {
        throw new Error(`No Moli server answers at ${this.config.endpoint}. Start it with "moli serve --lazy" or drop the endpoint to let Explorbot start one.`);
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
    const binary = this.config.binary || process.env.MOLI_PATH || 'moli';
    const command = [binary, 'serve', ...(this.config.args || DEFAULT_ARGS), '--host', '127.0.0.1', '--port', String(port)];
    return new EngineProcess(command, `http://127.0.0.1:${port}`);
  }
}
