import { describe, expect, it } from 'bun:test';
import { Chief } from '../../boat/api-tester/src/ai/chief.ts';
import { Curler } from '../../boat/api-tester/src/ai/curler.ts';
import { SampleRequests } from '../../boat/api-tester/src/sample-request.ts';
import { Test } from '../../src/test-plan.ts';

describe('API data protection prompts', () => {
  it('keeps Chief sample records read-only and requires scenario-owned mutation targets', () => {
    const provider = { getAgenticModel: () => ({}) };
    const chief = new Chief(provider as any, { api: { baseEndpoint: 'https://api.example.test' } } as any);

    const conversation = (chief as any).buildConversation('/tests', 'hacker', 'IDs: existing-123');
    const prompt = JSON.stringify(conversation.messages);

    expect(prompt).toContain('Treat records and IDs from sample_data as read-only');
    expect(prompt).toContain('Never invent an ID or another value the API has to know');
    expect(prompt).toContain('same scenario must first create its own target');
    expect(prompt).toContain('if that setup is impossible, do not send the destructive request');
    expect(prompt).not.toContain('pick a real existing ID and modify specific fields');
  });

  it('tells Curler not to probe destructive methods against existing records', () => {
    const curler = new Curler({} as any, {} as any, {} as any, {} as any);

    const prompt = (curler as any).buildSystemPrompt();

    expect(prompt).toContain('existing records, sample data, and IDs supplied by the plan as read-only');
    expect(prompt).toContain('create the target inside the current scenario');
    expect(prompt).toContain('never probe destructively against pre-existing data');
    expect(prompt).toContain('use stop rather than risking existing data');
    expect(prompt).toContain('Never send a rejected request again unchanged');
  });
});

describe('API focus and sample requests', () => {
  const focus = 'suite_id';
  const sampleRequests = new SampleRequests([{ method: 'PUT', path: '/testruns/{id}', body: { suite_id: 'abc-123' } }]);
  const test = new Test('Update the suite of a run', 'critical', ['Response status is 200'], '/testruns/{id}', ['PUT /testruns/{id}']);

  it('narrows Chief to the focus and plans around the supplied requests', () => {
    const chief = new Chief({ getAgenticModel: () => ({}) } as any, { api: { baseEndpoint: 'https://api.example.test' } } as any);

    const conversation = (chief as any).buildConversation('/testruns/{id}', 'normal', '', { focus, sampleRequests, hasSpec: false });
    const prompt = conversation.messages.map((message: any) => message.content).join('\n');

    expect(prompt).toContain('test one specific thing: "suite_id"');
    expect(prompt).toContain('PUT /testruns/{id}');
    expect(prompt).toContain('"suite_id": "abc-123"');
    expect(prompt).toContain('There is no OpenAPI spec for this API');
  });

  it('adds nothing about a focus, requests or a missing spec when there are none', () => {
    const chief = new Chief({ getAgenticModel: () => ({}) } as any, { api: { baseEndpoint: 'https://api.example.test' } } as any);

    const conversation = (chief as any).buildConversation('/testruns', 'normal', '');
    const prompt = conversation.messages.map((message: any) => message.content).join('\n');

    expect(prompt).not.toContain('<focus>');
    expect(prompt).not.toContain('<sample_requests>');
    expect(prompt).not.toContain('There is no OpenAPI spec');
  });

  it('keeps Curler on the focus and gives it the exact bodies', () => {
    const curler = new Curler({} as any, {} as any, {} as any, {} as any);

    const prompt = (curler as any).buildTestPrompt(test, { focus, sampleRequests });

    expect(prompt).toContain('one thing the user asked to test: "suite_id"');
    expect(prompt).toContain('"suite_id": "abc-123"');
    expect((curler as any).buildTestPrompt(test, {})).not.toContain('<focus>');
  });

  it('tells Curler there is no schemaFor tool without a spec', () => {
    const curler = new Curler({} as any, {} as any, {} as any, {} as any);

    expect((curler as any).buildSystemPrompt(false)).toContain('there is no schemaFor tool here');
    expect((curler as any).buildSystemPrompt()).not.toContain('there is no schemaFor tool here');
  });
});
