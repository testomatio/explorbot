import { describe, expect, it } from 'bun:test';
import { Pilot } from '../../src/ai/pilot.ts';
import { Test, TestResult } from '../../src/test-plan.ts';

const PAGE_LIST = 'The longest list on the page shows 40 items and loads more as it is scrolled.';

function buildPilot(verdict: Record<string, unknown>) {
  const messages: any[][] = [];
  let measured = 0;
  const pilot = Object.assign(Object.create(Pilot.prototype), {
    provider: {
      hasVision: () => false,
      getAgenticModel: () => 'text-model',
      generateObject: async (sent: any[]) => {
        messages.push(sent);
        return { object: { reason: 'Saved', guidance: null, requestVerification: null, notice: null, ...verdict } };
      },
    },
    researcher: {
      describePageList: async () => {
        measured++;
        return PAGE_LIST;
      },
    },
    stateManager: { getStateHistory: () => [], otherTabs: [] },
    requestStore: { getFailedRequests: () => [] },
  });
  return { pilot, messages, measured: () => measured };
}

const submit = (requests: any[], input: any = { explanation: 'Submit the form' }, toolName = 'pressKey') => ({ toolName, wasSuccessful: true, input, output: { pageDiff: { requests } } });
const conversationOf = (...executions: any[]) => ({ getToolExecutions: () => executions, addUserText: () => {} });
const state: any = { url: '/items', overlay: {} };
const createTask = () => new Test('create an item', 'normal', ['the item appears in the list'], '/items');

describe('Pilot verdict on a saved item the page does not show', () => {
  it('hands the verdict the accepted writes and how much of the list is loaded', async () => {
    const { pilot, messages } = buildPilot({ decision: 'pass' });

    await pilot.reviewFinish(createTask(), state, conversationOf(submit([{ method: 'POST', path: '/api/items', status: 201 }])));

    expect(messages[0][1].content).toContain("pressKey 'Submit the form': POST /api/items → 201");
    expect(messages[0][1].content).toContain(PAGE_LIST);
  });

  it('counts neither reads, rejected writes nor requests a script sent', async () => {
    const { pilot, messages, measured } = buildPilot({ decision: 'fail' });
    const scripted = submit([{ method: 'POST', path: '/api/scripted', status: 200 }], { explanation: 'Check', codeBlock: 'I.executeScript(() => fetch("/api/scripted"))' }, 'form');
    const plain = submit([
      { method: 'GET', path: '/api/read', status: 200 },
      { method: 'POST', path: '/api/rejected', status: 422 },
    ]);

    await pilot.reviewFinish(createTask(), state, conversationOf(plain, scripted));

    expect(messages[0][1].content).toMatch(/<accepted_writes>\s+None\s+<\/accepted_writes>/);
    expect(messages[0][1].content).not.toContain('<page_list>');
    expect(measured()).toBe(0);
  });

  it('passes with the notice kept in the verification', async () => {
    const notice = 'The item was saved but the list has not loaded that far.';
    const { pilot } = buildPilot({ decision: 'pass', notice });
    const task = createTask();

    await pilot.reviewFinish(task, state, conversationOf(submit([{ method: 'POST', path: '/api/items', status: 201 }])));

    expect(task.result).toBe(TestResult.PASSED);
    expect(task.verification?.details).toContain(notice);
  });
});

describe('Pilot reads scripted actions', () => {
  it('marks a page script and shows its code, unlike an ordinary form action', () => {
    const { pilot } = buildPilot({});
    const actions: string = (pilot as any).formatActions([
      { toolName: 'form', wasSuccessful: true, input: { explanation: 'Look for the item', codeBlock: 'I.executeScript(() => document.title)' }, output: {} },
      { toolName: 'form', wasSuccessful: true, input: { explanation: 'Fill the name', codeBlock: "I.fillField('Name', 'Foo')" }, output: {} },
    ]);

    expect(actions).toContain('[SUCCESS] SCRIPT form: Look for the item');
    expect(actions).toContain('script: I.executeScript(() => document.title)');
    expect(actions).toContain('[SUCCESS] ACTION form: Fill the name');
  });
});
