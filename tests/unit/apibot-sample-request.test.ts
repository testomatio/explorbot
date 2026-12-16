import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SampleRequests } from '../../boat/api-tester/src/sample-request.ts';

const collection = {
  info: { schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [
    { key: 'baseUrl', value: 'https://api.example.test' },
    { key: 'project', value: 'acme' },
    { key: 'token', value: '' },
  ],
  item: [
    {
      name: 'Setup',
      item: [
        {
          name: 'Create suite',
          request: {
            method: 'POST',
            url: { raw: '{{baseUrl}}/api/v2/{{project}}/suites', path: ['api', 'v2', '{{project}}', 'suites'] },
            body: { mode: 'raw', raw: '{"title": "{{project}} main"}' },
          },
        },
      ],
    },
    {
      name: 'Update run',
      request: {
        method: 'PUT',
        description: 'A run that already has a test rejects the suite',
        url: { raw: '{{baseUrl}}/api/v2/{{project}}/testruns/{{id}}', path: ['api', 'v2', '{{project}}', 'testruns', '{{id}}'] },
        body: { mode: 'raw', raw: '{"suite_id": "{{suiteId}}"}' },
      },
    },
    { name: 'List runs', request: { method: 'GET', url: { raw: '{{baseUrl}}/api/v2/{{project}}/testruns', path: ['api', 'v2', '{{project}}', 'testruns'] } } },
  ],
};

const fromCollection = [
  { method: 'POST', path: '/api/v2/acme/suites', note: 'Create suite', body: { title: 'acme main' } },
  { method: 'PUT', path: '/api/v2/acme/testruns/{id}', note: 'Update run — A run that already has a test rejects the suite', body: { suite_id: '{suiteId}' } },
];

describe('SampleRequests.parse', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'apibot-body-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes inline JSON as the body to test', () => {
    expect(SampleRequests.parse('{"name": "John"}').requests).toEqual([{ body: { name: 'John' } }]);
    expect(SampleRequests.parse('not json').requests).toEqual([{ body: 'not json' }]);
    expect(SampleRequests.parse().requests).toEqual([]);
  });

  it('reads the body from a file', () => {
    writeFileSync(join(dir, 'user.json'), '{"name": "John"}', 'utf8');

    expect(SampleRequests.parse(`@${join(dir, 'user.json')}`).requests).toEqual([{ body: { name: 'John' } }]);
  });

  it('reads every request with a body from a Postman collection', () => {
    expect(SampleRequests.parse(JSON.stringify(collection)).requests).toEqual(fromCollection);
  });

  it('reads a request that has only a raw URL', () => {
    const request = { info: collection.info, item: [{ request: { method: 'PATCH', url: { raw: 'https://api.example.test/api/v2/acme/testruns/{{id}}' }, body: { raw: '{"status": "failed"}' } } }] };

    expect(SampleRequests.parse(JSON.stringify(request)).requests).toEqual([{ method: 'PATCH', path: '/api/v2/acme/testruns/{id}', body: { status: 'failed' } }]);
  });

  it('reads a Postman collection from a file', () => {
    writeFileSync(join(dir, 'runs.postman_collection.json'), JSON.stringify(collection), 'utf8');

    expect(SampleRequests.parse(`@${join(dir, 'runs.postman_collection.json')}`).requests).toEqual(fromCollection);
  });
});

describe('SampleRequests', () => {
  it('shows the note, the method, the path and the body of each request, then the rules', () => {
    const rendered = new SampleRequests(fromCollection).render();

    expect(rendered).toContain('Create suite\nPOST /api/v2/acme/suites\n{\n  "title": "acme main"\n}');
    expect(rendered).toContain('Update run — A run that already has a test rejects the suite\nPUT /api/v2/acme/testruns/{id}\n{\n  "suite_id": "{suiteId}"\n}');
    expect(rendered).toContain('A value in {braces} is a variable');
  });

  it('rewrites each request path through the resolver it is given, leaving the rest as is', () => {
    const requests = new SampleRequests(fromCollection);
    const resolve = (path: string) => path.replace('/api/v2/acme', '');

    requests.rebase(resolve);

    expect(requests.requests.map((request) => request.path)).toEqual(['/suites', '/testruns/{id}']);
    expect(requests.length).toBe(2);
  });
});
