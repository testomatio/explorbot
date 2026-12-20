import { createHash } from 'node:crypto';
import type { Document } from 'scripted-yaml';
import { ActionResult, type NetworkCall } from './action-result.ts';
import type { ExecutedStep } from './action.ts';
import type { ActionEvent, WebPageState } from './state-manager.ts';
import { ariaNamesByRole, countAriaRoles } from './utils/aria.ts';
import { createDebug } from './utils/logger.ts';
import { matchesUrl } from './utils/url-matcher.ts';

const debugLog = createDebug('explorbot:props');

export const STEP_EVENTS: Record<string, string> = {
  click: 'click',
  forceClick: 'click',
  doubleClick: 'doubleClick',
  rightClick: 'rightClick',
  moveCursorTo: 'hover',
  fillField: 'fill',
  appendField: 'fill',
  clearField: 'fill',
  type: 'fill',
  selectOption: 'select',
  checkOption: 'check',
  uncheckOption: 'check',
  dragAndDrop: 'drag',
  attachFile: 'upload',
  pressKey: 'key',
  amOnPage: 'navigate',
};
const NETWORK_EVENTS = ['request', 'response'];
const FILTER_KEYS = ['url', 'status'];
const READ_ONLY_PREFIXES = ['see', 'dontSee', 'grab', 'wait'];

export class PropsChecker {
  private origin: WebPageState | null = null;

  constructor(
    private documents: Document[],
    private replaced: Set<string> = new Set()
  ) {}

  check(event: ActionEvent): PropsCheck {
    const result: PropsCheck = { checked: 0, failures: [], passes: [], pending: [], windows: [] };
    const events = eventsOf(event);
    for (const document of this.documents) {
      try {
        this.checkDocument(document, event, events, result);
      } catch (error) {
        debugLog(`props file could not be checked: ${(error as Error).message}`);
      }
    }
    if (event.before && event.after && event.before.hash !== event.after.hash) this.origin = event.before;
    return result;
  }

  private checkDocument(document: Document, action: ActionEvent, events: PropEvent[], result: PropsCheck): void {
    const before = stateVars(action.before);
    const after = stateVars(action.after);
    const origin = stateVars(this.origin);
    const requests = action.requests.map((request) => ({ method: request.method, url: request.path, status: request.status }));
    const base = { state: after, before, origin, requests };

    const outline = document.resolve({ vars: { ...base, event: events[0] ?? null } }) as PropsFile;
    if (outline.url && !matchesUrl(outline.url, action.before?.url || '')) return;
    const states = outline.states ?? {};

    for (const [index, property] of (outline.properties ?? []).entries()) {
      if (!matchesPlace(property.from, action.before, states)) continue;
      const source: PropSource = { key: propKey(property), file: document.file, scope: outline.url, states };
      if (this.replaced.has(source.key)) continue;
      if (!property.on) {
        this.verify(property, source, action, result);
        continue;
      }
      for (const propEvent of events) {
        if (!matchesOn(property.on, propEvent)) continue;
        const resolved = (document.resolve({ vars: { ...base, event: propEvent } }) as PropsFile).properties?.[index] ?? property;
        if (resolved.within || resolved.during) {
          if (resolved.when === false) continue;
          const resolveAt = (state: WebPageState) => (document.resolve({ vars: { ...base, state: stateVars(state), event: propEvent } }) as PropsFile).properties?.[index] ?? resolved;
          result.windows.push(this.window(resolved, source, action, propEvent, resolveAt));
          continue;
        }
        const missing = missingAfter(resolved.after, action);
        if (missing === null) continue;
        let problem: string | undefined;
        if (missing) problem = `expected ${describeEvent(missing)} after ${describeEvent(propEvent)}, none was sent`;
        this.verify(resolved, source, action, result, propEvent, problem);
      }
    }
  }

  private verify(property: PropDefinition, source: PropSource, action: ActionEvent, result: PropsCheck, propEvent?: PropEvent, missing?: string): void {
    if (property.when === false) return;
    const problems: string[] = [];
    let checks = 0;
    if (missing) {
      checks++;
      problems.push(missing);
    }
    const code = this.codeProblems(property, action.after, source.states);
    if (code) {
      checks++;
      problems.push(...code);
    }
    const outcome: PropOutcome = { key: source.key, file: source.file, scope: source.scope, title: propTitle(property), property: expandStates(property, source.states), event: propEvent, action, problems };
    if (typeof property.when === 'string' || typeof property.then === 'string' || checkLines(property.check).length) {
      result.pending.push(outcome);
      return;
    }
    if (checks === 0) return;
    result.checked++;
    if (problems.length) {
      result.failures.push(propFailure(outcome, problems.join('; ')));
      return;
    }
    result.passes.push(outcome);
  }

  private window(property: PropDefinition, source: PropSource, action: ActionEvent, propEvent: PropEvent, resolveAt: (state: WebPageState) => PropDefinition): PropWindow {
    const origin = this.origin;
    let mode: 'within' | 'during' = 'within';
    if (property.during) mode = 'during';
    return {
      key: source.key,
      file: source.file,
      scope: source.scope,
      title: propTitle(property),
      property: expandStates(property, source.states),
      event: propEvent,
      action,
      problems: [],
      mode,
      ms: durationMs(property.within || property.during || ''),
      check: (state) => this.codeProblems(resolveAt(state), state, source.states, origin),
      afterProblem: (requests) => {
        const missing = missingAfter(property.after, { ...action, requests });
        if (missing === null) return undefined;
        if (!missing) return null;
        return `expected ${describeEvent(missing)} after ${describeEvent(propEvent)}, none was sent`;
      },
    };
  }

  private codeProblems(property: PropDefinition, state: WebPageState | null, states: Record<string, PlaceMatcher>, origin = this.origin): string[] | null {
    const problems: string[] = [];
    let checks = 0;
    if (property.to != null) {
      checks++;
      if (!landsIn(property.to, state, states, origin)) problems.push(`expected to land on ${describePlace(property.to)}, landed on ${describeState(state)}`);
    }
    if (typeof property.check === 'boolean') {
      checks++;
      if (!property.check) problems.push('the formula in "check" is false');
    }
    if (checks === 0) return null;
    return problems;
  }
}

export function propTitle(property: PropDefinition): string {
  if (property.name) return `PROP: ${property.name}`;
  const parts: string[] = [];
  if (property.from !== undefined) parts.push(`From ${describePlace(property.from)}`);
  if (property.on) parts.push(`on ${describeOn(property.on)}`);
  for (const step of [property.after ?? []].flat()) parts.push(`after ${describeOn(step)}`);
  if (property.to !== undefined) parts.push(`goes to ${describePlace(property.to)}`);
  if (typeof property.then === 'string') parts.push(`then ${property.then}`);
  if (property.within) parts.push(`within ${property.within}`);
  if (property.during) parts.push(`during ${property.during}`);
  return `PROP: ${parts.join(', ')}`;
}

export function checkLines(check: unknown): string[] {
  let source = check;
  if (check && typeof check === 'object' && 'js' in check) source = check.js;
  if (typeof source !== 'string') return [];
  return source
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function isReadOnlyCheck(line: string): boolean {
  if (!line.startsWith('I.')) return false;
  const method = line.slice(2, line.indexOf('('));
  return READ_ONLY_PREFIXES.some((prefix) => method.startsWith(prefix));
}

export function propFailure(outcome: PropOutcome, message: string): PropFailure {
  let event: string | undefined;
  if (outcome.event) event = describeEvent(outcome.event);
  return { title: outcome.title, message, event, state: outcome.action.after };
}

export function eventTarget(event: PropEvent | undefined, state: WebPageState | null): string {
  if (!event) return `state:${state?.hash}`;
  if (event.name || event.key) return `${event.type}:${event.name ?? event.key}`;
  return `${event.type}:${[event.method, event.url, event.status].filter((part) => part !== undefined).join(' ')}`;
}

export function describePlace(place: PlaceSpec): string {
  if (typeof place === 'boolean') return 'the expected state';
  return [place]
    .flat()
    .map((entry) => {
      if (typeof entry === 'boolean') return 'the expected state';
      if (typeof entry === 'string') return entry;
      if (entry.dialog === 'any' && Object.keys(entry).length === 1) return 'any dialog';
      if (entry.dialog === 'none' && Object.keys(entry).length === 1) return 'no dialog';
      return Object.entries(entry)
        .map(([key, value]) => `${key} ${value}`)
        .join(' ');
    })
    .join(' or ');
}

export function describeEvent(event: PropEvent | PropTrigger): string {
  if (typeof event === 'string' || !('type' in event)) return describeOn(event as PropTrigger);
  return [event.type, event.method, event.name, event.key, event.url, event.status].filter((part) => part !== undefined).join(' ');
}

function eventsOf(action: ActionEvent): PropEvent[] {
  const events: PropEvent[] = [];
  for (const step of action.steps) {
    const type = step.name ? STEP_EVENTS[step.name] : undefined;
    if (!type || !step.success) continue;
    events.push({ type, name: targetName(step), key: keyName(step) });
  }
  for (const request of action.requests) {
    for (const type of NETWORK_EVENTS) events.push({ ...networkEvent(request), type });
  }
  const from = action.before?.url;
  const to = action.after?.url;
  if (from && to && from !== to && !events.some((event) => event.type === 'navigate')) events.push({ type: 'navigate', url: to });
  return events;
}

function targetName(step: ExecutedStep): string | undefined {
  const target = step.args?.[0];
  if (typeof target === 'string') return target;
  if (!target || typeof target !== 'object') return undefined;
  const locator = target as Record<string, unknown>;
  return String(locator.name ?? locator.text ?? '') || undefined;
}

function keyName(step: ExecutedStep): string | undefined {
  if (step.name !== 'pressKey') return undefined;
  const key = step.args?.[0];
  if (Array.isArray(key)) return key.join('+');
  if (typeof key === 'string') return key;
  return undefined;
}

function matchesOn(on: PropTrigger, event: PropEvent): boolean {
  if (typeof on === 'string') return on === event.type;
  const [type, value] = Object.entries(on).find(([key]) => !FILTER_KEYS.includes(key)) ?? [];
  if (type !== event.type) return false;
  if (on.url !== undefined && !matchesUrl(String(on.url), event.url || '')) return false;
  if (on.status !== undefined && !matchesStatus(on.status, event.status)) return false;
  if (value === undefined || value === null || value === 'any') return true;
  if (NETWORK_EVENTS.includes(type)) return [value].flat().some((method) => String(method).toUpperCase() === event.method?.toUpperCase());
  if (type === 'navigate') return matchesUrl(String(value), event.url || '');
  if (type === 'key') return [value].flat().some((key) => matchesName(String(key), event.key));
  return [value].flat().some((name) => matchesName(String(name), event.name));
}

function matchesName(pattern: string, name: string | undefined): boolean {
  if (!name) return false;
  if (pattern.length > 2 && pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
    const end = pattern.lastIndexOf('/');
    return new RegExp(pattern.slice(1, end), pattern.slice(end + 1)).test(name);
  }
  return pattern.trim().toLowerCase() === name.trim().toLowerCase();
}

function matchesStatus(expected: unknown, status: number | undefined): boolean {
  if (status === undefined) return false;
  return [expected].flat().some((value) => {
    const text = String(value).toLowerCase();
    if (text.endsWith('xx')) return Math.floor(status / 100) === Number(text[0]);
    return Number(text) === status;
  });
}

function missingAfter(after: PropTrigger | PropTrigger[] | undefined, action: ActionEvent): PropTrigger | false | null {
  let position = 0;
  for (const expected of [after ?? []].flat()) {
    const trigger = networkTrigger(expected);
    if (!trigger) {
      if (!afterBrowserEvent(expected, action)) return null;
      continue;
    }
    const candidates = action.requests.slice(position).map((request) => networkEvent(request));
    const found = candidates.findIndex((candidate) => matchesOn(trigger, candidate));
    if (found >= 0) {
      position += found + 1;
      continue;
    }
    const { status, ...anyStatus } = trigger;
    if (status !== undefined && candidates.some((candidate) => matchesOn(anyStatus, candidate))) return null;
    return expected;
  }
  return false;
}

function networkTrigger(expected: PropTrigger): Record<string, unknown> | null {
  if (typeof expected === 'string') {
    if (!NETWORK_EVENTS.includes(expected)) return null;
    return { response: 'any' };
  }
  const { request, response, ...filters } = expected;
  if (request === undefined && response === undefined) return null;
  return { response: request ?? response, ...filters };
}

function afterBrowserEvent(expected: PropTrigger, action: ActionEvent): boolean {
  if (typeof expected === 'string') return expected === 'navigate' && action.before?.url !== action.after?.url;
  if (!('navigate' in expected)) return false;
  return matchesOn(expected, { type: 'navigate', url: action.after?.url });
}

function networkEvent(request: NetworkCall): PropEvent {
  return { type: 'response', method: request.method, url: request.path, status: request.status };
}

function matchesPlace(place: PlaceSpec | undefined, state: WebPageState | null, states: Record<string, PlaceMatcher>): boolean {
  if (place === undefined) return true;
  if (typeof place === 'boolean') return place;
  if (!state) return false;
  return [place].flat().some((entry) => {
    if (typeof entry === 'boolean') return entry;
    if (typeof entry === 'string') return !!states[entry] && matchesState(states[entry], state, true);
    return matchesState(entry, state, false);
  });
}

function landsIn(place: PlaceSpec, state: WebPageState | null, states: Record<string, PlaceMatcher>, origin: WebPageState | null): boolean {
  if (typeof place === 'boolean') return place;
  if (!state) return false;
  return [place].flat().some((entry) => {
    if (entry === 'previous') return !!origin && origin.url === state.url && dialogOf(origin) === dialogOf(state);
    return matchesPlace(entry, state, states);
  });
}

function matchesState(matcher: PlaceMatcher, state: WebPageState, named: boolean): boolean {
  if (matcher.url && !matchesUrl(matcher.url, state.url)) return false;
  if (matcher.title && !matchesName(matcher.title, state.title)) return false;
  if (matcher.heading && !matchesName(matcher.heading, state.h1)) return false;
  const dialog = dialogOf(state);
  if (matcher.dialog === undefined) return !named || !dialog;
  if (matcher.dialog === 'any') return !!dialog;
  if (matcher.dialog === 'none') return !dialog;
  return matchesName(matcher.dialog, dialog || undefined);
}

function dialogOf(state: WebPageState): string | null {
  if (!state.overlay?.isOpen) return null;
  return state.overlay.name || state.overlay.type || 'dialog';
}

function stateVars(state: WebPageState | null): Record<string, unknown> | null {
  if (!state) return null;
  const aria = ActionResult.fromState(state).ariaSnapshot;
  return { url: state.fullUrl || state.url, path: state.url, title: state.title ?? null, heading: state.h1 ?? null, dialog: dialogOf(state), status: state.httpStatus ?? null, count: countAriaRoles(aria), names: ariaNamesByRole(aria) };
}

function describeOn(on: PropTrigger): string {
  if (typeof on === 'string') return on;
  return Object.entries(on)
    .map(([key, value]) => {
      if (FILTER_KEYS.includes(key)) return String(value);
      return `${key} ${value}`;
    })
    .join(' ');
}

function durationMs(duration: string): number {
  if (duration.endsWith('ms')) return Number(duration.slice(0, -2));
  return Number(duration.slice(0, -1)) * 1000;
}

function propKey(property: PropDefinition): string {
  const written = Object.entries(property).filter(([, value]) => typeof value !== 'boolean');
  return createHash('sha1').update(JSON.stringify(written)).digest('hex').slice(0, 8);
}

function expandStates(property: PropDefinition, states: Record<string, PlaceMatcher>): PropDefinition {
  const expand = (place: PlaceSpec | undefined) => {
    if (place === undefined || typeof place === 'boolean') return place;
    return [place].flat().map((entry) => {
      if (typeof entry !== 'string' || !states[entry]) return entry;
      return { dialog: 'none', ...states[entry] };
    });
  };
  return { ...property, from: expand(property.from), to: expand(property.to) };
}

function describeState(state: WebPageState | null): string {
  if (!state) return 'an unknown state';
  const dialog = dialogOf(state);
  if (dialog) return `${state.url} with dialog ${dialog}`;
  return state.url;
}

export type PlaceMatcher = { url?: string; title?: string; heading?: string; dialog?: string };
export type PlaceSpec = string | boolean | PlaceMatcher | Array<string | boolean | PlaceMatcher>;
export type PropTrigger = string | Record<string, unknown>;

interface PropSource {
  key: string;
  file: string;
  scope?: string;
  states: Record<string, PlaceMatcher>;
}

interface PropsFile {
  url?: string;
  states?: Record<string, PlaceMatcher>;
  properties?: PropDefinition[];
}

export interface PropDefinition {
  name?: string;
  from?: PlaceSpec;
  on?: PropTrigger;
  after?: PropTrigger | PropTrigger[];
  when?: string | boolean;
  to?: PlaceSpec;
  then?: string;
  check?: boolean | { js: string };
  within?: string;
  during?: string;
}

export interface PropEvent {
  type: string;
  name?: string;
  key?: string;
  method?: string;
  url?: string;
  status?: number;
}

export interface PropFailure {
  title: string;
  message: string;
  event?: string;
  state: WebPageState | null;
}

export interface PropOutcome {
  key: string;
  file: string;
  scope?: string;
  title: string;
  property: PropDefinition;
  event?: PropEvent;
  action: ActionEvent;
  problems: string[];
}

export interface PropWindow extends PropOutcome {
  mode: 'within' | 'during';
  ms: number;
  check(state: WebPageState): string[] | null;
  afterProblem(requests: NetworkCall[]): string | null | undefined;
}

export interface PropsCheck {
  checked: number;
  failures: PropFailure[];
  passes: PropOutcome[];
  pending: PropOutcome[];
  windows: PropWindow[];
}
