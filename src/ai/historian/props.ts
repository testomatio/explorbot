import { type PlaceMatcher, type PlaceSpec, type PropTrigger, STEP_EVENTS, checkLines, describePlace } from '../../props-checker.ts';
import { type PropRecord, RECORDED_HEADER } from '../../props-tracker.ts';

export const MIN_PASSES = 3;
const DEFAULT_TIMEOUT = 5000;
const NETWORK_EVENTS = ['request', 'response'];
const PROP_PREFIX = 'PROP: ';
const FILTER_KEYS = ['url', 'status'];

const HELPERS =
  "import assert from 'assert'\n\nconst pathOf = (url) => new URL(url || '/', 'http://localhost').pathname\nconst target = (step) => String(step.element?.text ?? step.args?.[0] ?? '').trim()\nconst statusIs = (status, pattern) => {\n  const text = String(pattern).toLowerCase()\n  if (text.endsWith('xx')) return Math.floor(status / 100) === Number(text[0])\n  return Number(text) === status\n}\nconst urlMatches = (pattern, url) => {\n  const path = pathOf(url).replace(/\\/+$/, '').toLowerCase()\n  if (pattern.startsWith('^')) return new RegExp(pattern.slice(1)).test(path)\n  if (pattern.startsWith('~') && pattern.endsWith('~')) return new RegExp(pattern.slice(1, -1)).test(path)\n  let glob = pattern.replace(/\\/+$/, '').toLowerCase()\n  let tail = ''\n  if (glob.endsWith('/*')) {\n    glob = glob.slice(0, -2)\n    tail = '(?:/.*)?'\n  }\n  const escape = (text) => text.replace(/[.+?^${}()|[\\]\\\\]/g, '\\\\$&')\n  const source = glob.split('**').map((part) => part.split('*').map(escape).join('[^/]*')).join('.*')\n  return new RegExp(`^${source}${tail}$`).test(path)\n}";

export function propsCode(source: string, records: Record<string, PropRecord>): string | null {
  const blocks = Object.entries(records)
    .filter(([, record]) => record.passes.length >= MIN_PASSES)
    .map(([key, record]) => propertyCode(source, key, record))
    .filter((block): block is string => !!block);
  if (!blocks.length) return null;
  return `${[HELPERS, ...blocks].join('\n\n')}\n`;
}

function propertyCode(source: string, key: string, record: PropRecord): string | null {
  const property = record.property;
  if (!property) return null;
  if ([property.when, property.to, property.check].some((value) => typeof value === 'boolean')) return null;
  if (typeof property.then === 'string' && !record.assertion) return null;

  const when: string[] = [];
  const checks: string[] = [];
  const dialogs = new Set<string>();
  if (record.scope) when.push(`urlMatches(${JSON.stringify(record.scope)}, step.previousUrl)`);
  if (property.on) {
    const on = onCode(property.on);
    if (!on) return null;
    when.push(...on.when);
    checks.push(...on.checks);
  }
  if (typeof property.when === 'string') {
    const targets = recordedTargets(record.yes);
    if (!targets) return null;
    when.push(`${JSON.stringify(targets)}.includes(target(step))`);
  }
  let hasBefore = false;
  if (property.from !== undefined) {
    const from = placeCode(property.from, 'step.previousUrl', 'before', dialogs);
    if (!from) return null;
    hasBefore = true;
    checks.push(`if (!(${from})) return`);
  }
  const after = afterCode(property.after);
  if (after === null) return null;
  checks.push(...after);
  if (property.to != null) {
    const landing = placeCode(property.to, 'url', 'landed', dialogs);
    if (!landing) return null;
    checks.push('const url = pathOf(await I.grabCurrentUrl())');
    checks.push(`const landed = ${countsCode(dialogs)}`);
    checks.push(`assert.ok(${landing}, \`expected to land on ${escapeTemplate(describePlace(property.to))}, landed on \${url}\`)`);
  }
  if (record.assertion) checks.push(record.assertion);
  checks.push(...checkLines(property.check));

  const chain = [`Property(${JSON.stringify(record.title.slice(PROP_PREFIX.length))})`];
  if (when.length) chain.push(`  .when((step) => ${when.join(' && ')})`);
  if (hasBefore) chain.push(`  .before(async ({ I }) => (${countsCode(dialogs)}))`);
  if (after.length) chain.push('  .async()', `  .timeout(${duration(property.within)})`);
  chain.push('  .check(async ({ I, step, before }) => {', ...checks.map((line) => `    ${line}`), '  })');
  return [`${RECORDED_HEADER}${source} · source ${key} · ${record.passes.length} passes`, ...chain].join('\n');
}

function onCode(on: PropTrigger): { when: string[]; checks: string[] } | null {
  if (typeof on === 'string') return eventCode(on, undefined, {});
  const entry = Object.entries(on).find(([key]) => !FILTER_KEYS.includes(key));
  if (!entry) return null;
  return eventCode(entry[0], entry[1], on);
}

function eventCode(type: string, value: unknown, filters: Record<string, unknown>): { when: string[]; checks: string[] } | null {
  const names = Object.entries(STEP_EVENTS)
    .filter(([, event]) => event === type)
    .map(([name]) => name);
  if (NETWORK_EVENTS.includes(type)) {
    const conditions: string[] = [];
    if (value !== undefined && value !== null && value !== 'any') conditions.push(`${JSON.stringify([value].flat().map((method) => String(method).toUpperCase()))}.includes(r.method)`);
    if (filters.url !== undefined) conditions.push(`urlMatches(${JSON.stringify(String(filters.url))}, r.path)`);
    if (filters.status !== undefined) conditions.push(`statusIs(r.status, ${JSON.stringify(String(filters.status))})`);
    return { when: [], checks: [`if (!step.responses.some((r) => ${conditions.join(' && ') || 'true'})) return`] };
  }
  if (type === 'navigate') {
    const checks = ['if (pathOf(step.url) === pathOf(step.previousUrl)) return'];
    if (value === undefined || value === null) return { when: [], checks };
    return { when: [], checks: [...checks, `if (!urlMatches(${JSON.stringify(String(value))}, step.url)) return`] };
  }
  if (!names.length) return null;
  const when = [`${JSON.stringify(names)}.includes(step.name)`];
  if (value === undefined || value === null || value === 'any') return { when, checks: [] };
  const matches = [value].flat().map((name) => nameCode(String(name)));
  return { when: [...when, `(${matches.join(' || ')})`], checks: [] };
}

function nameCode(pattern: string): string {
  if (pattern.length > 2 && pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
    const end = pattern.lastIndexOf('/');
    return `${new RegExp(pattern.slice(1, end), pattern.slice(end + 1))}.test(target(step))`;
  }
  return `target(step).toLowerCase() === ${JSON.stringify(pattern.trim().toLowerCase())}`;
}

function recordedTargets(yes: string[]): string[] | null {
  const targets: string[] = [];
  for (const entry of yes) {
    const separator = entry.indexOf(':');
    const type = entry.slice(0, separator);
    if (!Object.values(STEP_EVENTS).includes(type)) return null;
    targets.push(entry.slice(separator + 1));
  }
  if (!targets.length) return null;
  return targets;
}

function placeCode(place: PlaceSpec, urlExpression: string, counts: string, dialogs: Set<string>): string | null {
  if (typeof place === 'boolean') return null;
  const options: string[] = [];
  for (const entry of [place].flat()) {
    if (typeof entry !== 'object') return null;
    const code = matcherCode(entry, urlExpression, counts, dialogs);
    if (!code) return null;
    options.push(code);
  }
  return options.join(' || ');
}

function matcherCode(matcher: PlaceMatcher, urlExpression: string, counts: string, dialogs: Set<string>): string | null {
  if (matcher.title || matcher.heading) return null;
  const parts: string[] = [];
  if (matcher.url) parts.push(`urlMatches(${JSON.stringify(matcher.url)}, ${urlExpression})`);
  if (matcher.dialog === 'none') parts.push(`${counts}.dialogs === 0`);
  if (matcher.dialog === 'any') parts.push(`${counts}.dialogs > 0`);
  if (matcher.dialog && !['none', 'any'].includes(matcher.dialog)) {
    if (matcher.dialog.startsWith('/')) return null;
    dialogs.add(matcher.dialog);
    parts.push(`${counts}[${JSON.stringify(matcher.dialog)}] > 0`);
  }
  if (!parts.length) return 'true';
  return `(${parts.join(' && ')})`;
}

function countsCode(dialogs: Set<string>): string {
  const entries = ["dialogs: await I.grabNumberOfVisibleElements({ role: 'dialog' })"];
  for (const name of dialogs) entries.push(`${JSON.stringify(name)}: await I.grabNumberOfVisibleElements({ role: 'dialog', name: ${JSON.stringify(name)} })`);
  return `{ ${entries.join(', ')} }`;
}

function afterCode(after: PropTrigger | PropTrigger[] | undefined): string[] | null {
  const lines: string[] = [];
  for (const [index, expected] of [after ?? []].flat().entries()) {
    if (typeof expected === 'string') return null;
    const { request, response, url, status } = expected;
    const method = request ?? response;
    if (method === undefined) return null;
    const match: Record<string, string> = {};
    if (method !== 'any') match.method = String(method).toUpperCase();
    if (url !== undefined) {
      if (String(url).startsWith('^') || String(url).startsWith('~')) return null;
      match.path = String(url);
    }
    lines.push(`const response${index} = await step.waitForResponse(${JSON.stringify(match)})`);
    if (status !== undefined) lines.push(`if (!statusIs(response${index}.status, ${JSON.stringify(String(status))})) return`);
  }
  return lines;
}

function duration(within: string | undefined): number {
  if (!within) return DEFAULT_TIMEOUT;
  if (within.endsWith('ms')) return Number(within.slice(0, -2));
  return Number(within.slice(0, -1)) * 1000;
}

function escapeTemplate(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('`', '\\`').replaceAll('${', '\\${');
}
