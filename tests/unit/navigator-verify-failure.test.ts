import { describe, expect, it } from 'bun:test';
import { Navigator } from '../../src/ai/navigator.ts';

function createNavigator(invokeConversation: () => Promise<any>, attemptError?: Error) {
  const navigator = Object.create(Navigator.prototype) as any;
  navigator.systemPrompt = 'system';
  navigator.knowledgeTracker = { renderRelevantContext: () => '' };
  navigator.experienceTracker = { renderExperienceTocFor: () => '' };
  navigator.stateManager = { updateState: () => {} };
  navigator.config = { playwright: {}, ai: { agents: { navigator: { verifyAttempts: 3, verifyTimeout: 1000 } } } };
  navigator.explorer = {
    page: null,
    action: () => ({
      assertionSteps: [],
      lastError: attemptError,
      exitIframe: async () => {},
      attempt: async () => !attemptError,
    }),
  };
  navigator.buildExperienceTools = () => ({});
  navigator.provider = {
    startConversation: () => ({ addUserText: () => {} }),
    invokeConversation,
  };
  return navigator as Navigator;
}

function createActionResult() {
  return {
    url: '/widgets',
    isInsideIframe: false,
    verifications: {},
    getVerification: () => null,
    addVerification: () => {},
    toAiContext: () => '<url>/widgets</url>',
    getCompactARIA: () => '- heading "Widgets"',
    combinedHtml: async () => '<html></html>',
  } as any;
}

describe('Navigator.verifyState', () => {
  it('reports a failed AI call as a failure instead of an unexpressible claim', async () => {
    const navigator = createNavigator(async () => {
      throw new Error('Rate limit reached for model on tokens per minute (TPM)');
    });

    const promise = navigator.verifyState('Widget is visible in the list', createActionResult());

    expect(promise).rejects.toThrow('Rate limit reached');
  });

  it('reports an unexpressible claim when the model answers without assertion code', async () => {
    const navigator = createNavigator(async () => ({ response: { text: 'I cannot express that as an assertion.' } }));

    const result = await navigator.verifyState('Widget is visible in the list', createActionResult());

    expect(result.inexpressible).toBe(true);
    expect(result.verified).toBe(false);
  });

  it('does not count a code block that only explains itself as a failed assertion', async () => {
    const navigator = createNavigator(async () => ({ response: { text: '```js\n// the page has nothing this claim could be checked against\n```' } }));

    const result = await navigator.verifyState('Widget is visible in the list', createActionResult());

    expect(result.inexpressible).toBe(true);
    expect(result.results).toEqual([]);
  });

  it('keeps the error of an assertion that failed', async () => {
    const navigator = createNavigator(async () => ({ response: { text: "```js\nI.see('Widget', 'main')\n```" } }), new Error('expected main to include "Widget"'));

    const result = await navigator.verifyState('Widget is visible in the list', createActionResult());

    expect(result.verified).toBe(false);
    expect(result.results[0].error).toBe('expected main to include "Widget"');
  });

  describe('when some assertions pass and some fail', () => {
    const twoBlocks = async () => ({ response: { text: "```js\nI.seeElement('.tab.active')\n```\n```js\nI.seeInSource('<a class=\"tab active\">')\n```" } });

    function mixedNavigator() {
      const navigator = createNavigator(twoBlocks) as any;
      let attempts = 0;
      const action: any = { assertionSteps: [], exitIframe: async () => {} };
      action.attempt = async () => {
        attempts++;
        action.lastError = undefined;
        if (attempts === 1) return true;
        action.lastError = new Error('source does not contain it');
        return false;
      };
      navigator.explorer.action = () => action;
      return navigator;
    }

    it('asks the oracle whether the claim holds, given every assertion and its result', async () => {
      const navigator = mixedNavigator();
      let asked: any;
      navigator.provider.oracle = async (statement: string, state: any) => {
        asked = { statement, state };
        return true;
      };

      const result = await navigator.verifyState('The tab is active', createActionResult());

      expect(result.verified).toBe(true);
      expect(asked.statement).toBe('The tab is active');
      expect(asked.state.assertions.map((assertion: any) => assertion.passed)).toEqual([true, false]);
      expect(asked.state.assertions[1].error).toBe('source does not contain it');
      expect(asked.state.page).toContain('Widgets');
    });
  });

  it('does not ask anyone when every assertion passed', async () => {
    const navigator = createNavigator(async () => ({ response: { text: "```js\nI.see('Widget')\n```\n```js\nI.seeElement('.widget')\n```" } })) as any;
    navigator.provider.oracle = async () => {
      throw new Error('should not be asked');
    };

    const result = await navigator.verifyState('Widget is visible in the list', createActionResult());

    expect(result.verified).toBe(true);
  });
});
