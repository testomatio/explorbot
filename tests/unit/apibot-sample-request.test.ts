import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBodyInput, renderSampleRequests } from '../../boat/api-tester/src/sample-request.ts';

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

describe('parseBodyInput', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'apibot-body-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes inline JSON as the body to test', () => {
    expect(parseBodyInput('{"name": "John"}')).toEqual([{ body: { name: 'John' } }]);
    expect(parseBodyInput('not json')).toEqual([{ body: 'not json' }]);
    expect(parseBodyInput()).toEqual([]);
  });

  it('reads the body from a file', () => {
    writeFileSync(join(dir, 'user.json'), '{"name": "John"}', 'utf8');

    expect(parseBodyInput(`@${join(dir, 'user.json')}`)).toEqual([{ body: { name: 'John' } }]);
  });

  it('reads every request with a body from a Postman collection', () => {
    expect(parseBodyInput(JSON.stringify(collection))).toEqual(fromCollection);
  });

  it('reads a request that has only a raw URL', () => {
    const request = { info: collection.info, item: [{ request: { method: 'PATCH', url: { raw: 'https://api.example.test/api/v2/acme/testruns/{{id}}' }, body: { raw: '{"status": "failed"}' } } }] };

    expect(parseBodyInput(JSON.stringify(request))).toEqual([{ method: 'PATCH', path: '/api/v2/acme/testruns/{id}', body: { status: 'failed' } }]);
  });

  it('reads a Postman collection from a file', () => {
    writeFileSync(join(dir, 'runs.postman_collection.json'), JSON.stringify(collection), 'utf8');

    expect(parseBodyInput(`@${join(dir, 'runs.postman_collection.json')}`)).toEqual(fromCollection);
  });
});

describe('renderSampleRequests', () => {
  it('shows the note, the method, the path and the body of each request, then the rules', () => {
    const rendered = renderSampleRequests(fromCollection);

    expect(rendered).toContain('Create suite\nPOST /api/v2/acme/suites\n{\n  "title": "acme main"\n}');
    expect(rendered).toContain('Update run — A run that already has a test rejects the suite\nPUT /api/v2/acme/testruns/{id}\n{\n  "suite_id": "{suiteId}"\n}');
    expect(rendered).toContain('A value in {braces} is a variable');
  });
});
