import { describe, expect, it } from 'bun:test';
import { Tester } from '../../src/ai/tester.ts';
import { ranPageScript } from '../../src/ai/tools.ts';

const scripted = { toolName: 'form', wasSuccessful: true, input: { codeBlock: 'I.executeScript(() => 1)' } };
const typed = { toolName: 'form', wasSuccessful: true, input: { codeBlock: "I.fillField('Name', 'Foo')" } };

function buildTester(over: Record<string, unknown> = {}): any {
  return Object.assign(Object.create(Tester.prototype), {
    ACTION_TOOLS: ['form'],
    DELEGATED_ACTION_TOOLS: [],
    SPECIAL_CONTEXT_ACTION_TOOLS: [],
    ASSERTION_TOOLS: ['verify'],
    MAX_STALLED_ITERATIONS: 3,
    enabledExplicitTools: new Set(),
    stalledIterations: 0,
    config: {},
    ranScript: false,
    getCurrentState: () => ({ url: '/items', hash: 'items' }),
    ...over,
  });
}

const task = () => ({ hasFinished: false, addNote: () => {} });
const state: any = { url: '/items', hash: 'items' };

describe('page scripts run by Tester', () => {
  it('recognises scripts and leaves user actions alone', () => {
    expect(ranPageScript(scripted)).toBe(true);
    expect(ranPageScript({ input: { codeBlock: "I.fillField('Name', 'Foo')\nI.executeAsyncScript((done) => done())" } })).toBe(true);
    expect(ranPageScript(typed)).toBe(false);
    expect(ranPageScript({ input: { commands: ['Save'] } })).toBe(false);
  });

  it('sends the run to Pilot right after a script', () => {
    expect(buildTester({ ranScript: true }).shouldAnalyzeProgress(2, state)).toBe(true);
    expect(buildTester().shouldAnalyzeProgress(2, state)).toBe(false);
  });

  it('does not count a script as progress', () => {
    const tester = buildTester();
    const stops = [1, 2, 3].map(() => tester.shouldStopForStalledExecution(task(), state, [scripted]));

    expect(stops).toEqual([false, false, true]);
    expect(buildTester({ stalledIterations: 2 }).shouldStopForStalledExecution(task(), state, [typed])).toBe(false);
  });
});
