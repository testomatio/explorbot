import type { ExplorbotConfig } from '../config.ts';
import { ALL_CAPABILITIES, type EngineCapabilities } from './capabilities.ts';
import { createCdpEngine } from './cdp-engine.ts';
import { PlaywrightEngine } from './playwright-engine.ts';

export { ALL_CAPABILITIES };
export type { EngineCapabilities };

export type EngineName = 'playwright' | 'moli' | 'lightpanda';

export const ENGINE_NAMES: EngineName[] = ['playwright', 'moli', 'lightpanda'];

let sessionEngine: SessionEngine = {};

export function enableEngineForSession(engine: SessionEngine): void {
  sessionEngine = { ...sessionEngine, ...engine };
}

export function createBrowserEngine(config: ExplorbotConfig, instance?: string): BrowserEngine {
  const name = sessionEngine.name || config.engine?.name || 'playwright';
  if (name === 'playwright') return new PlaywrightEngine(instance);

  const endpoint = sessionEngine.endpoint || config.engine?.endpoint;
  const browser = config.playwright?.browser;
  if (browser && browser !== 'chromium') {
    throw new Error(`The ${name} engine drives Chromium only, but playwright.browser is "${browser}". Remove playwright.browser or set it to "chromium".`);
  }
  return createCdpEngine(name, { ...config.engine, name, endpoint });
}

export interface BrowserEngine {
  readonly name: EngineName;
  readonly cdp: boolean;
  readonly owned: boolean;
  readonly capabilities: EngineCapabilities;
  resolveEndpoint(): Promise<string | null>;
  stop(): Promise<void>;
}

export interface EngineConfig {
  name: EngineName;
  endpoint?: string;
  binary?: string;
  args?: string[];
}

interface SessionEngine {
  name?: EngineName;
  endpoint?: string;
}
