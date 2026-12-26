import { HTML_FORM_CONTROL_ROLES, inferHtmlRole } from '../../../src/utils/html.ts';
import { generalizeUrl } from '../../../src/utils/url-matcher.ts';
import { COVERAGE_PROBE_OPTIONS, type RawCoverageElement } from './probe.ts';
import type { Box, CoverageElement, CoverageGroup } from './schema.ts';

const ID = '{id}';
const MAX_BOXES = 12;
const WIDGET_TAGS = new Set(['summary', 'details']);

export function pageTemplate(url: string): string {
  const parsed = URL.parse(url, 'http://localhost');
  if (!parsed) return url;
  let path = parsed.pathname;
  if (parsed.hash.startsWith('#/') || parsed.hash.startsWith('#!/')) path += parsed.hash.split('?')[0];
  const template = generalizeUrl(path, () => ID);
  if (template.length > 1 && template.endsWith('/')) return template.slice(0, -1);
  return template;
}

export function queryTemplate(url: string): string {
  const params = [...(URL.parse(url, 'http://localhost')?.searchParams || [])];
  return params
    .map(([name, value]) => `${name}=${generalizeUrl(value, () => ID)}`)
    .sort()
    .join('&');
}

export function stateKey(state: { url: string; h1?: string; region?: string }): string {
  const page = pageTemplate(state.url);
  const parts = [page];
  if (!page.includes(ID)) parts.push(withoutNumbers(state.h1 || ''));
  if (state.region) parts.push(`region ${withoutNumbers(state.region)}`);
  return parts.filter(Boolean).join(' | ');
}

export function toCoverageElement(raw: RawCoverageElement, pageUrl: string): CoverageElement {
  const role = roleOf(raw);
  const element: CoverageElement = { key: '', role, name: raw.name || raw.hint || '', area: withoutNumbers(raw.area) };
  if (!raw.name) element.unnamed = true;
  if (raw.disabled) element.disabled = true;

  let identity = element.name;
  if (!HTML_FORM_CONTROL_ROLES.has(role)) identity = withoutNumbers(identity);

  const target = URL.parse(raw.href || '');
  if (target?.protocol.startsWith('http')) {
    if (target.host !== URL.parse(pageUrl)?.host) element.external = true;
    if (!element.external) element.target = pageTemplate(target.href);
  }
  if (element.target) identity = `${element.target} ${identity}`;
  if (element.target?.includes(ID)) identity = element.target;
  if (raw.row) identity = `row ${raw.row}`;

  element.key = [role, element.area, identity].join('|');
  return element;
}

export function groupElements(rawElements: RawCoverageElement[], pageUrl: string): CoverageGroup[] {
  const groups = new Map<string, CoverageGroup>();
  for (const raw of rawElements) {
    const element = toCoverageElement(raw, pageUrl);
    let group = groups.get(element.key);
    if (!group) {
      group = { ...element, count: 0, boxes: [] };
      groups.set(element.key, group);
    }
    group.count++;
    if (!element.disabled) group.disabled = undefined;
    if (raw.box && group.boxes.length < MAX_BOXES) group.boxes.push(raw.box);
  }
  return [...groups.values()];
}

function roleOf(raw: RawCoverageElement): string {
  if (!raw.role && raw.tag === 'input' && COVERAGE_PROBE_OPTIONS.buttonTypes.includes(raw.type || '')) return 'button';
  if (!raw.role && raw.tag === 'input' && raw.type === 'file') return 'file';
  const attrs: Record<string, string> = { type: raw.type || 'text' };
  if (raw.href) attrs.href = raw.href;
  const role = inferHtmlRole({ tag: raw.tag, role: raw.role, attrs });
  if (WIDGET_TAGS.has(role)) return 'button';
  if (role !== raw.tag || role === 'button') return role;
  return 'clickable';
}

function withoutNumbers(text: string): string {
  return text.replace(/\d+/g, '#');
}
