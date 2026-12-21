import { readFileSync } from 'node:fs';
import { extractStatePath } from '../../../src/utils/url-matcher.ts';

const POSTMAN_SCHEMA = 'schema.getpostman.com';
const VARIABLE = /\{\{\s*([\w.-]+)\s*\}\}/g;
const RULES = `- Send a body as given, changing only the part a scenario is about
- A request for another endpoint shows how to prepare the data; its body is not what is tested here
- A value in {braces} is a variable: replace it with your own value`;

export class SampleRequests {
  static parse(raw?: string): SampleRequests {
    if (!raw) return new SampleRequests([]);

    const text = raw.startsWith('@') ? readFileSync(raw.slice(1), 'utf8') : raw;
    const parsed = parseJson(text);
    if (!isPostmanCollection(parsed)) return new SampleRequests([{ body: parsed }]);

    const variables = Object.fromEntries((parsed.variable || []).map((variable: any) => [variable.key, variable.value]));
    const requests = postmanItems(parsed.item)
      .filter((item) => typeof item.request?.body?.raw === 'string')
      .map((item) => ({
        method: item.request.method,
        path: requestPath(item.request, variables),
        note: [item.name, item.request.description].filter(Boolean).join(' — ') || undefined,
        body: parseJson(fillVariables(item.request.body.raw, variables)),
      }));
    return new SampleRequests(requests);
  }

  private readonly items: SampleRequest[];

  constructor(requests: SampleRequest[]) {
    this.items = requests;
  }

  get length(): number {
    return this.items.length;
  }

  get requests(): readonly SampleRequest[] {
    return this.items;
  }

  rebase(resolvePath: (path: string) => string): void {
    for (const request of this.items) {
      if (request.path) request.path = resolvePath(request.path);
    }
  }

  render(): string {
    const rendered = this.items
      .map((request) => {
        let body = request.body;
        if (typeof body !== 'string') body = JSON.stringify(body, null, 2);
        return [request.note, [request.method, request.path].filter(Boolean).join(' '), body].filter(Boolean).join('\n');
      })
      .join('\n\n');

    return `${rendered}\n\n${RULES}`;
  }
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
