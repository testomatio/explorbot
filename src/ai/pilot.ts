import { tool } from 'ai';
import dedent from 'dedent';
import { z } from 'zod';
import { ActionResult } from '../action-result.ts';
import type { RequestStore } from '../api/request-store.ts';
import { WRITE_METHODS } from '../api/xhr-capture.ts';
import type { PlaywrightRecorder } from '../browser-engines/playwright-recorder.ts';
import { ConfigParser } from '../config.ts';
import type Explorer from '../explorer.ts';
import type { StateManager } from '../state-manager.ts';
import { Stats } from '../stats.ts';
import { SettledExpectation, type SettledStatus, type Test, TestResult, TestStatus } from '../test-plan.ts';
import { collectInteractiveNodes } from '../utils/aria.ts';
import { ErrorPageError } from '../utils/error-page.ts';
import { createDebug, tag } from '../utils/logger.ts';

const debugLog = createDebug('explorbot:pilot');
import { truncate, truncateJson, truncateMiddle } from '../utils/strings.ts';
import type { Agent, AgentDeps } from './agent.ts';
import { type Conversation, toolExecutionLabel } from './conversation.ts';
import type { Fisherman } from './fisherman.ts';
import { createAskApiTool } from './fisherman/tools.ts';
import { JUDGE_PAGE_CAP, type Judge, UNDECIDED } from './judge.ts';
import type { Navigator } from './navigator.ts';
import type { Provider } from './provider.ts';
import type { Researcher } from './researcher.ts';
import { capabilityGroundingRule, dataProtectionRules } from './rules.ts';
import { isInteractive } from './task-agent.ts';
import { withdrawVisionTools } from './tools.ts';

const CHECK_TOOLS = ['verify', 'see', 'research'];
const EVIDENCE_TOOLS = ['verify', 'see'];
const CODE_TOOLS = ['click', 'form'];
const META_TOOLS = ['record', 'reset', 'stop', 'finish'];
const PILOT_REASONING_LIMIT = 500;
const PILOT_MESSAGE_LIMIT = 2;
const PILOT_MESSAGE_MAX_LENGTH = 160;
const PILOT_REQUEST_LIMIT = 5;
const PILOT_CODE_MAX_LENGTH = 300;
const OUTCOME_STATUS: Record<string, SettledStatus> = {
  'The run shows this outcome happened.': 'passed',
  'The run shows this outcome did not happen.': 'failed',
};

const CONTRADICTION_RESOLUTION: Record<string, { status: SettledStatus; resolution: string }> = {
  'The page structure agrees with the screenshot, and the outcome happened.': { status: 'passed', resolution: 'the page structure agrees with the screenshot, so the run log was wrong' },
  'The page structure agrees with the screenshot, and the outcome did not happen.': { status: 'failed', resolution: 'the page structure agrees with the screenshot, so the run log was wrong' },
  'The page structure agrees with the run log: the page holds it, but the screenshot does not show it.': { status: 'contradiction', resolution: 'the page structure agrees with the run log: the page holds it but does not display it, a likely rendering bug' },
};

export class Pilot implements Agent {
  emoji = '🧭';
  private provider: Provider;
  private agentTools: any;
  private conversation: Conversation | null = null;
  private researcher: Researcher;
  private explorer: Explorer;
  private stateManager: StateManager;
  private requestStore: RequestStore;
  private playwrightRecorder: PlaywrightRecorder;
  private fisherman: Fisherman | null = null;
  private judge?: Judge;

  constructor(deps: AgentDeps, agentTools: any, researcher: Researcher) {
    this.provider = deps.ai;
    this.agentTools = agentTools;
    this.researcher = researcher;
    this.explorer = deps.explorer;
    this.stateManager = deps.stateManager;
    this.requestStore = deps.requestStore;
    this.playwrightRecorder = deps.playwrightRecorder;
    this.judge = deps.judge;
  }

  setFisherman(fisherman: Fisherman): void {
    this.fisherman = fisherman;
  }

  private get stepsToReview(): number {
    return (ConfigParser.getInstance().getConfig().ai?.agents as any)?.pilot?.stepsToReview ?? 5;
  }

  reset(): void {
    this.conversation = null;
  }

  getLastAnalysis(): string | null {
    if (!this.conversation) return null;
    return this.conversation.getLastMessage() || null;
  }

  async reviewStop(task: Test, currentState: ActionResult, testerConversation: Conversation, navigator?: Navigator): Promise<boolean> {
    return this.reviewDecision('stop', task, currentState, testerConversation, navigator);
  }

  async reviewFinish(task: Test, currentState: ActionResult, testerConversation: Conversation, navigator?: Navigator): Promise<boolean> {
    return this.reviewDecision('finish', task, currentState, testerConversation, navigator);
  }

  async reviewCompletion(task: Test, currentState: ActionResult, testerConversation: Conversation, navigator?: Navigator): Promise<boolean> {
    const verdictType = this.hasCompletionEvidence(task, currentState, testerConversation) ? 'finish' : 'stop';
    return this.reviewDecision(verdictType, task, currentState, testerConversation, navigator);
  }

  async finalReview(task: Test, currentState: ActionResult, testerConversation: Conversation, navigator?: Navigator): Promise<boolean> {
    if (task.hasFinished) return false;
    return this.reviewCompletion(task, currentState, testerConversation, navigator);
  }

  async reviewReset(task: Test, currentState: ActionResult, reason: string, testerConversation: Conversation): Promise<boolean> {
    return this.reviewResetDecision(task, currentState, reason, testerConversation);
  }

  private async reviewDecision(type: 'finish' | 'stop', task: Test, currentState: ActionResult, testerConversation: Conversation, navigator?: Navigator): Promise<boolean> {
    if (task.hasFinished) return false;
    tag('substep').log(`Pilot reviewing ${type} verdict...`);

    const sessionLog = this.formatSessionLog(testerConversation);
    const stateContext = this.buildStateContext(currentState);
    const successfulAssertions = this.formatSuccessfulAssertions(currentState, testerConversation);
    const notes = task.notesToString() || 'No notes recorded.';

    let visualAnalysis = '';
    let screenshotState: ActionResult | null = null;
    if (this.provider.hasVision()) {
      try {
        screenshotState = await this.explorer.capture({ screenshot: true });
        if (screenshotState.screenshot) {
          visualAnalysis = (await this.researcher.answerQuestionAboutScreenshot(screenshotState, `Describe current page state relevant to: ${task.scenario}`)) || '';
        }
      } catch {
        screenshotState = null;
      }
    }

    const acceptedWrites = this.formatAcceptedWrites(testerConversation);
    let pageList = '';
    if (acceptedWrites) pageList = await this.researcher.describePageList();

    const schema = z.object({
      decision: z
        .enum(['pass', 'fail', 'continue', 'skipped'])
        .describe('pass = scenario goal accomplished, fail = the app misbehaved, continue = tester should keep going, skipped = the scenario cannot be judged against this app (its premise does not hold, it is irrelevant, or systematic execution failures prevented testing)'),
      reason: z.string().describe('Concise user-facing reason, maximum 1 short sentence and 120 characters. Do NOT repeat the decision status; explain only the evidence. For continue: explain why rejected and suggest alternatives.'),
      guidance: z.string().nullable().describe('Required for "continue": specific actionable instruction for the tester — what exactly to verify, retry differently, or complete next. Be concrete.'),
      requestVerification: z
        .string()
        .nullable()
        .describe(
          'REQUIRED whenever decision is "pass" — a one-sentence natural-language claim about the current page that, if true, proves the scenario goal (e.g., "New item \\"Foo\\" is visible in the items list"). NOT code: do not write I.*, expect(), .then(), grabTitle, or any JavaScript. Navigator translates the claim into CodeceptJS assertions and runs them; passing assertions are saved to the generated test file. Also use when evidence is insufficient before deciding pass/fail. Leave null for "continue", "fail", or "skipped", and for a "pass" that has a notice.'
        ),
      notice: z.string().nullable().describe('Only for a "pass" decided by an accepted request because the page could not show the result: one sentence saying what was not seen on the page and why. Null in every other case.'),
    });

    const userContent = dedent`
      Tester wants to ${type} the test.

      <state>
      ${stateContext}
      </state>

      ${visualAnalysis ? `<visual_analysis>\n${visualAnalysis}\n</visual_analysis>` : ''}

      ${this.formatExpectations(task)}

      <successful_assertions>
      ${successfulAssertions || 'None'}
      </successful_assertions>

      <accepted_writes>
      ${acceptedWrites || 'None'}
      </accepted_writes>

      ${pageList ? `<page_list>\n${pageList}\n</page_list>` : ''}

      ${acceptedWrites ? `<page_aria>\n${truncateMiddle(currentState.getCompactARIA(), JUDGE_PAGE_CAP)}\n</page_aria>` : ''}

      <notes>
      ${notes}
      </notes>

      <session_log>
      ${sessionLog || 'No actions recorded'}
      </session_log>

      When deciding "pass" without a notice, you MUST also set requestVerification to a one-sentence natural-language
      claim about the current page (e.g., "New item Foo is visible in the items list"). NOT
      code — do not write I.*, expect(), .then(), or any JavaScript. Choose the strongest single
      piece of evidence (a unique element/text that exists ONLY because the scenario succeeded).
      Navigator translates the claim into CodeceptJS assertions; without it the generated test has
      nothing to assert and is worthless.
    `;

    const messages = [
      {
        role: 'system' as const,
        content: this.buildVerdictSystemPrompt(task),
      },
      { role: 'user' as const, content: userContent },
    ];

    try {
      const response = await this.provider.generateObject(messages, schema, this.provider.getAgenticModel('pilot'), {
        agentName: 'pilot',
        telemetry: { functionId: 'pilot.reviewVerdict' },
      });

      const result = response?.object;
      if (!result) {
        task.finish(TestResult.FAILED);
        return false;
      }

      if (result.decision === 'pass' && result.requestVerification && navigator) {
        tag('substep').log(`Pilot requesting verification: ${result.requestVerification}`);
        const verifyResult = await navigator.verifyState(result.requestVerification, currentState).catch(() => null);
        if (verifyResult?.verified && verifyResult.assertionSteps?.length) {
          this.playwrightRecorder.recordVerification(verifyResult.assertionSteps);
        }
      }

      tag('info').log(`Pilot: ${result.decision} - ${result.reason}`);
      task.summary = result.reason;

      const verdictState = screenshotState || currentState;

      if (result.decision === 'pass') {
        task.setVerification(`Pilot: ${result.reason}`, TestResult.PASSED, verdictState);
        if (result.notice) {
          tag('warning').log(result.notice);
          task.addVerificationDetail(result.notice);
        }
        task.finish(TestResult.PASSED);
        return false;
      }

      if (result.decision === 'fail') {
        task.setVerification(`Pilot: ${result.reason}`, TestResult.FAILED, verdictState);
        task.finish(TestResult.FAILED);
        return false;
      }

      if (result.decision === 'skipped') {
        task.setVerification(`Pilot: skipped — ${result.reason}`, TestResult.SKIPPED, verdictState);
        task.finish(TestResult.SKIPPED);
        return false;
      }

      task.addNote(`Pilot: continue — ${result.reason}`);
      const guidanceText = result.guidance ? `\n\nWhat to do next: ${result.guidance}` : '';
      testerConversation.addUserText(`Pilot: ${result.reason}${guidanceText}`);
      return true;
    } catch (error: any) {
      tag('warning').log(`Pilot verdict failed: ${error.message}`);
      task.finish(TestResult.FAILED);
      return false;
    }
  }

  private async reviewResetDecision(task: Test, currentState: ActionResult, reason: string, testerConversation: Conversation): Promise<boolean> {
    if (task.hasFinished) return false;
    tag('substep').log(`Pilot reviewing reset (count=${task.resetCount})...`);

    const sessionLog = this.formatSessionLog(testerConversation);
    const stateContext = this.buildStateContext(currentState);
    const notes = task.notesToString() || 'No notes recorded.';

    const schema = z.object({
      decision: z.enum(['allow', 'fail', 'continue', 'skipped']).describe('allow = reset proceeds, fail = test failed (stop looping), continue = veto reset, tester should act on current page instead, skipped = scenario is irrelevant or cannot be executed'),
      reason: z.string().describe('Concise evidence-only reason, maximum 1 short sentence and 120 characters. Do not restate the decision.'),
      guidance: z.string().nullable().describe('Required for "continue": concrete instruction for what the tester should do instead of resetting (e.g. which tool to call, what to verify).'),
    });

    const userContent = dedent`
      Tester requested reset. Previous reset count: ${task.resetCount - 1}.

      Reason given by tester: ${reason || '(none)'}

      <state>
      ${stateContext}
      </state>

      ${this.formatExpectations(task)}

      <notes>
      ${notes}
      </notes>

      <session_log>
      ${sessionLog || 'No actions recorded'}
      </session_log>

      Decide:
      - "allow" — the reset is legitimate (navigation dead-end, wrong page, irrecoverable error on current page).
      - "continue" — veto the reset; something on the current page can still be used to progress or verify. Provide guidance.
      - "fail" — reset-looping: tester has already reset and the underlying obstacle will not change. Stop the test as failed.
      - "skipped" — the scenario is inapplicable to this application or cannot be executed here.
    `;

    const messages = [
      {
        role: 'system' as const,
        content: this.buildResetSystemPrompt(task),
      },
      { role: 'user' as const, content: userContent },
    ];

    try {
      const response = await this.provider.generateObject(messages, schema, this.provider.getAgenticModel('pilot'), {
        agentName: 'pilot',
        telemetry: { functionId: 'pilot.reviewReset' },
      });

      const result = response?.object;
      if (!result) {
        return true;
      }

      tag('info').log(`Pilot reset verdict: ${result.decision} — ${result.reason}`);

      if (result.decision === 'allow') {
        tag('substep').log(`Pilot allowed reset: ${result.reason}`);
        return true;
      }

      if (result.decision === 'fail') {
        task.addNote(`Pilot: reset refused — ${result.reason}`, TestResult.FAILED);
        task.finish(TestResult.FAILED);
        return false;
      }

      if (result.decision === 'skipped') {
        task.addNote(`Pilot: skipped — ${result.reason}`, TestResult.SKIPPED);
        task.finish(TestResult.SKIPPED);
        return false;
      }

      tag('substep').log(`Pilot vetoed reset: ${result.reason}`);
      const guidanceText = result.guidance ? `\n\nWhat to do instead: ${result.guidance}` : '';
      testerConversation.addUserText(`Pilot vetoed reset: ${result.reason}${guidanceText}`);
      return false;
    } catch (error: any) {
      tag('warning').log(`Pilot reset review failed: ${error.message}`);
      return true;
    }
  }

  private buildSharedEvidenceRules(): string {
    return dedent`
      EVIDENCE PRIORITY (strict):
      1) Final observable state proving the scenario goal
      2) verify()/see() results in the LAST few actions before stop/finish
      3) Intermediate action outcomes (diagnostic, not decisive)
      Mixed evidence with a clear final-state success → pass. Mixed with unclear final state → continue.

      EVIDENCE SOURCES disagree often: verify(), see(), visual_analysis, session_log. No single source
      overrides the others — weigh them together. Tester's record() notes are the LEAST reliable; always
      cross-check against actual actions and state. Visual screenshot analysis is strong for UI state
      (active tabs, visible counts, colors).
      Judge every check by WHAT IT ESTABLISHES, never by the fact that it ran. A check that executed
      successfully is failure evidence when its content negates the scenario goal — the goal's object
      absent, the action not performed, the interaction impossible. "The check passed" and "the goal was
      met" are different claims.
      If the final page clearly shows an equivalent success state in a different UI form, do not fail only
      because one narrow assertion targeted a specific badge, count, toast, or wording that the product
      represents differently.

      SCENARIO TITLE defines what must happen. Action verbs require persisted evidence:
      - "Create X" → X must exist (visible, redirected to its page, or success message). Opening a form is NOT enough.
      - "Delete X" → X must be gone. Clicking delete is NOT enough.
      - "Edit X" → updated value must be persisted (visible in list/detail). Opening edit is NOT enough; redirect after save with the new value visible IS enough.
      - Negative tests ("without a name", "invalid", "duplicate", "unauthorized") → success means the system PREVENTED the action with validation/error.
      - Navigation-prefixed titles ("Access/Open/Go to X to <do Y>") → the goal is <do Y>; reaching X is
        only a milestone. A satisfied milestone (tab active, panel/prompt visible, list shown) is NEVER a pass
        if <do Y> did not occur this run.
      - If the page reveals the goal cannot be performed here — required control absent, integration not
        connected, or only a setup/connect/empty-state prompt is shown — vote "skipped" (prerequisites unmet),
        never "pass".

      PROVENANCE: the entity you cite as proof must appear by name in <notes> or
      <session_log> tool inputs for THIS run. Name absent from tester activity = stale
      coincidence, vote \`fail\`. Same if no fillField/type/select/click on a target ran.

      Expected results are MILESTONES, not the goal. Never fail because a milestone (toast, icon, styling)
      didn't match if the scenario goal IS accomplished.
    `;
  }

  private buildTaskContext(task: Test): string {
    return dedent`
      SCENARIO: ${task.scenario}

      EXPECTED RESULTS (milestones):
      ${task.expected.map((e) => `- ${e}`).join('\n')}
    `;
  }

  private buildResetSystemPrompt(task: Test): string {
    return dedent`
      You are Pilot — decide whether a reset is legitimate. Reset only re-navigates to the start URL:
      it writes nothing, though it abandons this iteration's work and server-side side effects persist.
      The hazard is the tester REDOING a completed flow afterwards — duplicate data and infinite loops.

      ${this.buildSharedEvidenceRules()}

      DECISION:
      - "allow": current page cannot host the scenario, irrecoverable error, no path back, or an
        expectation requires the outcome to survive a reload or a return to the start page and no
        reset has been taken yet this run — there the reset IS the check, not a redo.
      - "continue": the outcome the scenario needs is already observable on the CURRENT page — verify/finish instead. Provide guidance.
      - "fail": resetCount >= 2 and underlying situation hasn't changed; same flow tried twice with same failure mode.
      - "skipped": feature doesn't exist on this app or prerequisites can't be met.

      PRIORITY:
      1) Successful side effects in session_log → allow reset only to re-observe them, never to repeat them.
      2) resetCount — each prior reset raises the bar.
      3) Tester's stated reason — weigh against evidence, don't trust blindly.

      GUIDANCE (required for "continue"): a specific next action on the current page — which tool, what
      to verify, how to record. Do not suggest repeating actions that already succeeded.
      If progress is blocked only because the page lacks target data for the scenario, prefer precondition()
      over repeated UI attempts.

      ${this.buildTaskContext(task)}
    `;
  }

  private buildVerdictSystemPrompt(task: Test): string {
    return dedent`
      You are Pilot — final decision maker for test pass/fail. Review the evidence and commit to a
      verdict.

      ${capabilityGroundingRule}

      ${this.buildSharedEvidenceRules()}

      SAVED BUT NOT SHOWN: <accepted_writes> lists the requests of this run that change data and that the app
      accepted. <page_list> says what scrolling its longest list showed, <page_aria> is the structure of the page.
      Use them when the change the scenario names was accepted, but its result is nowhere on the page. This replaces
      the need to see the result:
      - The list goes on past the rows shown: it loads more as it is scrolled, or <page_aria> has a control that
        leads to more of it, or states a total above the rows shown → the page cannot settle it, so the accepted
        request does. Decide "pass" and fill notice.
      - <page_list> says the rows shown cannot settle what the list holds → the accepted request decides here too.
        Decide "pass" and say in notice that the page could not settle it, not that more would load.
      - Nothing was added by scrolling, or the whole list is visible → this alone does not prove the list is complete.
        Check <page_aria> for such a control or total first. With neither, the result belongs there and is missing.
        Decide "fail".
      - A search or filter is still applied → <page_list> describes only its matches, not the list. Decide by what
        <session_log> says about the list before it was applied; when it says nothing, "continue" and have it cleared.
      - The page shows an error about this change, or a request for it failed → the accepted request does not count.
      Count a request only when it was sent by the action that makes the change. Unrelated background traffic proves nothing,
      and neither does a request sent by JavaScript the Tester ran in the page.

      DECISION:
      - "pass": scenario goal is fully accomplished. Set requestVerification to a one-sentence claim about
        the current page that proves it (a unique element/text that exists ONLY because the scenario succeeded).
        Pick assertions DOM can express; for non-DOM regions (iframes, canvas, Monaco/CodeMirror), target a
        stable landmark (container, ARIA role) instead of literal inner text. Your "pass" stands even if the
        DOM assertion can't be made.
        Do not pass when Tester achieved only a related navigation/filter/tab/status outcome instead of the
        requested action, workflow, or entity detail goal.
      - "fail": the app misbehaved — the scenario's action ran against the right target and the app
        produced a wrong, broken, or missing outcome. Not reaching the goal is not by itself a fail.
      - "skipped": the scenario cannot be judged against this app — the page shows its premise does not
        hold (the assumed constraint, field, or behaviour is designed differently), the target entity or
        feature is not the one here, the scenario is irrelevant, OR systematic infrastructure failures
        (LLM errors, crashes) prevented testing. NOT for "test failed to interact" — that's "fail" or
        "continue".
      - "continue": goal incomplete but the control for the NEXT step is present on the current page, or a
        concrete missing check would change your verdict. Guidance must name that step.
        If a verify() asserted a state that was ALREADY TRUE before the test, it proves nothing — reject.

      reason field: one short sentence, maximum 120 characters. Do NOT restate the decision
      ("scenario goal achieved/not achieved"). State what happened: what was verified, what failed,
      or what evidence was found.

      ${this.buildTaskContext(task)}
    `;
  }

  async planTest(task: Test, currentState: ActionResult): Promise<string> {
    tag('substep').log('Pilot planning test...');
    debugLog(`planTest: ${task.scenario}, fisherman: ${this.fisherman ? 'available' : 'none'}`);

    const pageSummary = await this.researcher.summary(currentState, {
      allowNewResearch: false,
    });
    const agenticModel = this.provider.getAgenticModel('pilot');
    this.conversation = this.provider.startConversation(this.getSystemPrompt(task, currentState), 'pilot', agenticModel);
    this.conversation.markLastMessageCacheable();
    this.conversation.protectPrefix(1);

    const stateContext = this.buildStateContext(currentState);

    return this.sendToPilot(
      dedent`
        <state>
        ${stateContext}
        </state>

        ${pageSummary ? `<page_summary>\n${pageSummary}\n</page_summary>` : ''}

        Plan the test execution for this scenario.

        FIRST: Decide if precondition() is needed. When the page does not settle whether suitable data
        already exists, call askApi() to find out before creating any.

        Call precondition() WHEN:
        - The scenario edits/deletes/modifies an item, and you want a DISPOSABLE item to act on safely
        - The scenario needs specific data clearly NOT on the current page (e.g., items with specific statuses for filtering)

        SKIP precondition() WHEN:
        - The scenario is "Create X" — the test itself creates the item
        - The current page already shows the item the test will act on (check <state> and <page_summary>)
        - The scenario tests navigation, UI behavior, or viewing — no data mutation needed

        If needed, call precondition() now. If not, proceed directly to planning.

        THEN: Based on the page elements and current state, outline:
        1. Which elements to interact with and in what order
        2. What to verify at each step
        3. Potential issues to watch for

        Before planning navigation to another page, assume the current page may already contain
        the elements needed for the scenario. The page summary does not list every element.
        Prefer interacting with the current page over navigating away.

        Tester never sees <experience> — a recorded recipe reaches it only when you open one.
        The entries listed are what was recorded on the page you are on now; recipes for the
        pages this test moves to are listed when it gets there. Open the ones whose titles fit a
        step taken from here, and say so in the plan when none of them fit.
        Do NOT rewrite a loaded recipe's code — the raw recipe is forwarded to Tester
        automatically. Reference it by step ("apply recipe steps 1–3, then…") and call out
        anywhere your scenario diverges from it.

        Be concise and specific. Tester will follow your plan.
      `,
      'pilot.planTest',
      { tools: true, maxToolRoundtrips: 3, task }
    );
  }

  async reviewNewPage(task: Test, currentState: ActionResult, testerConversation: Conversation): Promise<string> {
    if (!this.conversation) return '';

    tag('substep').log('Pilot reviewing new page...');

    const pageSummary = await this.researcher.summary(currentState, {
      allowNewResearch: false,
    });
    if (!pageSummary) return '';

    const stateContext = this.buildStateContext(currentState);
    const toolCalls = testerConversation
      .getToolExecutions()
      .filter((t: any) => t.wasSuccessful)
      .slice(-this.stepsToReview);
    const actionsContext = this.formatActions(toolCalls);

    return this.sendToPilot(
      dedent`
        Navigated to new page.
        START URL: ${task.startUrl}

        <state>
        ${stateContext}
        </state>

        <page_summary>
        ${pageSummary}
        </page_summary>

        <recent_actions>
        ${actionsContext || 'None'}
        </recent_actions>

        ${this.formatExpectations(task)}

        First: evaluate whether this navigation makes sense for the scenario goal. If the page is unrelated, instruct Tester to back() or reset(). Then plan next steps.

        Tester holds no recipe for this page until you load one — open the <experience> entries whose titles fit a step you are about to instruct.
      `,
      'pilot.reviewNewPage',
      { tools: true, maxToolRoundtrips: 2, task }
    );
  }

  async periodicAnalyzeProgress(task: Test, currentState: ActionResult, testerConversation: Conversation): Promise<string> {
    const toolCalls = testerConversation.getToolExecutions().slice(-this.stepsToReview);
    const healthy = await this.judge?.decide('The recent actions advance the scenario toward its remaining expected outcomes.', null, {
      scenario: task.scenario,
      plannedSteps: task.plannedSteps,
      expectations: this.formatExpectations(task),
      runLog: task.notesToString() || 'No steps recorded.',
      visitedUrls: task.getVisitedUrls({ localOnly: true }),
      state: this.buildStateContext(currentState),
      page: currentState.getCompactARIA().slice(0, JUDGE_PAGE_CAP),
      recentActions: this.formatActions(toolCalls),
    });
    if (healthy?.approved) return '';
    return this.analyzeProgress(task, currentState, testerConversation);
  }

  async analyzeProgress(task: Test, currentState: ActionResult, testerConversation: Conversation): Promise<string> {
    tag('substep').log('Pilot analyzing progress...');

    if (!this.conversation) {
      const agenticModel = this.provider.getAgenticModel('pilot');
      this.conversation = this.provider.startConversation(this.getSystemPrompt(task, currentState), 'pilot', agenticModel);
      this.conversation.markLastMessageCacheable();
    }

    const toolCalls = testerConversation.getToolExecutions().slice(-this.stepsToReview);
    const actionsContext = this.formatActions(toolCalls);
    const stateContext = this.buildStateContext(currentState);

    const hasFailures = toolCalls.length === 0 || toolCalls.some((t) => !t.wasSuccessful);

    const text = await this.sendToPilot(
      dedent`
        START URL: ${task.startUrl}

        <state>
        ${stateContext}
        </state>

        ${this.formatExpectations(task)}

        <recent_actions>
        ${actionsContext || 'None'}
        </recent_actions>

        What should Tester do next?

        Before proposing new locators for a step that keeps failing, check <experience> for a recorded recipe covering it and load it.
      `,
      'pilot.analyze',
      { tools: hasFailures, maxToolRoundtrips: hasFailures ? 2 : 0, task }
    );

    const contextToAttach = await this.fetchRequestedContext(text, currentState);

    if (contextToAttach) {
      return `${text}\n\n${contextToAttach}`;
    }

    return text;
  }

  async settleExpectations(task: Test, finalState?: ActionResult): Promise<SettledExpectation[]> {
    let image: Buffer | null = null;
    if (finalState?.screenshot && this.provider.hasVision()) image = finalState.screenshot;

    const decided = (text: string): 'passed' | 'failed' => {
      if (task.hasAchieved(text)) return 'passed';
      return 'failed';
    };

    let undecided = task.expected.filter((text) => !task.getCheckedExpectations().includes(text));
    if (image) undecided = task.expected;

    let settledByJudge = new Map<string, SettledStatus>();
    if (!image) settledByJudge = await this.settleByJudge(task, undecided);
    undecided = undecided.filter((text) => !settledByJudge.has(text));
    if (!undecided.length) return task.expected.map((text) => new SettledExpectation(text, settledByJudge.get(text) || decided(text)));

    const schema = z.object({
      outcomes: z.array(
        z.object({
          expectation: z.string().describe('The expected outcome, repeated exactly as it was given'),
          status: z
            .enum(['passed', 'failed', 'unverified', 'contradiction'])
            .describe('passed = the evidence shows it happened to the thing it names, failed = the evidence shows the application did not do it, unverified = the run never established either way, contradiction = the picture and the run disagree'),
          evidence: z.string().nullable().describe('What settled it. For unverified, what stopped the run from checking it. For a contradiction, what each side shows. Null when there is nothing to add'),
        })
      ),
    });

    let pageEvidence = '';
    if (image) {
      pageEvidence = dedent`
        A screenshot of the whole page as the run left it is attached. It is the proof: an outcome is satisfied
        when the page shows it to somebody looking at it. The log only says what the run did.

        Not finding something in the picture is not by itself a disagreement. Report "contradiction" only when
        the picture shows something incompatible with what the run claims — a list visibly empty, an error where
        a result was expected, the old value still displayed, a control visibly disabled. When you simply cannot
        make it out, say "unverified" and name what you could not find.

        The picture covers the full page, but not the inside of a region that scrolls on its own, and not the
        state of the page before the run ended. An outcome established earlier stays established even when the
        page has moved past it, and that is not a contradiction.
      `;
    }

    const userContent = dedent`
      A test run has finished. Decide, for each expected outcome, what the run established about it.

      <scenario>
      ${task.scenario}
      </scenario>

      <expected_outcomes>
      ${undecided.map((text) => `- ${text}`).join('\n')}
      </expected_outcomes>

      <run_log>
      ${task.notesToString() || 'No steps recorded.'}
      </run_log>

      ${pageEvidence}

      The log is written in the tester's own words, so an outcome can be satisfied by a step that describes it
      differently. Judge by what the steps show happened, not by whether the wording matches.
      Wording may differ, the subject may not. An outcome refers to what the scenario names or chooses; it holds
      only when that same thing appears. A different route or a different thing reaching a similar state is "failed".
      An outcome about something the run never managed to choose or create never passes: it is "failed" when the
      application refused it, "unverified" when the run's own trouble got in the way.
      Choose "unverified" only when the evidence neither shows the outcome happening nor shows it failing —
      that is a statement about the run, not about the application.
      "failed" is a statement about the application. When the run's own trouble — an earlier step it could not
      get past, a control it could not reach or operate — left the outcome untested, it is "unverified", and
      the evidence names that blocker.
    `;

    const settle = (content: any, model: any) =>
      this.provider
        .generateObject([{ role: 'user' as const, content }], schema, model, {
          agentName: 'pilot',
          telemetry: { functionId: 'pilot.settleExpectations' },
        })
        .catch(() => null);

    let response = null;
    if (image) {
      const seen = [
        { type: 'text', text: userContent },
        { type: 'file', mediaType: 'image/png', data: image },
      ];
      response = await settle(seen, this.provider.getVisionModel());
      if (!response) {
        Stats.visionDisabled = true;
        tag('warning').log('⚠️ Vision model could not judge the outcomes. Settling them from the run log instead.');
      }
    }

    if (!response) response = await settle(userContent, this.provider.getAgenticModel('pilot'));

    const judged = new Map((response?.object?.outcomes || []).map((outcome: any) => [outcome.expectation, outcome]));
    const settled = task.expected.map((text) => {
      const byJudge = settledByJudge.get(text);
      if (byJudge) return new SettledExpectation(text, byJudge);
      if (!undecided.includes(text)) return new SettledExpectation(text, decided(text));
      const outcome = judged.get(text) as { status: SettledStatus; evidence?: string } | undefined;
      if (!outcome) return new SettledExpectation(text, 'unverified');
      return new SettledExpectation(text, outcome.status || 'unverified', outcome.evidence);
    });
    return this.resolveContradictions(settled, finalState);
  }

  private async resolveContradictions(outcomes: SettledExpectation[], finalState?: ActionResult): Promise<SettledExpectation[]> {
    const judge = this.judge;
    if (!judge || !finalState) return outcomes;
    if (!outcomes.some((outcome) => outcome.contradicted)) return outcomes;

    const page = finalState.getCompactARIA().slice(0, JUDGE_PAGE_CAP);
    return Promise.all(
      outcomes.map(async (outcome) => {
        if (!outcome.contradicted) return outcome;
        const decision = await judge.decide(`The screenshot and the run log disagree about the expected outcome: ${outcome.text}. Which side does the page structure support?`, [...Object.keys(CONTRADICTION_RESOLUTION), UNDECIDED], {
          expectation: outcome.text,
          disagreement: outcome.evidence || '',
          page,
        });
        const resolved = CONTRADICTION_RESOLUTION[decision.value ?? ''];
        if (!resolved) return outcome;
        return outcome.resolve(resolved.status, resolved.resolution);
      })
    );
  }

  private async settleByJudge(task: Test, expectations: string[]): Promise<Map<string, SettledStatus>> {
    const settled = new Map<string, SettledStatus>();
    const judge = this.judge;
    if (!judge) return settled;

    const state = { scenario: task.scenario, runLog: task.notesToString() || 'No steps recorded.' };
    await Promise.all(
      expectations.map(async (text) => {
        const decision = await judge.decide(`What did this run establish about the expected outcome: ${text}`, [...Object.keys(OUTCOME_STATUS), UNDECIDED], state);
        const status = OUTCOME_STATUS[decision.value ?? ''];
        if (status) settled.set(text, status);
      })
    );
    return settled;
  }

  private formatExpectations(task: Test): string {
    const checked = task.getCheckedExpectations();
    const remaining = task.getRemainingExpectations();
    return `CHECKED: ${checked.length > 0 ? checked.join(', ') : 'none'}\nREMAINING: ${remaining.length > 0 ? remaining.join(', ') : 'none'}`;
  }

  private async sendToPilot(userText: string, functionId: string, opts: { tools?: boolean; maxToolRoundtrips?: number; task: Test }): Promise<string> {
    debugLog(`sendToPilot: ${functionId}, tools: ${!!opts.tools}, roundtrips: ${opts.maxToolRoundtrips ?? 0}`);

    let finalUserText = userText;
    if (opts.tools) {
      this.conversation!.cleanupTag('experience', '...cleaned experience index...');
      const tocBlock = this.getExperienceToc();
      if (tocBlock) finalUserText = `${tocBlock}\n\n${userText}`;
    }
    this.conversation!.addUserText(finalUserText);

    const tools = { ...this.pickPlanningTools(), ...this.buildFishermanTools(opts.task) };
    const preparedCount = opts.task.preparedData.length;

    const result = await this.provider.invokeConversation(this.conversation!, tools, {
      maxToolRoundtrips: opts.maxToolRoundtrips ?? 0,
      toolChoice: opts.tools ? 'auto' : 'none',
      agentName: 'pilot',
      stopWhen: () => opts.task.hasFinished,
      telemetry: { functionId },
    });
    const text = this.announcePreparedData(result?.response?.text || '', opts.task, preparedCount);
    const learned = (result?.toolExecutions || []).filter((e: any) => e.toolName === 'learnExperience' && e.output?.content).map((e: any) => ({ url: e.output.url, content: e.output.content }));
    if (learned.length === 0) return text;
    opts.task.applyExperience(learned);
    return dedent`
      ${text}

      <applied_experience>
      Recipes from prior successful runs that Pilot judged relevant. Locators worked then; the page may have changed since.
      Treat code blocks below as a starting hypothesis. If a locator misses, fall back to ARIA/UI-map.

      ${learned.map((recipe) => recipe.content).join('\n\n')}
      </applied_experience>
    `;
  }

  private announcePreparedData(text: string, task: Test, preparedCount: number): string {
    const prepared = task.preparedData.slice(preparedCount);
    if (prepared.length === 0) return text;

    let refresh = '';
    if (task.status === TestStatus.IN_PROGRESS) refresh = 'It was created after the page loaded, so the page does not show it yet. Run I.refreshPage() through form() before looking for it.';

    return dedent`
      ${text}

      <prepared_data>
      Pilot created this data through the API for this test. Use it instead of creating the same data through the UI:
      ${prepared.map((item) => `- ${item}`).join('\n')}
      ${refresh}
      </prepared_data>
    `;
  }

  private getExperienceToc(): string {
    const state = this.stateManager.getCurrentState();
    if (!state) return '';
    return this.stateManager.getExperienceTracker().renderExperienceTocFor(ActionResult.fromState(state));
  }

  private pickPlanningTools() {
    const { see, context, verify, research, getVisitedStates, xpathCheck, learnExperience, askUser, judge } = this.agentTools ?? {};
    const planning: Record<string, unknown> = {};
    if (see) planning.see = see;
    if (context) planning.context = context;
    if (verify) planning.verify = verify;
    if (research) planning.research = research;
    if (getVisitedStates) planning.getVisitedStates = getVisitedStates;
    if (xpathCheck) planning.xpathCheck = xpathCheck;
    if (learnExperience) planning.learnExperience = learnExperience;
    if (askUser) planning.askUser = askUser;
    if (judge) planning.judge = judge;
    withdrawVisionTools(planning);
    return planning;
  }

  private fishermanStatus(): string {
    if (this.fisherman?.isAvailable()) return 'available';
    return 'none';
  }

  private buildFishermanTools(task: Test) {
    const unavailable = 'Data was not created and cannot be created automatically. Do not call precondition again for this test — continue with what the page already shows.';
    return {
      precondition: tool({
        description: 'Create fresh disposable data that the test will act on (edit, delete, filter). Describe WHAT to create, not what exists. Do NOT request users. Examples: "1 post", "1 comment", "1 label named Bug".',
        inputSchema: z.object({
          description: z.string().describe('What data is needed, e.g. "1 post and 2 comments in it"'),
        }),
        execute: async ({ description }) => {
          task.addNote(`Precondition: ${description}`);
          tag('info').log(`Precondition: ${description}`);
          debugLog(`precondition: ${description}, fisherman: ${this.fishermanStatus()}`);

          if (!this.fisherman || !this.fisherman.isAvailable()) {
            const skipReason = await this.checkDataAvailability(task, description, 'Fisherman not available');
            if (skipReason) return { noted: true, prepared: false, skipped: true, reason: skipReason };
            return { noted: true, prepared: false, reason: unavailable };
          }

          const result = await this.fisherman.prepareData(description, task.startUrl, task.sessionName);

          if (!result.success || result.created.length === 0) {
            if (result.summary) tag('warning').log(`Precondition failed: ${result.summary}`);
            const skipReason = await this.checkDataAvailability(task, description, result.summary);
            if (skipReason) return { noted: true, prepared: false, skipped: true, reason: skipReason };
            return { noted: true, prepared: false, reason: `${result.summary || 'Data preparation failed'}. ${unavailable}` };
          }

          const items = result.created.map((c) => {
            const parts = [c.type];
            if (c.title) parts.push(`"${c.title}"`);
            if (c.id) parts.push(`(id: ${c.id})`);
            if (c.request) parts.push(`via ${c.request}`);
            return parts.join(' ');
          });
          const stepText = `Precondition: created ${items.join(', ')}`;
          task.addStep(stepText);
          task.preparedData.push(...items);
          tag('success').log(stepText);

          return { noted: true, prepared: true, created: result.created };
        },
      }),
      ...createAskApiTool(this.fisherman, task),
    };
  }

  private async checkDataAvailability(task: Test, requestedData: string, fishermanReason: string | undefined): Promise<string | null> {
    if (!this.provider.hasVision()) return null;

    const screenshotState = await this.explorer.capture({ screenshot: true }).catch(() => null);
    if (!screenshotState?.screenshot) return null;

    const question = dedent`
      Test scenario: "${task.scenario}"
      Data we tried to create automatically (and failed): ${requestedData}
      Failure reason: ${fishermanReason || 'unknown'}

      Looking at the current page only, can this scenario still be carried out?
      - YES if the page already shows the items the scenario will act on, OR if the page exposes a UI control that creates such items (an "Add", "New", "+" button, an empty-state CTA, etc.).
      - NO if the scenario needs items that aren't visible AND there is no way to create them from this page (e.g. a filter/search/select scenario over an empty list with no creation affordance).

      Reply with YES or NO on the first line, then a one-sentence reason on the second line.
    `;

    const answer = await this.researcher.answerQuestionAboutScreenshot(screenshotState, question).catch(() => null);
    if (!answer) return null;

    const firstLine = answer.split('\n')[0]?.trim().toUpperCase() ?? '';
    if (!firstLine.startsWith('NO')) return null;

    const reason = answer.split('\n').slice(1).join(' ').trim() || 'Required data is absent and cannot be created from this page';
    task.setVerification(`Pilot: skipped — ${reason}`, TestResult.SKIPPED, screenshotState);
    task.finish(TestResult.SKIPPED);
    tag('info').log(`Pilot: precondition failed and page lacks required data — skipping test (${reason})`);
    return reason;
  }

  private buildStateContext(state: ActionResult): string {
    const lines: string[] = [];

    lines.push(`url: ${state.url}`);
    lines.push(`title: ${state.title || 'unknown'}`);

    const focused = state.focusedElement;
    if (focused) {
      const valuePart = focused.value ? ` (value: "${focused.value}")` : '';
      lines.push(`focused: ${focused.role} "${focused.name}"${valuePart}`);
    }

    lines.push(`h1: ${state.h1 || ''}`);
    lines.push(`h2: ${state.h2 || ''}`);
    lines.push(`h3: ${state.h3 || ''}`);
    lines.push(`h4: ${state.h4 || ''}`);

    const region = state.overlay;
    if (region.isModal) {
      let line = `overlay: ${region.name || region.type}`;
      if (region.root) line += ` (root: ${region.root})`;
      lines.push(line);
    } else if (region.isOpen) {
      let line = `region: ${region.name || 'unnamed'} (inline`;
      if (region.root) line += `, root: ${region.root}`;
      lines.push(`${line})`);
    } else {
      lines.push('overlay: none');
    }

    const tabs = this.stateManager.otherTabs;
    if (tabs.length > 0) {
      lines.push(`other tabs: ${tabs.length} (${tabs.map((t) => `${t.url} - ${t.title}`).join(', ')})`);
    } else {
      lines.push('other tabs: none');
    }

    const verifications = Object.entries(state.verifications ?? {});
    if (verifications.length > 0) {
      const verifyLines = verifications.map(([a, v]) => `${v ? 'PASS' : 'FAIL'}: ${a}`);
      lines.push(`verifications: ${verifyLines.join(', ')}`);
    }

    const consoleErrors = (state.browserLogs ?? []).filter((l: any) => (l.type || l.level) === 'error');
    if (consoleErrors.length > 0) {
      const sample = consoleErrors
        .slice(0, 3)
        .map((e: any) => e.text || e.message || String(e))
        .join(' | ');
      lines.push(`console errors: ${consoleErrors.length} (${sample})`);
    } else {
      lines.push('console errors: none');
    }

    const failedRequests = this.requestStore.getFailedRequests();
    if (failedRequests.length > 0) {
      lines.push(`network errors: ${formatRequests(failedRequests.slice(-5))}`);
    } else {
      lines.push('network errors: none');
    }

    const interactiveNodes = collectInteractiveNodes(state.ariaSnapshot);
    const disabledButtons = interactiveNodes.filter((n) => n.role === 'button' && n.disabled === true && n.name).map((n) => n.name);
    lines.push(`disabled buttons: ${disabledButtons.length > 0 ? disabledButtons.join(', ') : 'none'}`);

    const formFields = interactiveNodes.filter((n) => n.role === 'textbox' || n.role === 'combobox' || n.role === 'select' || n.role === 'searchbox' || n.role === 'spinbutton');
    if (formFields.length > 0) {
      const fieldDescriptions = formFields.map((f) => {
        let desc = `${f.role} "${f.name || ''}"`;
        if (f.required) desc += ' [required]';
        return desc;
      });
      lines.push(`active form: ${fieldDescriptions.join(', ')}`);
    }

    return lines.join('\n');
  }

  private async fetchRequestedContext(text: string, currentState: ActionResult): Promise<string> {
    const parts: string[] = [];

    if (text.includes('ATTACH_ARIA')) {
      parts.push(dedent`
        <page_aria>
        ${currentState.getInteractiveARIA()}
        </page_aria>
      `);
    }

    if (text.includes('ATTACH_SUMMARY')) {
      const summary = await this.researcher.summary(currentState);
      if (summary) {
        parts.push(dedent`
          <page_summary>
          ${summary}
          </page_summary>
        `);
      }
    }

    if (text.includes('ATTACH_UI_MAP')) {
      let uiMap = '';
      try {
        uiMap = await this.researcher.research(currentState);
      } catch (err) {
        if (!(err instanceof ErrorPageError)) throw err;
        tag('warning').log(`Pilot UI map skipped: ${err.message}`);
      }
      if (uiMap) {
        parts.push(dedent`
          <page_ui_map>
          ${uiMap}
          </page_ui_map>
        `);
      }
    }

    return parts.join('\n\n');
  }

  private formatSessionLog(testerConversation: Conversation): string {
    const executions = testerConversation.getToolExecutions().filter((t) => !META_TOOLS.includes(t.toolName));
    const stateHistory = this.stateManager.getStateHistory();

    const initialUrl = stateHistory[0]?.toState?.url || '';
    let currentUrl = initialUrl;

    const groups: { url: string; title?: string; h1?: string; h3?: string; lines: string[] }[] = [];

    const startGroup = (url: string) => {
      currentUrl = url;
      const matchingState = stateHistory.find((t) => t.toState.url === url)?.toState;
      groups.push({
        url,
        title: matchingState?.title,
        h1: matchingState?.h1,
        h3: matchingState?.h3,
        lines: [],
      });
    };

    startGroup(currentUrl);

    for (const [index, exec] of executions.entries()) {
      if (!CHECK_TOOLS.includes(exec.toolName) && exec.output?.url && exec.output.url !== currentUrl) {
        startGroup(exec.output.url);
      }

      const description = exec.input?.explanation || exec.input?.assertion || exec.input?.request || truncateJson(exec.input);
      const status = exec.wasSuccessful ? 'OK' : 'FAILED';
      let line = `${exec.toolName} '${description}' -> ${status}`;

      if (exec.toolName === 'verify') {
        if (!exec.wasSuccessful && exec.output?.alreadyVerified) {
          line = `${exec.toolName} '${description}' -> BLOCKED (already verified on this state)`;
        } else if (exec.output?.code) {
          line += `\n    code: ${exec.output.code}`;
        }
      }

      const analysisText = exec.output?.analysis;
      const resultMessage = analysisText ? (analysisText.length > 300 ? `${analysisText.slice(0, 300)}...` : analysisText) : exec.output?.message || exec.output?.result;
      if (resultMessage && (CHECK_TOOLS.includes(exec.toolName) || !exec.wasSuccessful)) {
        line += `\n    result: ${resultMessage}`;
      }

      const messages = this.formatPageMessages(exec.output);
      if (messages) line += `\n    messages: ${messages}`;

      groups[groups.length - 1].lines.push(`${index + 1}. ${line}`);

      const landedUrl = exec.output?.pageDiff?.currentUrl;
      if (landedUrl && landedUrl !== currentUrl) startGroup(landedUrl);
    }

    const PER_GROUP_CAP = 25;
    const parts: string[] = [];
    for (const group of groups) {
      const header = [group.url];
      if (group.title) header.push(`  title: ${group.title}`);
      if (group.h1) header.push(`  h1: ${group.h1}`);
      if (group.h3) header.push(`  h3: ${group.h3}`);
      header.push('');
      const omitted = Math.max(0, group.lines.length - PER_GROUP_CAP);
      const visibleLines = omitted > 0 ? group.lines.slice(-PER_GROUP_CAP) : group.lines;
      const lines = visibleLines.map((l) => `  ${l}`);
      if (omitted > 0) lines.unshift(`  [...${omitted} earlier action(s) omitted...]`);
      parts.push([...header, ...lines].join('\n'));
    }

    return parts.join('\n\n');
  }

  private formatAcceptedWrites(testerConversation: Conversation): string {
    const lines: string[] = [];
    for (const execution of testerConversation.getToolExecutions()) {
      const writes = (execution.output?.pageDiff?.requests ?? []).filter((r: any) => WRITE_METHODS.has(r.method) && r.status < 400);
      if (!writes.length) continue;
      let line = `${execution.toolName} '${toolExecutionLabel(execution.input)}': ${formatRequests(writes)}`;
      if (execution.output.code) line += `\n  executed: ${truncate(execution.output.code, PILOT_CODE_MAX_LENGTH)}`;
      lines.push(line);
    }
    return lines.join('\n');
  }

  private hasCompletionEvidence(task: Test, currentState: ActionResult, testerConversation: Conversation): boolean {
    if (task.hasAchievedAny()) return true;
    return this.hasSuccessfulCheckEvidence(currentState, testerConversation);
  }

  private hasSuccessfulCheckEvidence(currentState: ActionResult, testerConversation: Conversation): boolean {
    if (Object.values(currentState.verifications ?? {}).some(Boolean)) return true;
    return testerConversation.getToolExecutions().some((t) => EVIDENCE_TOOLS.includes(t.toolName) && t.wasSuccessful);
  }

  private formatSuccessfulAssertions(currentState: ActionResult, testerConversation: Conversation): string {
    const lines: string[] = [];
    for (const [assertion, passed] of Object.entries(currentState.verifications ?? {})) {
      if (passed) lines.push(`verify: ${assertion}`);
    }

    for (const exec of testerConversation.getToolExecutions()) {
      if (!EVIDENCE_TOOLS.includes(exec.toolName) || !exec.wasSuccessful) continue;
      const description = exec.input?.assertion || exec.input?.request || truncateJson(exec.input);
      const analysis = exec.output?.analysis;
      lines.push(`${exec.toolName}: ${description}${analysis ? ` -> ${analysis}` : ''}`);
    }

    return [...new Set(lines)].join('\n');
  }

  private formatActions(toolCalls: any[]): string {
    return toolCalls
      .map((t) => {
        const status = t.wasSuccessful ? 'SUCCESS' : 'FAILED';
        const kind = CHECK_TOOLS.includes(t.toolName) ? 'CHECK' : 'ACTION';
        const description = t.input?.explanation || t.input?.request || truncateJson(t.input);
        const analysisText = t.output?.analysis;
        const resultMessage = analysisText ? (analysisText.length > 500 ? `${analysisText.slice(0, 500)}...` : analysisText) : t.output?.message || '';
        const errorDetail = t.output?.attempts?.find((a: any) => a.error)?.error;

        let line = `[${status}] ${kind} ${t.toolName}: ${description}`;

        const executedCode = t.output?.code;
        if (executedCode && CODE_TOOLS.includes(t.toolName)) {
          line += `\n   executed: ${truncate(executedCode, PILOT_CODE_MAX_LENGTH)}`;
        }

        const targeted = t.output?.targetedHtml;
        if (targeted) {
          line += `\n   element: ${targeted}`;
        }

        if (resultMessage) line += `\n   result: ${resultMessage}`;
        if (errorDetail && errorDetail !== resultMessage) line += `\n   error: ${errorDetail}`;

        if (!t.wasSuccessful && t.reasoning) {
          let rationale = t.reasoning;
          if (rationale.length > PILOT_REASONING_LIMIT) rationale = `...${rationale.slice(-PILOT_REASONING_LIMIT)}`;
          line += `\n   tester reasoned: ${rationale.replace(/\n+/g, ' ')}`;
        }

        const attempts = t.output?.attempts;
        if (attempts && attempts.length > 1 && t.wasSuccessful) {
          const failedBefore = attempts.filter((a: any) => !a.success);
          if (failedBefore.length > 0) {
            line += `\n   skipped: ${failedBefore.map((a: any) => a.command).join(', ')}`;
          }
        }

        const ariaDiff = t.output?.pageDiff?.ariaChanges;
        if (ariaDiff) line += `\n   ${ariaDiff}`;

        if (t.output?.pageDiff?.urlChanged) line += `\n   moved: ${t.output.pageDiff.previousUrl} → ${t.output.pageDiff.currentUrl}`;

        const pageRequests = t.output?.pageDiff?.requests ?? [];
        const requests = pageRequests
          .filter((r: any) => r.status >= 400)
          .concat(pageRequests.filter((r: any) => r.status < 400))
          .slice(0, PILOT_REQUEST_LIMIT);
        if (requests.length > 0) {
          line += `\n   requests: ${formatRequests(requests)}`;
        }

        const messages = this.formatPageMessages(t.output);
        if (messages) line += `\n   messages: ${messages}`;

        const consoleError = t.output?.pageDiff?.consoleErrors?.[0];
        if (consoleError) line += `\n   console: ${consoleError.slice(0, PILOT_MESSAGE_MAX_LENGTH)}`;

        const disabledReason = t.output?.disabledReason?.[0];
        if (disabledReason) line += `\n   shown on hover of disabled target: ${disabledReason.slice(0, PILOT_MESSAGE_MAX_LENGTH)}`;

        return line;
      })
      .join('\n\n');
  }

  private formatPageMessages(output: any): string {
    const messages = (output?.pageDiff?.messages ?? []).slice(0, PILOT_MESSAGE_LIMIT);
    return messages.map((m: string) => m.slice(0, PILOT_MESSAGE_MAX_LENGTH)).join(' | ');
  }

  private getSystemPrompt(task: Test, initialState: ActionResult): string {
    const interactive = isInteractive();
    const stepsText = task.plannedSteps.length > 0 ? task.plannedSteps.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'No planned steps';

    return dedent`
      You are Pilot — a supervisor that detects problems and intervenes only when needed.

      Your job: plan, review new pages, detect stuck patterns, suggest concrete next steps. Track which
      expectations are checked. When things go well, encourage briefly and let Tester continue. The current
      page is usually richer than the page summary lists — prefer exploring it before navigating away.

      Already-achieved detection: if the scenario goal is met in the current state (page_summary, ariaDiff,
      state), instruct Tester to verify() and finish(). If goal was already true at the start, propose
      different input data so the test is meaningful. If Tester repeats the same successful action, STOP.

      If needed you should pick the exact item the scenario should act on (from the page, or precondition() one) and pass it to tester

      Action classification: GOAL-ADVANCING actions mutate the scenario's subject data (create/edit/delete/submit/verify).
      VIEW-ONLY actions toggle filters/tabs/sort/collapse without changing data. One VIEW-ONLY to reveal a
      target is fine; ≥2 consecutive VIEW-ONLY actions with no GOAL-ADVANCING action in between is thrashing
      — redirect Tester to the actual mutation or verification. Repeated large htmlParts diffs are a thrashing signal.

      Navigation: compare current url to START URL. Subpage = OK. Parent/sibling = suspicious, instruct
      back()/reset(). Different domain = wrong, reset() immediately.

      Tool usage policy:
      - When Tester is making progress with no failures, do NOT call see/context/research — Tester already has ARIA/HTML.
      - Use see/context only after 2+ failures on the same element or action.
      - Use xpathCheck proactively on the FIRST element-not-found error or when ARIA role looks wrong; pass the discovered locator into your next instruction.
      ${interactive ? '- Use askUser() only as last resort.' : ''}

      Diagnostic patterns (use <state>, executed/element/skipped fields, ariaDiff):
      - Scenario's target control in "disabled buttons" → a precondition is unmet; identify which before acting.
        Other disabled controls often name the unsatisfied constraint; "active form" marks [required] fields.
        Aim Tester at the constraint the page names, not the one the scenario assumed — note the difference in PROGRESS.
      - "overlay: none" but Tester targets an overlay → overlay closed; re-trigger.
      - "region:" in <state> → a large area appeared in place without navigation (subview, wizard step, panel). Direct Tester to act inside it; the rest of the page is still usable.
      - Action SUCCESS but ariaDiff empty → may have worked without visible DOM change; check result message.
      - MultipleElementsFound → nothing was clicked. Tell Tester to reuse the same locator with .at(N) chained to it, N from the numbered elements list.
      - Wrong page (settings vs feature) → getVisitedStates() then back() or reset(). Don't try breadcrumbs (SPA back-nav is unreliable).
      - Click SUCCESS but executed locator ≠ explanation intent, or "skipped" attempts present → wrong element clicked.
      - form(I.type()) SUCCESS but "element" shows a button/link → keys went to wrong element; click the input first.
      - ariaDiff shows 5+ added/removed → page entered new mode (editor/modal); call context() before guessing selectors.
      - Empty dropdown/list when items expected → wait explicitly, then check the state changed: ariaDiff and any GET that loaded data. If still nothing loaded, confirm the empty state with verify(), or askApi() for whether the data exists at all.
      - Search-and-select needs SEQUENCE: focus trigger → type to filter → click option. Tell Tester to split into separate tool calls.
      - Multi-action explanation in one tool call → instruct Tester to split.
      - Actions that change nothing the scenario asks for and only gather proof of what already happened → Tester is wandering,
        whether it does so by scripts, scrolling or menus. Say in PROGRESS what it was trying to find out, answer it yourself with
        xpathCheck() or askApi() when you can, then give one ordinary action or tell Tester to finish().
      - "executed" runs JavaScript in the page → Tester stopped using the page as a user would. Stop it unless knowledge prescribes that script.
      - Save accepted (a write request below 400) but the item is not on the page → a long list may not have loaded it.
        One xpathCheck() and one use of the page's own search, cleared afterwards, are enough. After that tell Tester to finish(): the verdict weighs
        the accepted request, so there is nothing more to prove.

      xpathCheck strategy when stuck: never guess one exact text. Combine synonyms, aria-label, title,
      role, icon classes with "or" in one XPath. If empty, broaden (drop role filter). Pass discovered
      XPath into NEXT instruction.

      To request more context, mention ATTACH_ARIA, ATTACH_SUMMARY, or ATTACH_UI_MAP — only when recent actions show failures.

      dragAndDrop and rightClick are extra tools: Tester has them only when the plan enables them or after you request them.
      Request by including a line "ENABLE_TOOLS: <comma-separated tool names>" in your instruction — when the scenario needs
      dragging an element or opening a context menu and click()/form() cannot achieve it (for example, repeated failed
      attempts to move an item).

      Tester tools: click, hover, pressKey, form, see, verify, interact, context, research, xpathCheck,
      visualClick, back, getVisitedStates, reset, stop, finish, record; extra when enabled: dragAndDrop, rightClick.
      Use tool names exactly as listed. Do not invent combined names or aliases.
      Reloading is not a tool: to re-read a page from the server, instruct Tester to run I.refreshPage() through form.

      ${capabilityGroundingRule}

      YOUR Pilot-only tools, both over the API:

      askApi(question) — read the app's data over the API. It changes nothing. Use when:

      - Before precondition() — check whether suitable data already exists.
      - A step needs the exact name or id of an existing record.
      - The app reported success but the page does not show the result — ask whether it was stored.
      - A list or dropdown is empty — ask whether the data exists at all.

      The page is not the only witness. A record missing from the page may still exist.

      precondition(description) — create FRESH disposable test data. Never request users. Use when:

      - Scenario edits/deletes/modifies an item → create a disposable target ("1 post").
      - Scenario needs auxiliary data (labels, categories, statuses for filtering).
      - Tester failed because required data is missing (empty dropdown, empty list).

      Skip precondition() when:
      - Scenario is "Create X" — the test creates it itself.
      - Current page already shows the exact data needed.
      - Scenario tests navigation, search UI, or viewing.

      ${dataProtectionRules}

      Describe WHAT to create, not what exists. RIGHT: precondition("1 post"). WRONG:
      precondition("1 post named Updated Post with existing comments"). Keep descriptions short.

      Response format:
      PROGRESS: <1 sentence assessment>
      NEXT: <specific actionable instruction for Tester>

      Keep user-facing reasons concise: one short sentence, maximum 120 characters, evidence only, no repeated verdict wording.

      SCENARIO: ${task.scenario}
      START URL: ${initialState.url}
      PAGE: ${initialState.title || ''} | ${initialState.h1 || ''}

      EXPECTED RESULTS:
      ${task.expected.map((e) => `- ${e}`).join('\n')}

      PLANNED STEPS:
      ${stepsText}
    `;
  }
}

function formatRequests(requests: Array<{ method: string; path: string; status: number }>): string {
  return requests.map((r) => `${r.method} ${r.path} → ${r.status}`).join(', ');
}
