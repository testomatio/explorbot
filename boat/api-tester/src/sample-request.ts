import { readFileSync } from 'node:fs';
import { extractStatePath } from '../../../src/utils/url-matcher.ts';

const POSTMAN_SCHEMA = 'schema.getpostman.com';
const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;

export function parseBodyInput(raw?: string): SampleRequest[] {
  if (!raw) return [];

  const text = raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw;
  const parsed = parseJson(text);
  if (!isPostmanCollection(parsed)) return [{ body: parsed }];

  const variables = Object.fromEntries((parsed.variable || []).map((variable: any) => [variable.key, variable.value]));
  return postmanItems(parsed.item)
    .filter((item) => typeof item.request?.body?.raw === 'string')
    .map((item) => ({
      method: item.request.method,
      path: requestPath(item.request, variables),
      note: [item.name, item.request.description].filter(Boolean).join(' — ') || undefined,
      body: parseJson(fillVariables(item.request.body.raw, variables)),
    }));
}

export function renderSampleRequests(requests: SampleRequest[]): string {
  const rendered = requests
    .map((request) => {
      let body = request.body;
      if (typeof body !== 'string') body = JSON.stringify(body, null, 2);
      return [request.note, [request.method, request.path].filter(Boolean).join(' '), body].filter(Boolean).join('\n');
    })
    .join('\n\n');

  return `${rendered}

- Send a body as given, changing only the part a scenario is about
- A request for another endpoint shows how to prepare the data; its body is not what is tested here
- A value in {braces} is a variable: replace it with your own value`;
}

function isPostmanCollection(value: any): boolean {
  return typeof value?.info?.schema === 'string' && value.info.schema.includes(POSTMAN_SCHEMA);
}

function postmanItems(items: any[] = []): any[] {
  return items.flatMap((item) => (item.item ? postmanItems(item.item) : [item]));
}

function requestPath(request: any, variables: Record<string, string>): string | undefined {
  if (Array.isArray(request.url?.path)) {
    return `/${request.url.path.map((segment: string) => fillVariables(segment, variables)).join('/')}`;
  }

  let raw = request.url?.raw;
  if (typeof request.url === 'string') raw = request.url;
  if (!raw) return undefined;
  return decodeURIComponent(extractStatePath(fillVariables(raw, variables)));
}

function fillVariables(text: string, variables: Record<string, string>): string {
  return text.replace(VARIABLE, (_match, name: string) => variables[name] || `{${name}}`);
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

interface SampleRequest {
  method?: string;
  path?: string;
  note?: string;
  body: unknown;
}

export type { SampleRequest };
