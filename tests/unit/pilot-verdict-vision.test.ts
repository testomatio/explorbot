import { describe, expect, it } from 'bun:test';
import { Pilot } from '../../src/ai/pilot.ts';
import { Test, TestResult } from '../../src/test-plan.ts';

function buildPilot(hasVision: boolean) {
  const prompts: string[] = [];
  const pilot = Object.assign(Object.create(Pilot.prototype), {
    provider: {
      hasVision: () => hasVision,
      getAgenticModel: () => 'text-model',
      generateObject: async (messages: any[]) => {
        prompts.push(messages[1].content);
        return { object: { decision: 'fail', reason: 'The list is empty', guidance: null, requestVerification: null } };
      },
    },
    explorer: { capture: async () => ({ screenshot: 'png', screenshotFile: 'shot.png' }) },
    researcher: { answerQuestionAboutScreenshot: async () => 'The page shows a list with one row' },
    stateManager: { getStateHistory: () => [], otherTabs: [] },
    requestStore: { getFailedRequests: () => [] },
  });
  return { pilot, prompts };
}

describe('Pilot verdict evidence', () => {
  it('judges a stop against a fresh screenshot, not the session log alone', async () => {
    const { pilot, prompts } = buildPilot(true);
    const task = new Test('open the editor', 'normal', ['the editor opens'], '/skills');
    const conversation = { getToolExecutions: () => [] };
    const state: any = { url: '/skills', overlay: {} };

    await pilot.reviewStop(task, state, conversation);

    expect(task.hasFinished).toBe(true);
    expect(task.result).toBe(TestResult.FAILED);
    expect(prompts[0]).toContain('<visual_analysis>');
    expect(prompts[0]).toContain('The page shows a list with one row');
    expect(task.verification?.screenshot).toBe('shot.png');
  });

  it('decides from the session log when there is no vision model', async () => {
    const { pilot, prompts } = buildPilot(false);
    const task = new Test('open the editor', 'normal', ['the editor opens'], '/skills');
    const conversation = { getToolExecutions: () => [] };
    const state: any = { url: '/skills', overlay: {} };

    await pilot.reviewStop(task, state, conversation);

    expect(task.hasFinished).toBe(true);
    expect(prompts[0]).not.toContain('<visual_analysis>');
  });
});
