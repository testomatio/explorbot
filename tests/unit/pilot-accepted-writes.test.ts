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
const pageWith = (aria: string): any => ({ url: '/items', overlay: {}, getCompactARIA: () => aria });
const state = pageWith('- list');
const createTask = () => new Test('create an item', 'normal', ['the item appears in the list'], '/items');

describe('Pilot verdict on a saved item the page does not show', () => {
  it('hands the verdict the accepted writes and how much of the list is loaded', async () => {
    const { pilot, messages } = buildPilot({ decision: 'pass' });

    await pilot.reviewFinish(createTask(), state, conversationOf(submit([{ method: 'POST', path: '/api/items', status: 201 }])));

    expect(messages[0][1].content).toContain("pressKey 'Submit the form': POST /api/items → 201");
    expect(messages[0][1].content).toContain(PAGE_LIST);
  });

  it('shows the verdict the pager below a list too long to show whole', async () => {
    const { pilot, messages } = buildPilot({ decision: 'pass' });
    const page = pageWith(`${'- link "Item"\n'.repeat(3000)}- button "Next page"`);

    await pilot.reviewFinish(createTask(), page, conversationOf(submit([{ method: 'POST', path: '/api/items', status: 201 }])));

    expect(messages[0][1].content).toContain('- button "Next page"');
    expect(messages[0][1].content.length).toBeLessThan(20000);
  });

  it('counts neither reads nor rejected writes', async () => {
    const { pilot, messages, measured } = buildPilot({ decision: 'fail' });
    const plain = submit([
      { method: 'GET', path: '/api/read', status: 200 },
      { method: 'POST', path: '/api/rejected', status: 422 },
    ]);

    await pilot.reviewFinish(createTask(), state, conversationOf(plain));

    expect(messages[0][1].content).toMatch(/<accepted_writes>\s+None\s+<\/accepted_writes>/);
    expect(messages[0][1].content).not.toContain('<page_list>');
    expect(messages[0][1].content).not.toContain('<page_aria>');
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

describe('Pilot sees what a form action executed', () => {
  const code = 'I.executeScript(() => fetch("/api/items", { method: "POST" }))';

  it('in the recent actions', () => {
    const { pilot } = buildPilot({});
    const actions: string = (pilot as any).formatActions([{ toolName: 'form', wasSuccessful: true, input: { explanation: 'Look for the item' }, output: { code } }]);

    expect(actions).toContain('[SUCCESS] ACTION form: Look for the item');
    expect(actions).toContain(`executed: ${code}`);
  });

  it('next to the write request it sent', async () => {
    const { pilot, messages } = buildPilot({ decision: 'fail' });
    const execution: any = submit([{ method: 'POST', path: '/api/items', status: 201 }], { explanation: 'Check' }, 'form');
    execution.output.code = code;

    await pilot.reviewFinish(createTask(), state, conversationOf(execution));

    expect(messages[0][1].content).toContain("form 'Check': POST /api/items → 201");
    expect(messages[0][1].content).toContain(`executed: ${code}`);
  });
});
