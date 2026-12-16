export const ALL_CAPABILITIES: EngineCapabilities = {
  screenshots: true,
  coordinateClicks: true,
  screencast: true,
  tracing: true,
  contextRoute: true,
  initScripts: true,
  storageState: true,
  popups: true,
  iframes: true,
  newContext: true,
};

export const MOLI_CAPABILITIES: EngineCapabilities = ALL_CAPABILITIES;

export const LIGHTPANDA_CAPABILITIES: EngineCapabilities = {
  ...ALL_CAPABILITIES,
  screenshots: false,
  coordinateClicks: false,
  screencast: false,
  storageState: false,
  popups: false,
  iframes: false,
};

export interface EngineCapabilities {
  screenshots: boolean;
  coordinateClicks: boolean;
  screencast: boolean;
  tracing: boolean;
  contextRoute: boolean;
  initScripts: boolean;
  storageState: boolean;
  popups: boolean;
  iframes: boolean;
  newContext: boolean;
}
