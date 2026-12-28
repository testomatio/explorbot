import type { BrowserContext, Page } from 'playwright';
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

/** The engine a command line enabled for this process, if any. */
export function sessionEngineName(): EngineName | undefined {
  return sessionEngine.name;
}

export function createBrowserEngine(config: ExplorbotConfig, instance?: string): BrowserEngine {
  const name = sessionEngine.name || config.defaultEngine || 'playwright';
  if (name === 'playwright') return new PlaywrightEngine(instance);

  const browser = config.playwright?.browser;
  if (browser && browser !== 'chromium') {
    throw new Error(`The ${name} engine drives Chromium only, but playwright.browser is "${browser}". Remove playwright.browser or set it to "chromium".`);
  }
  return createCdpEngine(name, { ...config.engine?.[name], endpoint: sessionEngine.endpoint || config.engine?.[name]?.endpoint });
}

export function validateEngineConfig(config: Pick<ExplorbotConfig, 'engine' | 'defaultEngine'>): void {
  for (const key of Object.keys(config.engine || {})) {
    if (!ENGINE_NAMES.includes(key as EngineName)) throw new Error(`Unknown engine "${key}" in the engine config. Available: ${ENGINE_NAMES.join(', ')}`);
  }

  const name = config.defaultEngine;
  if (name && !ENGINE_NAMES.includes(name)) throw new Error(`Unknown defaultEngine "${name}". Available: ${ENGINE_NAMES.join(', ')}`);
}

export interface BrowserEngine {
  readonly name: EngineName;
  readonly cdp: boolean;
  readonly owned: boolean;
  readonly capabilities: EngineCapabilities;
  resolveEndpoint(): Promise<string | null>;
  stop(): Promise<void>;
  watchPopups(context: BrowserContext, page: Page, onTab: TabListener): void;
}

export type EngineConfig = Partial<Record<EngineName, EngineOptions>>;

export interface EngineOptions {
  endpoint?: string;
  binary?: string;
  args?: string[];
}

export interface Tab {
  url: string;
  title: string;
}

export type TabListener = (tab: Tab, error?: Error) => void;

interface SessionEngine {
  name?: EngineName;
  endpoint?: string;
}
