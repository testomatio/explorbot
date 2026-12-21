import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiClient } from '../../boat/api-tester/src/api-client.ts';
import { createCurlerTools } from '../../boat/api-tester/src/ai/curler-tools.ts';
import { Test } from '../../src/test-plan.ts';

describe('Curler request tool', () => {
  let server: ReturnType<typeof Bun.serve>;
  let origin: string;
  let seen: unknown[] = [];

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const raw = await req.text();
        const body = raw ? JSON.parse(raw) : {};
        seen.push(`${req.method} ${new URL(req.url).pathname} ${JSON.stringify(body)}`);
        if (req.method === 'GET') return Response.json({ data: { id: 'su-1', title: 'Smoke' } });
        if (body.title) return Response.json({ data: { id: 'su-1', title: body.title } }, { status: 201 });
        return Response.json({ errors: { title: ["can't be blank"] } }, { status: 422 });
      },
    });
    origin = server.url.origin;
  });

  afterAll(() => {
    server.stop(true);
  });

  beforeEach(() => {
    seen = [];
  });

  const request = async (body: unknown, method = 'POST') => {
    const tools = createCurlerTools(new ApiClient(origin), { addMadeRequest: () => {} } as any, new Test('Create a suite', 'normal', ['Status 201'], '/suites'));
    return tools.request.execute!({ method, path: '/suites', body } as any, { toolCallId: 'call', messages: [] } as any);
  };

  it('reports a rejected request as not successful, with its status', async () => {
    const result = await request({});

    expect(result.success).toBe(false);
    expect(result.status).toBe(422);
    expect(result.responsePreview).toContain("can't be blank");
  });

  it('reports an accepted request as successful', async () => {
    const result = await request({ title: 'Smoke' });

    expect(result.success).toBe(true);
    expect(result.status).toBe(201);
  });

  it('sends a write repeated in the same step once, and keeps sending every read and every deliberate repeat', async () => {
    const tools = createCurlerTools(new ApiClient(origin), { addMadeRequest: () => {} } as any, new Test('Create suites', 'normal', ['Status 201'], '/suites'));
    const call = (input: unknown) => tools.request.execute!(input as any, { toolCallId: 'call', messages: [] } as any);
    const smoke = { method: 'POST', path: '/suites', body: { title: 'Smoke' } };

    const [first, twin] = await Promise.all([call(smoke), call(smoke)]);
    const deliberate = await call(smoke);
    await call({ method: 'GET', path: '/suites' });
    await call({ method: 'GET', path: '/suites' });

    expect(first.repeated).toBeUndefined();
    expect(twin.repeated).toBe(true);
    expect(twin.status).toBe(201);
    expect(deliberate.repeated).toBeUndefined();
    expect(seen).toEqual(['POST /suites {"title":"Smoke"}', 'POST /suites {"title":"Smoke"}', 'GET /suites {}', 'GET /suites {}']);
  });

  it('runs expect() assertions of verifyData against the saved response', async () => {
    const responseFile = join(tmpdir(), `apibot-curler-tools-${Date.now()}.json`);
    writeFileSync(responseFile, JSON.stringify({ data: { id: 'su-1', title: 'Smoke' } }), 'utf8');

    const tools = createCurlerTools(new ApiClient(origin), { addMadeRequest: () => {} } as any, new Test('Create a suite', 'normal', ['Status 201'], '/suites'));
    const result = await tools.verifyData.execute!({ responseFile, assertions: ["expect(response.data.title).toBe('Smoke')", "expect(response.data.id).toBe('other')"] } as any, { toolCallId: 'call', messages: [] } as any);

    expect(result.passed).toBe(false);
    expect(result.results[0]).toEqual({ code: "expect(response.data.title).toBe('Smoke')", passed: true });
    expect(result.results[1].passed).toBe(false);
    expect(result.results[1].error).not.toContain('expect is not a function');
  });

  it('does not pass a data check that has no assertions, and shows the response shape instead', async () => {
    const responseFile = join(tmpdir(), `apibot-curler-tools-${Date.now()}.json`);
    writeFileSync(responseFile, JSON.stringify({ data: { id: 'su-1', title: 'Smoke' } }), 'utf8');
    const tools = createCurlerTools(new ApiClient(origin), { addMadeRequest: () => {} } as any, new Test('Create a suite', 'normal', ['Status 201'], '/suites'));
    const result = await tools.verifyData.execute!({ responseFile, assertions: [] } as any, { toolCallId: 'call', messages: [] } as any);

    expect(result.passed).toBe(false);
    expect(result.error).toContain('Nothing was verified');
    expect(result.error).toContain('title: string');
  });
});
