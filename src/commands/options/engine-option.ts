import { ENGINE_NAMES, enableEngineForSession, type EngineName } from '../../browser-engines/browser-engine.js';
import { BaseOption } from './base-option.js';

export class EngineOption extends BaseOption {
  flags = '--engine <name>';
  description = `Browser engine to drive: ${ENGINE_NAMES.join(', ')}. Defaults to defaultEngine from the config, or playwright`;

  protected apply(options: Record<string, any>): void {
    if (!options.engine) return;
    const name = String(options.engine);
    if (!ENGINE_NAMES.includes(name as EngineName)) throw new Error(`Unknown engine "${name}". Available: ${ENGINE_NAMES.join(', ')}`);
    enableEngineForSession({ name: name as EngineName });
  }
}

export class EngineEndpointOption extends BaseOption {
  flags = '--engine-endpoint <url>';
  description = 'Attach to a running browser engine over CDP (e.g. http://127.0.0.1:9222) instead of starting one. Applies to --engine moli';

  protected apply(options: Record<string, any>): void {
    if (!options.engineEndpoint) return;
    enableEngineForSession({ endpoint: String(options.engineEndpoint) });
  }
}
