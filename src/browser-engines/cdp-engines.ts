import { type EngineCapabilities, LIGHTPANDA_CAPABILITIES, MOLI_CAPABILITIES } from './capabilities.ts';
import { CdpEngine } from './cdp-engine.ts';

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

export const CDP_ENGINES: Partial<Record<EngineName, CdpEngineSpec>> = { moli: MOLI, lightpanda: LIGHTPANDA };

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
