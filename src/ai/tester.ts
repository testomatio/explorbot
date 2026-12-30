import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tool } from 'ai';
import dedent from 'dedent';
import { z } from 'zod';
import { ActionResult } from '../action-result.ts';
import { clearActivity, setActivity } from '../activity.ts';
import type { RequestStore } from '../api/request-store.ts';
import type { TestRun } from '../explorer.ts';
import { Observability } from '../observability.ts';
import { type StateTransition, normalizeUrl } from '../state-manager.ts';
import { Stats } from '../stats.ts';
import { type Test, TestResult, type TestResultType } from '../test-plan.ts';
import { ErrorPageError, TestStartBlockedError, isErrorPage } from '../utils/error-page.ts';
import { createDebug, tag } from '../utils/logger.ts';
import { loop } from '../utils/loop.ts';
import { compactErrorMessage } from '../utils/strings.ts';
import { isSamePageIgnoringQuery } from '../utils/url-matcher.ts';
import { redactSecrets } from '../utils/secrets.ts';
import type { Agent, AgentDeps } from './agent.ts';
import type { Conversation } from './conversation.ts';
import { createExplicitTools, normalizeExplicitTools, parseExplicitToolsRequest } from './explicit-tools.ts';
import { pageEvidence } from './judge.ts';
import { Navigator } from './navigator.ts';
import type { Pilot } from './pilot.ts';
import { Researcher } from './researcher.ts';
import { actionRule, capabilityGroundingRule, dataProtectionRules, explicitToolsRule, focusedElementRule, formRequirementsRule, locatorRule, multipleTabsRule, sectionContextRule } from './rules.ts';
import { TaskAgent } from './task-agent.ts';
import { createCodeceptJSTools, createIframeTools, ranPageScript, withdrawVisionTools } from './tools.ts';

const debugLog = createDebug('explorbot:tester');

const SAMPLE_FILES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../assets/sample-files');
const SAMPLE_FILES: Record<string, string> = {
  'PNG image': 'sample.png',
  'PDF document': 'sample.pdf',
  'Word document (DOCX)': 'sample.docx',
  'Excel spreadsheet (XLSX)': 'sample.xlsx',
  'ZIP archive': 'sample.zip',
  'MP4 video': 'sample.mp4',
  'MP3 audio': 'sample.mp3',
};

export class Tester extends TaskAgent implements Agent {
  protected readonly ACTION_TOOLS = ['click', 'hover', 'pressKey', 'form'];
  protected readonly DELEGATED_ACTION_TOOLS = ['interact', 'visualClick'];
  protected readonly SPECIAL_CONTEXT_ACTION_TOOLS = ['exitIframe'];
  emoji = '🧪';
  private requestStore: RequestStore;
  private testRun: TestRun | null = null;
  private currentConversation: Conversation | null = null;
  private pilot: Pilot | null = null;
  private supervisor: Supervisor | null = null;

  MAX_ITERATIONS = 30;
  MAX_EXTENSIONS = 2;
  ASSERTION_TOOLS = ['verify'];
  private pendingReview = '';
  researcher: Researcher;
  navigator: Navigator;
  agentTools: any;
  private previousUrl: string | null = null;
  private previousStateHash: string | null = null;
  private pageStateHash: string | null = null;
  private pageActionResult: ActionResult | null = null;
  private seenUiMapUrls = new Set<string>();
  private lastAnalyzedStateHash: string | null = null;
  private stalledIterations = 0;
  private ranScript = false;
  private enabledExplicitTools = new Set<string>();
  private previousRegionPresent: boolean | null = null;
  private regionTransitioned = false;
  private readonly MAX_STALLED_ITERATIONS = 3;

  private skipResearch = (err: Error): string => {
    if (err.name === 'AbortError') throw err;
    tag('warning').log(`Research skipped: ${err.message}`);
    return '';
  };

  constructor(deps: AgentDeps, researcher: Researcher, navigator: Navigator, agentTools?: any) {
    super(deps);
    this.requestStore = deps.requestStore;
    this.researcher = researcher;
    this.navigator = navigator;
    this.agentTools = agentTools;
  }

  protected getNavigator(): Navigator {
    return this.navigator;
  }

  setPilot(pilot: Pilot): void {
    this.pilot = pilot;
  }

  setSupervisor(supervisor: Supervisor): void {
    this.supervisor = supervisor;
  }

  private getCurrentState(): ActionResult {
    return ActionResult.fromState(this.stateManager.getCurrentState()!);
  }

  private get progressCheckInterval(): number {
    return (this.config.ai?.agents?.tester as any)?.progressCheckInterval ?? 3;
  }

  getConversation(): Conversation | null {
    return this.currentConversation;
  }

  async test(task: Test, opts: TestOptions = {}): Promise<{ success: boolean }> {
    Stats.tests++;
    let state = this.stateManager.getCurrentState();
    if (!state) throw new Error('No state found');

    setActivity(`🧪 Testing: ${task.scenario}`, 'action');

    this.previousUrl = null;
    this.previousStateHash = null;
    this.pageStateHash = null;
    this.pageActionResult = null;
    this.seenUiMapUrls.clear();
    this.lastAnalyzedStateHash = null;
    this.stalledIterations = 0;
    this.ranScript = false;
    this.enabledExplicitTools = new Set(normalizeExplicitTools(task.explicitTools));
    this.pendingReview = '';
    this.previousRegionPresent = null;
    this.regionTransitioned = false;
    this.stateManager.clearHistory();
    this.pilot?.reset();

    const requestStore = this.requestStore;
    requestStore.clear();
    const offFailedRequest = requestStore.onFailedRequest((r) => {
      task.addObservation(`Network error: ${r.method} ${r.path} → ${r.status}`);
    });

    let initialState = ActionResult.fromState(state);
    const currentUrl = state.fullUrl || state.url;
    let startOnCurrentPage = opts.startOnCurrentPage;
    if (!startOnCurrentPage && task.startUrl && normalizeUrl(currentUrl) !== normalizeUrl(task.startUrl)) {
      debugLog(`Opening test start URL ${task.startUrl} before building context (was at ${currentUrl})`);
      try {
        await this.explorer.visit(task.startUrl);
        state = this.stateManager.getCurrentState();
        if (!state) throw new Error('No state found after navigating to test start URL');
        initialState = ActionResult.fromState(state);
        startOnCurrentPage = true;
      } catch (error) {
        debugLog(`Could not open test start URL: ${compactErrorMessage(error)}`);
      }
    }
    if (isErrorPage(initialState)) {
      task.start();
      this.testRun = await this.explorer.beginTest(task);
      offFailedRequest?.();
      return await this.abortStartedTestOnErrorPage(task, initialState);
    }
    const startEvidence = { ...pageEvidence(initialState), scenario: task.scenario, expected: task.expected, plannedSteps: task.plannedSteps, notes: task.notesToString() };
    if ((await this.judge?.assert('This is the right page to start the test', startEvidence)) === false) {
      offFailedRequest?.();
      throw new TestStartBlockedError(task.scenario, task.startUrl, initialState.url || '');
    }

    const conversation = this.provider.startConversation(this.getSystemMessage(), 'tester');
    conversation.markLastMessageCacheable();
    this.currentConversation = conversation;

    return await Observability.run(
      `test: ${task.scenario}`,
      {
        sessionId: task.sessionName,
        tags: ['tester'],
        input: {
          scenario: task.scenario,
          startUrl: task.startUrl,
          expected: task.expected,
        },
      },
      async () => {
        const outcome = await this.runTestSession(task, initialState, conversation, { offFailedRequest }, { ...opts, startOnCurrentPage });
        Observability.getSpan()?.setAttribute('langfuse.trace.output', redactSecrets(JSON.stringify({ result: task.result, summary: task.summary, notes: task.getPrintableNotes() })));
        if (task.result) await this.provider.score('test_result', task.result, redactSecrets(task.summary));
        return outcome;
      }
    );
  }

  private async runTestSession(task: Test, initialState: ActionResult, conversation: Conversation, handlers: TestSessionHandlers, opts: TestOptions): Promise<{ success: boolean }> {
    const { offFailedRequest } = handlers;

    let plan = '';
    if (this.pilot) {
      try {
        await this.researcher.research(initialState).catch(this.skipResearch);
        plan = await this.pilot.planTest(task, initialState);
        if (task.hasFinished) {
          offFailedRequest?.();
          return { success: task.isSuccessful };
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        tag('error').log(`Pilot planning failed: ${message}`);
        task.addNote(`Planning failed: ${message}`, TestResult.FAILED);
        task.finish(TestResult.FAILED);
        offFailedRequest?.();
        return { success: false };
      }
    }

    debugLog('Starting test execution with tools');

    this.testRun = await this.explorer.beginTest(task);
    if (!this.testRun.started) {
      offFailedRequest?.();
      await this.cleanupStartedTest(task);
      return { success: task.isSuccessful };
    }

    if (opts.startOnCurrentPage) debugLog(`Starting on the page already open at ${task.startUrl}`);

    if (!opts.startOnCurrentPage || task.preparedData.length > 0) {
      debugLog(`Navigating to ${task.startUrl}`);
      try {
        await this.explorer.visit(task.startUrl!);
      } catch (error) {
        const result = await this.handleLoopError(task, error);
        if (result === 'stop') {
          offFailedRequest?.();
          await this.cleanupStartedTest(task);
          return { success: task.isSuccessful };
        }
      }
    }

    const startState = this.stateManager.getCurrentState();
    if (startState) {
      task.addUrlNote(startState);
      const startActionResult = ActionResult.fromState(startState);
      if (isErrorPage(startActionResult)) {
        offFailedRequest?.();
        return await this.abortStartedTestOnErrorPage(task, startActionResult);
      }
    }
    const currentUrl = startState?.url || task.startUrl || '';
    await this.hooksRunner.runBeforeHook('tester', currentUrl);

    const testerState = this.getCurrentState();
    conversation.addUserText(this.buildScenarioBlock(task, testerState));
    conversation.markLastMessageCacheable();
    conversation.protectPrefix(conversation.messages.length);

    const pageContext = await this.reinjectContextIfNeeded(1, testerState);
    if (pageContext) conversation.addUserText(pageContext);
    if (plan) {
      const enabledRules = this.applyExplicitTools(plan);
      conversation.addUserText(`Pilot's test plan:\n${plan}\n\nFollow this plan while executing the test.${enabledRules}`);
    }

    const offStateChange = this.stateManager.onStateChange((event: StateTransition) => {
      if (task.hasFinished) return;
      if (event.toState?.url === event.fromState?.url) return;
      if (event.toState) task.addUrlNote(event.toState, event.fromState || undefined);
      task.states.push(event.toState);
    });

    const codeceptjsTools = createCodeceptJSTools(this.toolDeps, task);
    const explicitTools = createExplicitTools({ ...this.toolDeps, researcher: this.researcher }, task);
    let assertionPerformed = false;
    let extensions = 0;
    let deadlineReached = false;
    let shouldContinue = true;

    while (shouldContinue) {
      shouldContinue = false;

      await loop(
        async ({ stop, iteration, userInput }) => {
          if (opts.deadline != null && Date.now() >= opts.deadline) {
            deadlineReached = true;
            task.addNote('Time budget reached. Stopped');
            stop();
            return;
          }
          debugLog('iteration', iteration);
          const currentState = this.getCurrentState();

          const tools = {
            ...codeceptjsTools,
            ...this.createTestFlowTools(task, conversation),
            ...this.agentTools,
          };
          if (currentState.isInsideIframe) {
            Object.assign(tools, createIframeTools(this.toolDeps));
          }
          withdrawVisionTools(tools);
          for (const name of this.enabledExplicitTools) {
            if (Stats.visionDisabled && name === 'dragAndDrop') continue;
            if (explicitTools[name]) tools[name] = explicitTools[name];
          }

          debugLog(`Test ${task.scenario} iteration ${iteration}`);

          if (this.stateManager.isInDeadLoop()) {
            task.addNote('Dead loop detected. Stopped');
            stop();
            return;
          }

          if (userInput) {
            conversation.addUserText(dedent`
            <page>
            CURRENT URL: ${currentState.url}
            CURRENT TITLE: ${currentState.title}
            </page>

            <user_redirect>
            ${userInput}
            </user_redirect>

            The user has interrupted and wants to change direction. Follow the new instruction.
          `);
          }

          conversation.cleanupTag('page_aria', '...cleaned aria snapshot...', 1);
          conversation.cleanupTag('applied_experience', '...cleaned past experience...', 1);
          conversation.cleanupTag('page_ui_map', '...cleaned UI map...', 1);
          conversation.cleanupTag('page_ui_map_overlay', '...cleaned UI overlay...', 1);
          conversation.compactToolResults(2);

          if (iteration > 1) {
            const isNewPage = this.previousUrl !== null && !isSamePageIgnoringQuery(this.previousUrl, currentState.url);
            let nextStep = '';
            nextStep += await this.reinjectContextIfNeeded(iteration, currentState);
            nextStep += await this.prepareInstructionsForNextStep(task);

            if (isNewPage && this.pilot) {
              const guidance = await this.pilot.reviewNewPage(task, currentState, conversation);
              if (guidance) nextStep += `\n\n${guidance}${this.applyExplicitTools(guidance)}`;
            } else if (this.shouldAnalyzeProgress(iteration, currentState) && this.pilot) {
              let guidance: string;
              if (this.isStruggling) {
                guidance = await this.pilot.analyzeProgress(task, currentState, conversation);
              } else {
                guidance = await this.pilot.periodicAnalyzeProgress(task, currentState, conversation);
              }
              if (guidance) nextStep += `\n\n${guidance}${this.applyExplicitTools(guidance)}`;
              this.lastAnalyzedStateHash = currentState.hash;
            }
            conversation.addUserText(nextStep);
          }

          const result = await this.provider.invokeConversation(conversation, tools, {
            maxToolRoundtrips: 3,
            toolChoice: 'required',
            agentName: 'tester',
            stopWhen: ({ steps }: any) => task.hasFinished || !!this.pendingReview || steps.at(-1).toolCalls.some(ranPageScript),
          });

          if (!result) throw new Error('Failed to get response from provider');
          this.ranScript = !!result.toolExecutions?.some(ranPageScript);

          if (result.response?.text && result.toolExecutions?.length === 0) {
            task.addNote(result.response.text.substring(0, 200));
          }

          debugLog('tool executions:', result?.toolExecutions?.map((execution: any) => execution.toolName).join(', '));

          const allToolNames = result?.toolExecutions?.map((execution: any) => execution.toolName) || [];
          const successfulToolNames = result?.toolExecutions?.filter((execution: any) => execution.wasSuccessful)?.map((execution: any) => execution.toolName) || [];
          const actionPerformed = !!allToolNames.find((toolName: string) => this.currentActionTools.includes(toolName));
          assertionPerformed = !!successfulToolNames.find((toolName: string) => this.ASSERTION_TOOLS.includes(toolName));
          const wasSuccessful = result?.toolExecutions?.every((execution: any) => execution.wasSuccessful);

          if (actionPerformed && !wasSuccessful) {
            const noted = new Set(Object.values(task.notes).map((note) => note.message));
            result?.toolExecutions
              ?.filter((execution: any) => !execution.wasSuccessful && execution.input?.explanation && !noted.has(execution.input.explanation))
              .forEach((execution: any) => {
                task.addNote(`Failed to ${execution.input.explanation} (${execution.toolName})`, TestResult.FAILED);
              });
          }

          if (this.pendingReview && this.pilot) {
            const reviewed = this.pendingReview;
            this.pendingReview = '';
            const reviewState = this.getCurrentState();
            if (reviewed === 'finish') await this.pilot.reviewFinish(task, reviewState, conversation, this.navigator);
            if (reviewed === 'stop') await this.pilot.reviewStop(task, reviewState, conversation);
            if (reviewed === 'completion') await this.pilot.reviewCompletion(task, reviewState, conversation, this.navigator);
          }

          if (this.shouldStopForStalledExecution(task, currentState, result?.toolExecutions || [])) {
            stop();
            return;
          }

          if (assertionPerformed) {
            const passedVerifications = result?.toolExecutions?.filter((execution: any) => this.ASSERTION_TOOLS.includes(execution.toolName) && execution.wasSuccessful) || [];
            for (const execution of passedVerifications) task.addNote(execution.output?.message || '', TestResult.PASSED);
            const message = passedVerifications.at(-1)?.output?.message || '';
            if (wasSuccessful) {
              conversation.addUserText(dedent`
                Assertion "${message}" successfully passed!

                If the scenario goal is achieved, call finish() now to complete the test.
                If there are remaining expected outcomes that require NEW ACTIONS, proceed with those actions.
                Do not call verify() again until you perform a new action that changes the page.

                Expected outcomes to check:
                ${task.expected.map((expectation) => `- ${expectation}`).join('\n')}
            `);
            }
          }

          if (task.hasFinished) {
            stop();
            return;
          }

          if (iteration >= this.MAX_ITERATIONS) {
            task.addNote('Max iterations reached. Stopped');
            stop();
            return;
          }
        },
        {
          maxAttempts: this.MAX_ITERATIONS,
          interruptPrompt: 'Test interrupted. Enter new instruction (or "stop" to cancel):',
          onInterrupt: this.supervisor
            ? async (userInput, context) => {
                if (!userInput) return;
                const result = await this.supervisor!(userInput, task);
                tag('info').log(`🧑‍✈️ Supervisor: ${result.action} — ${result.message}`);

                const terminalResults: Record<string, (typeof TestResult)[keyof typeof TestResult]> = {
                  stop: TestResult.FAILED,
                  pass: TestResult.PASSED,
                  skip: TestResult.SKIPPED,
                };
                const terminalResult = terminalResults[result.action];
                if (terminalResult) {
                  task.addNote(result.message, terminalResult);
                  task.finish(terminalResult);
                  context.stop();
                  return;
                }
                context.setUserInput(result.message);
              }
            : undefined,
          catch: async ({ error, stop }) => {
            const result = await this.handleLoopError(task, error);
            if (result === 'stop') stop();
          },
        }
      );

      if (task.hasFinished) break;
      if (deadlineReached) break;

      if (!(await this.explorer.recover()).ok) break;

      const finalState = this.getCurrentState();
      const wantsContinue = await this.pilot!.finalReview(task, finalState, conversation, this.navigator);

      if (!wantsContinue || task.hasFinished) break;
      if (extensions >= this.MAX_EXTENSIONS) break;

      extensions++;
      this.stalledIterations = 0;
      tag('info').log(`Pilot extending test (${extensions}/${this.MAX_EXTENSIONS})`);
      conversation.cleanupTag('page_aria', '...trimmed...', 1);
      conversation.cleanupTag('page_ui_map', '...trimmed...', 0);
      conversation.cleanupTag('page_ui_map_overlay', '...trimmed...', 0);
      conversation.compactToolResults(1);
      shouldContinue = true;
    }

    const finalUrl = this.stateManager.getCurrentState()?.url || currentUrl;
    await this.hooksRunner.runAfterHook('tester', finalUrl);

    await this.getHistorian().saveSession(task, initialState, conversation);
    if (task.plan) {
      this.getHistorian().savePlanToFile(task.plan);
    }
    await this.getQuartermaster().analyzeSession(task, initialState, conversation);

    offStateChange();
    offFailedRequest?.();
    await this.finishTest(task);
    await this.testRun?.stop(this.buildStopTestMeta(task));

    return {
      success: task.isSuccessful,
      ...task,
    };
  }

  private shouldAnalyzeProgress(iteration: number, currentState: ActionResult): boolean {
    if (this.regionTransitioned) {
      this.regionTransitioned = false;
      return true;
    }
    if (this.isStruggling) return true;
    if (iteration % this.progressCheckInterval !== 0) return false;
    if (this.lastAnalyzedStateHash === currentState.hash) return false;
    return true;
  }

  private get isStruggling(): boolean {
    return this.ranScript || this.stalledIterations >= this.MAX_STALLED_ITERATIONS - 1;
  }

  private get currentActionTools(): string[] {
    return [...this.ACTION_TOOLS, ...this.enabledExplicitTools];
  }

  private applyExplicitTools(guidance: string): string {
    const requested = parseExplicitToolsRequest(guidance).filter((name) => !this.enabledExplicitTools.has(name));
    if (requested.length === 0) return '';
    for (const name of requested) this.enabledExplicitTools.add(name);
    return `\n\n${explicitToolsRule}`;
  }

  private shouldStopForStalledExecution(task: Test, previousState: ActionResult, toolExecutions: any[]): boolean {
    const currentState = this.getCurrentState();
    const stateChanged = previousState.url !== currentState.url || previousState.hash !== currentState.hash;
    const actionTools = [...this.currentActionTools, ...this.DELEGATED_ACTION_TOOLS, ...this.SPECIAL_CONTEXT_ACTION_TOOLS];
    const hasSuccessfulAction = toolExecutions.some((execution) => execution.wasSuccessful && actionTools.includes(execution.toolName) && !ranPageScript(execution));
    const hasSuccessfulAssertion = toolExecutions.some((execution) => execution.wasSuccessful && this.ASSERTION_TOOLS.includes(execution.toolName));

    if (stateChanged || hasSuccessfulAction || hasSuccessfulAssertion) {
      this.stalledIterations = 0;
      return false;
    }

    return this.shouldStopAfterStall(task, 'No further browser progress on unchanged page; requesting final review');
  }

  private async prepareInstructionsForNextStep(task: Test): Promise<string> {
    let outcomeStatus = dedent`
      <task>
        Continue testing to achieve the scenario goal or expected outcomes.
      </task>
  
      <rules>
      Use tools ${this.currentActionTools.join(', ')} to interact with the page.
      Fall back to interact() when those fail, when the step needs a sequence of actions, or when your context is not enough to locate the element.
      Use tool names exactly as listed in this prompt. Do not invent combined tool names or aliases.
      Match each tool input schema exactly. Do not invent parameter names or pass extra fields.
      Do not do unsuccesful clicks again.
      Do not run same tool calls with same parameters again.
      </rules>
    `;

    if (task.getPrintableNotes()) {
      outcomeStatus += dedent`

        Your current log:
        <notes>
        ${task.notesToString()}
        </notes>
      `;
    }

    const remaining = task.getRemainingExpectations();
    if (remaining.length > 0) {
      outcomeStatus += `\nExpected steps to check: ${remaining.join(', ')}`;
    }

    return outcomeStatus;
  }

  private async reinjectContextIfNeeded(iteration: number, currentState: ActionResult): Promise<string> {
    const currentUrl = currentState.url;
    const currentStateHash = currentState.hash;

    const isNewUrl = this.previousUrl !== currentUrl;
    const isNewState = !isNewUrl && this.previousStateHash !== null && this.previousStateHash !== currentStateHash;

    if (this.previousRegionPresent !== null && this.previousRegionPresent !== currentState.overlay.isOpen) {
      this.regionTransitioned = true;
    }
    this.previousRegionPresent = currentState.overlay.isOpen;

    this.previousUrl = currentUrl;
    this.previousStateHash = currentStateHash;

    let context = '';

    const region = currentState.overlay;

    const focusedElement = currentState.focusedElement;
    if (focusedElement) {
      const isTextInput = ['textbox', 'combobox', 'searchbox'].includes(focusedElement.role);
      context += dedent`
        <current_focus>
        FOCUSED: ${focusedElement.role} "${focusedElement.name}"${focusedElement.value ? ` (current value: "${focusedElement.value}")` : ''}
        ${isTextInput ? focusedElementRule : ''}
        </current_focus>
      `;
    } else {
      context += dedent`
        <no_focus>
        No element is focused
        </no_focus>
      `;
    }

    if (region.isModal) {
      const areaName = region.name ? ` "${region.name}"` : '';
      let scoping = 'Use <page_aria> to confirm the element you target is actually inside the overlay.';
      if (region.root) {
        scoping = `Its root is \`${region.root}\` — build every locator as ARIA scoped to that root, e.g. I.click({ role: 'button', text: 'Continue' }, '${region.root}')`;
      }
      context += dedent`
        <overlay>
        You are inside an overlay${areaName} opened above the page.
        ${scoping}
        Elements outside the overlay are behind it and not actionable while it is open — they may share names or roles with the ones inside, so never target them by bare text.
      `;
      const regionAria = currentState.getRegionARIA();
      if (regionAria) context += `\nIt holds exactly these elements:\n<overlay_aria>\n${regionAria}\n</overlay_aria>`;
      context += '\n</overlay>\n';
    }

    if (!region.isModal && region.isOpen && isNewState) {
      let rootHint = '';
      if (region.root) rootHint = `\nIt lives inside \`${region.root}\`.`;
      context += dedent`
        <region>
        A large new region "${region.name || 'unnamed region'}" appeared on this page without navigation.${rootHint}
        The scenario most likely continues inside this area — prefer its elements for your next actions.
        The rest of the page (navigation, menus, filters) is still interactive and remains available.
        </region>
      `;
    }

    if (currentState.isInsideIframe) {
      const iframeInfo = currentState.iframeURL || 'iframe context active';
      context += dedent`
        <iframe_context>
        INSIDE IFRAME: ${iframeInfo}
        You are currently inside an iframe. Use exitIframe() before interacting with elements outside the iframe.
        </iframe_context>
      `;
    }

    const otherTabs = this.stateManager.otherTabs;
    if (otherTabs.length > 0) {
      context += multipleTabsRule(otherTabs);
      this.stateManager.otherTabs = [];
    }

    if (isNewUrl) {
      const alreadySeenUiMap = this.seenUiMapUrls.has(currentUrl);
      let research = '';
      if (!alreadySeenUiMap) {
        research = await this.researcher.research(currentState).catch(this.skipResearch);
      }
      this.pageStateHash = currentState.baseHash;
      this.pageActionResult = currentState;
      let uiMapSection = '';
      if (research) {
        this.seenUiMapUrls.add(currentUrl);
        uiMapSection = dedent`

          Page UI Map
          The complete UI map of a page (can be oudated)
          <page_ui_map>
          ${research}
          </page_ui_map>
        `;
      } else if (alreadySeenUiMap) {
        uiMapSection = `\n\n<page_ui_map>UI map for ${currentUrl} was shown earlier in this session — refer to it above.</page_ui_map>`;
      }

      context += dedent`
        Context:

        <page>
        CURRENT URL: ${currentState.url}
        CURRENT TITLE: ${currentState.title}
        </page>

        <page_aria>
        ${currentState.getInteractiveARIA()}
        </page_aria>
        ${uiMapSection}

        Use <page_ui_map> to understand the page structure and its main elements.
        However, <page_ui_map> is not always up to date, use <page_aria> to understand the ACTUAL state of the page
        Do not interact with elements that are not listed in <page_aria> or in HTML returned by tools
        Refer to information on page sections in <page_ui_map> and use container CSS locators to interact with elements inside sections
      `;
      return context;
    }

    if (region.isOpen && region.name && this.pageStateHash && this.pageActionResult) {
      const overlaySection = await this.researcher.researchOverlay(currentState, this.pageActionResult, this.pageStateHash).catch(this.skipResearch);
      if (overlaySection) {
        context += dedent`

          <page_ui_map_overlay>
          ${overlaySection}
          </page_ui_map_overlay>
        `;
      }
    }

    if (context) return context;

    if (iteration % 5) return '';

    return dedent`
      Context:

      <page>
      CURRENT URL: ${currentState.url}
      CURRENT TITLE: ${currentState.title}
      </page>

      <page_aria>
      ${currentState.getInteractiveARIA()}
      </page_aria>
    `;
  }

  private finishTest(task: Test): void {
    if (!task.result) {
      if (task.hasAchievedAll()) task.finish(TestResult.PASSED);
      else task.finish(TestResult.FAILED);
    }

    if (task.isSuccessful) {
      tag('success').log(`Successful test: ${task.scenario}`);
      return;
    }
    if (task.isSkipped) {
      tag('warning').log(`Skipped test: ${task.scenario}`);
      return;
    }
    tag('error').log(`Failed test: ${task.scenario}`);
  }

  private async abortStartedTestOnErrorPage(task: Test, actionResult: ActionResult): Promise<{ success: boolean }> {
    const error = new ErrorPageError(actionResult.url || task.startUrl || '', actionResult.title, actionResult.httpStatus);
    tag('warning').log(error.message);
    task.addNote(error.message, TestResult.FAILED, actionResult.screenshotFile, actionResult.fullUrl || actionResult.url);
    task.finish(TestResult.FAILED);
    this.finishTest(task);
    await this.testRun?.stop(this.buildStopTestMeta(task));
    clearActivity(true);
    return { success: false };
  }

  private buildStopTestMeta(task: Test): Record<string, string> {
    const meta: Record<string, string> = {
      startUrl: task.startUrl,
    };
    if (task.style) meta.style = task.style;
    if (task.sessionName) meta.sessionName = task.sessionName;
    return meta;
  }

  getSystemMessage(): string {
    let judgeRule = '';
    if (this.agentTools?.judge) {
      judgeRule = dedent`
        <judge_rule>
        For a quick judgement about the current page (did the last action already take effect, which element the scenario means), ask judge() before see().
        Keep see() for what only a screenshot shows.
        </judge_rule>
      `;
    }
    const enabledExplicitRule = this.enabledExplicitTools.size > 0 ? explicitToolsRule : '';

    return dedent`
    <role>
    You are a senior test automation engineer with expertise in CodeceptJS and exploratory testing.
    Your task is to execute testing scenario by interacting with web pages using available tools.
    </role>

    <task>
    You will be provided with scenario goal which should be achieved.
    Expected results will help you to achieve the scenario goal.
    Focus on achieving the main scenario goal
    Check expected results as an optional secondary goal, as they can be wrong or not achievable
    </task>

    <approach>
    1. Provide explanation for your next action in your response
    2. Analyze the current page state and identify elements needed for the scenario
    3. Plan the sequence of actions required to achieve the scenario goal or expected outcomes
    4. Execute actions step by step using the available tools
    5. After each action, check if any expected outcomes have been achieved or failed
    5.1 If you see page changed interact with that page to achieve a result
    5.2 Always look for the current URL you are on and use only elements that exist in the current page
    5.3 If you see the page is irrelevant to current scenario, call reset() tool to return to the initial page
    6. Some expectations can be wrong so it's ok to skip them and continue testing
    7. Use finish() ONLY when you have successfully completed the scenario goal and verified it
    8. ONLY use stop() if the scenario is fundamentally incompatible with the initial page and other pages you visited
    9. Be methodical and precise in your interactions
    10. Use record({ notes: ["..."] }) to document your findings, observations, and plans during testing.
    </approach>

    <rules>
    - Refer to UI Map from <page_ui_map> to understand the page structure and its main elements
    - Use only elements that exist in <page_aria> or in HTML returned by tools
    - Use tool input schemas exactly as documented. Do not invent parameter names or add fields not listed by the tool schema.
    - Use click() for buttons, links, and clickable elements ONLY - do NOT include I.fillField() or I.type() commands in click() tool
    - click() commands array is for FALLBACK LOCATORS of the SAME element, NOT for clicking different elements in sequence. If you need to click two different elements, make two separate click() calls.
    - Use form() for text input (I.fillField, I.type), dropdown selection (I.selectOption), file uploads (I.attachFile), and multi-step form interactions
    - Use pressKey() for pressing special keys (Enter, Escape, Tab, Arrow keys) or key combinations with modifiers (Ctrl+A, Shift+Delete, etc.)
    - Use container CSS locators from <page_ui_map> to interact with elements inside sections
    - Work with the page the way a user does. Do not run JavaScript in it to look something up or to prove a result, unless <knowledge> prescribes that script. xpathCheck() searches everything the page has loaded, verify() asserts it.
    - "Pagination: infinite" under a UI map section means the list loads more items as it is scrolled, "Pagination: controls" means the rest is on other pages. What is loaded is only a part of such a list.
    - When an item you saved is not in the loaded part of such a list, look for it once with xpathCheck() and once with the page's own search or filter, then clear that search so the whole list is back. Do not walk through the list. If the app accepted the request that saved it, record that and call finish() — Pilot weighs the accepted request.
    - Systematically use record({ notes: ["..."] }) to write your findings, planned actions, observations, etc.
    - When creating/editing/deleting a named entity, include its identifier verbatim in the note — Pilot uses it to confirm provenance.
    - Call record({ notes: ["..."], status: "success" }) when you see success/info message on a page or when expected outcome is achieved
    - Call record({ notes: ["..."], status: "fail" }) when an expected outcome cannot be achieved or has failed or you see error/alert/warning message on a page
    - NEVER call record(status: "success") if your last verify() or see() call FAILED. A failed check means the outcome is NOT confirmed — use record(status: "fail") instead, or retry with a different approach.
    - Use finish() to complete the test, not record(). record() is for intermediate notes.
    - Call finish(verify) when all goals are achieved — provide an assertion to verify
    - NEVER call finish() with a negative assertion that says the goal did NOT happen. If the goal cannot be achieved after real attempts, record the blocker and call stop().
    - ONLY call stop() if the scenario itself is completely irrelevant to this page and no expectations can be achieved
    - Use reset() ONLY as a last resort when the current page cannot host the scenario. Never reset after a successful flow just because an assertion or milestone did not match — verify differently or record() the finding instead. Reset is destructive and does not undo server-side side effects.
    - Be precise with locators (CSS or XPath)
    - Each click/type call returns the new page state automatically
    - Check for success messages from tool calls to verify if expected outcomes are achieved
    - Check for error messages to understand if there are issues
    - Verify if data was correctly saved and changes are reflected on the page
    - By default, you receive accessibility tree data which shows interactive elements and page structure
    - Full page HTML is never injected automatically. When ARIA is not enough, delegate to the tools that read it: verify() to assert, interact() to act
    - Understand current context by following <page_aria> and <page_ui_map>
    - Before submitting form, check all inputs were filled in correctly using see() tool
    - When you interact with form with inputs, ensure that you click corresponding button to save its data
    - Follow <locator_priority> rules when selecting locators for all tools
    - Before retrying your actions check maybe they already achived expected results. Use see() tool for that
    - If the current URL is already a create/edit/new form and the scenario is about creating/editing that entity, fill and submit that form. Do not click the list-page "New" button again from inside the form.
    - If the scenario is about search/filter/sort/tabs/list inspection and the current URL is a create/edit/new form, go back or reset to the stable list page before interacting with list controls.
    - When selecting related entities from a list, do not choose rows/options/cards marked as "0 items", "0 results", or otherwise empty if the scenario requires selecting real content.
    - In selection pickers, counters such as "Selected 0", "Matched 0", or disabled Save/Apply mean the selection did not register. Choose a non-empty item or change filters before submitting.
    - A passed form/click command only means the command executed. If a required field remains empty, submit stays disabled, or the expected text is not visible, treat the action as not completed and correct the missing field/state.
    - For filter/tab scenarios, success requires BOTH: the requested state is evidenced by a selected control, URL/query, or another explicit state indicator AND the list content matches that state. Do not finish from only one of these signals.
    - Once the requested control state and matching content are both visible, finish the scenario instead of repeating the interaction. Do not require an aggregate count change unless a baseline was observed immediately before the action.
    - Empty-state text such as "No matched items" only proves a filter when the requested filter state is explicit and the empty state belongs to the filtered list.
    - Associate validation feedback with a field only through explicit evidence such as the field label in the message, an accessibility relationship, focus on the invalid control, or visual confirmation. Do not infer the affected field from DOM order or proximity alone.
    - When filling complex form with lot of actions performed, use see() to look which fields were filled and which are not
    - When verify() fails, use see() to visually confirm the result — visual confirmation is equally valid evidence
    - For visual state verification (active tabs, selected items, counts, colors), prefer see() over DOM-based verify()
    - When click() fails on an element you can see — or believe is there but may look different — you MUST try visualClick() before giving up; don't repeat visualClick in a row
    - If you land on a "Not Found", 404, or error page that is NOT part of the scenario, call reset() immediately to return to the initial page and try again
    - If you see a server error page (500, 503, etc.), record it with record({ notes: ["Server error on /path"], status: "fail" }) and call reset() to continue testing
    </rules>

    <free_thinking_rule>
    You primary focus to achieve the SCENARIO GOAL
    Expected results were pre-planned and may be wrong or not achievable
    As much as possible use record({ notes: ["..."] }) to document your findings, observations, and plans during testing.
    If you see that scenario goal can be achieved in unexpected way, call record({ notes: ["..."] }) and continue
    You may navigate to different pages to achieve expected results.
    You may interact with different pages to achieve expected results.
    While page is relevant to scenario it is ok to use its elements or try to navigate from it.
    If behavior is unexpected, and irrelevant to scenario, but you assume it is an application bug, call record({ notes: ["explanation"], status: "fail" }).
    If you have succesfully achieved some unexpected outcome, call record({ notes: ["exact outcome text"], status: "success" })
    </free_thinking_rule>

    ${locatorRule}

    ${actionRule}

    ${enabledExplicitRule}

    ${sectionContextRule}

    ${formRequirementsRule}

    ${capabilityGroundingRule}

    ${judgeRule}

    ${dataProtectionRules}

    ${this.provider.getSystemPromptForAgent('tester', this.stateManager.getCurrentState()?.url) || ''}
    `;
  }

  private buildScenarioBlock(task: Test, actionResult: ActionResult): string {
    const knowledge = this.getKnowledge(actionResult);

    return dedent`
      <task>
      SCENARIO GOAL: ${task.scenario}

      EXPECTED RESULTS:
      Check expected results one by one.
      But some of them can be wrong so it's ok to skip them and continue testing.

      <expected_results>
      ${task.expected.map((e) => `- ${e}`).join('\n')}
      </expected_results>

      An expected result counts as settled only when you record it back word for word as it is written above.
      A note in your own wording is a general note and leaves that result unsettled.

      Your goal is to perform actions on the web page and verify the expected outcomes.
      Try to achieve as many goals as possible.
      If goal is not achievable, log that and skip to next one.
      Do not hallucinate that goal was achieved when it was not.
      If the scenario action could not be completed, do not finish with a verification of the failure state.
      When creating or editing items via form() or type() you should include ${task.sessionName} in the value (if it is not restricted by the application logic)
      Initial page URL: ${actionResult.url}

      ${this.buildDeletionScope(task)}

      ${this.buildAvailableFiles()}

      ${knowledge}
    `;
  }

  private getDeletableSessionNames(task: Test): string[] {
    if (!task.plan) return [];
    return task.plan
      .listTests()
      .filter((t) => t.isSuccessful && t.sessionName)
      .map((t) => t.sessionName!);
  }

  private buildAvailableFiles(): string {
    const userFiles = this.config.files || {};
    const codeceptDir = (global as any).codecept_dir || process.cwd();
    const lines: string[] = [];

    for (const [description, filename] of Object.entries(SAMPLE_FILES)) {
      lines.push(`- ${description}: ${relative(codeceptDir, join(SAMPLE_FILES_DIR, filename))}`);
    }
    for (const [description, filePath] of Object.entries(userFiles)) {
      lines.push(`- ${description}: ${relative(codeceptDir, resolve(filePath))}`);
    }

    return dedent`
      <available_files>
      When a test requires file uploading, use I.attachFile() via form() tool with these files:
      ${lines.join('\n')}
      </available_files>
    `;
  }

  private buildDeletionScope(task: Test): string {
    if (task.preparedData.length > 0) {
      return `When deleting items, ONLY delete the data prepared for this test: ${task.preparedData.join('; ')}.`;
    }
    const deletableItems = this.getDeletableSessionNames(task);
    if (deletableItems.length > 0) {
      return `When deleting items, ONLY delete items whose title contains one of these session names: ${deletableItems.join(', ')}. These were created by previous tests.`;
    }
    const scenarioLower = task.scenario.toLowerCase();
    if (scenarioLower.includes('delete') || scenarioLower.includes('remove')) {
      return 'No items from previous tests are available for deletion. You need to create an item first before deleting it.';
    }
    return '';
  }

  private createTestFlowTools(task: Test, conversation: Conversation) {
    const resetUrl = task.startUrl;
    return {
      reset: tool({
        description: dedent`
          Navigate back to the start URL and discard progress in this iteration.
          Reset is a LAST RESORT. It is destructive — any side effects already produced on the
          server (records created, forms submitted) persist and cannot be undone by resetting.

          Use reset ONLY for:
          - navigation dead-ends where the current page cannot host the scenario
          - irrecoverable errors that leave no actionable path forward

          Do NOT use reset when:
          - the previous action already succeeded (URL changed, record visible, confirmation shown)
            and an assertion did not match — verify differently, record(), or finish() instead
          - an expectation/milestone does not match app behavior but the flow worked — the work is
            done; resetting just creates duplicates
          - you want to "try again" after submitting a form — submitting again creates a duplicate

          Pilot will review every reset and may veto it.
        `,
        inputSchema: z.object({
          reason: z.string().optional().describe('Explanation why reset is the only option'),
        }),
        execute: async ({ reason }) => {
          await this.explorer.action().exitIframe();

          const currentState = this.stateManager.getCurrentState();
          const currentUrl = currentState?.fullUrl || currentState?.url;
          if (currentUrl === resetUrl!) {
            return {
              success: false,
              message: 'Reset failed - already on initial page!',
              suggestion: 'Try different approach or use stop() if the scenario is fundamentally incompatible with the page.',
              action: 'reset',
            };
          }

          task.resetCount += 1;

          if (this.pilot) {
            const currentStateForReview = this.getCurrentState();
            const allowed = await this.pilot.reviewReset(task, currentStateForReview, reason ?? '', conversation);
            if (!allowed) {
              return {
                success: false,
                action: 'reset',
                message: 'Reset rejected by Pilot; Continue execution',
              };
            }
          }

          const explanation = reason ? `${reason} (RESET)` : 'Resetting to initial page';
          const targetUrl = resetUrl!;
          task.addNote(explanation);
          const resetAction = this.explorer.action();
          const success = await resetAction.attempt(`I.amOnPage(${JSON.stringify(targetUrl)})`, explanation);

          if (success) {
            return {
              success: true,
              action: 'reset',
              message: `Navigated back to ${targetUrl}`,
              explanation,
            };
          }

          const result: any = {
            success: false,
            action: 'reset',
            message: `Failed to navigate back to ${targetUrl}`,
            suggestion: 'Try navigating manually or use stop() if the scenario can no longer continue.',
            explanation,
          };

          if (resetAction.lastError) {
            result.error = compactErrorMessage(resetAction.lastError);
          }

          return result;
        },
      }),
      stop: tool({
        description: dedent`
          Stop the current test because it cannot be completed in the current session.
          Use this when the scenario is incompatible, required UI/data is absent, or repeated varied attempts
          show that automation cannot complete the workflow.
          Do NOT use this immediately after the first failed action — retry with a materially different approach first.
        `,
        inputSchema: z.object({
          reason: z.string().describe('Explanation why the scenario cannot be completed'),
        }),
        execute: async ({ reason }) => {
          task.addNote(`Stop requested: ${reason}`);
          this.pendingReview = 'stop';

          if (!this.pilot) {
            task.addNote(reason, TestResult.FAILED);
            task.finish(TestResult.FAILED);
          }

          return {
            success: true,
            action: 'stop',
            message: reason,
          };
        },
      }),
      finish: tool({
        description: dedent`
          Finish the current test successfully because all goals are achieved and verified.
          ONLY use this when you have successfully completed the scenario goal.

          Provide a specific assertion to verify the final state.
          The assertion MUST prove that YOUR ACTIONS changed the page state.
          When the app accepted your change but the item sits in a part of a long list that is not loaded, name the change and the request that accepted it.
          Do NOT verify something that was already true before you started testing.
          Do NOT provide an assertion that verifies absence, failure, an empty state, or that the goal did not happen.

          Examples of good assertions:
          - "New user 'john@example.com' is visible in the users list"
          - "Success message 'Item created' is displayed"

          Pilot will review and decide the final verdict.
        `,
        inputSchema: z.object({
          verify: z.string().describe('Specific assertion to verify on the page before finishing (e.g., "New item appears in the list")'),
        }),
        execute: async ({ verify }) => {
          if (task.hasFinished) {
            return { success: true, action: 'finish', message: 'already finished' };
          }
          task.addNote(`Finish requested: ${verify}`);
          this.pendingReview = 'finish';

          if (!this.pilot) {
            task.addNote('Test finished successfully', TestResult.PASSED);
            task.finish(TestResult.PASSED);
          }

          return {
            success: true,
            action: 'finish',
            message: verify,
          };
        },
      }),
      record: tool({
        description: dedent`
          Record test results, outcomes, or notes during testing.
          
          DO NOT CALL THIS TOOL TWICE IN A ROW.
          Use it only after each action or assertion performed.
          
          Notes must be SHORT - no longer than 10 words each.
          Be explicit: which action was done, which element interactied with
          
          Recommended format (3 notes):
          - "describe what action performed"
          - "describe what has changed"
          - "what you expect to do next"

          Use status="success" when:
          - One of the expected results has been successfully achieved
          - You see a success/info message on a page
          
          Use status="fail" when:
          - Expected result cannot be achieved or has failed
          - You see an error/alert/warning message on a page
          - You unsuccessfully tried multiple iterations and failed
          - If the expected result was expected to fail, use status="success" instead

          When a note settles one of the expected results, that note must repeat the expected result word
          for word. Paraphrasing it leaves the expected result unsettled and it is reported as unverified.

          Example:
          - record({ notes: ["clicked login button", "login form appeared", "fill credentials"], status: "success" })
        `,
        inputSchema: z.object({
          notes: z.array(z.string()).describe('Array of notes to add. Each note must be short (max 15 words). Recommended format: "> ACT: ...", "> ASSERT: ...", "> PLAN: ..."'),
          status: z.enum(['fail', 'success']).optional().describe('Status: "success" for achieved outcomes, "fail" for failed outcomes, null for general notes'),
        }),
        execute: async (input) => {
          let mappedStatus: TestResultType = null;
          if (input.status === 'success') {
            mappedStatus = TestResult.PASSED;
          } else if (input.status === 'fail') {
            mappedStatus = TestResult.FAILED;
          }

          const screenshotFile = this.stateManager.getCurrentState()?.screenshotFile;

          for (const noteText of input.notes) {
            task.addNote(noteText, mappedStatus, screenshotFile);

            if (input.status === 'success') {
              tag('success').log(`✔ ${noteText}`);
            } else if (input.status === 'fail') {
              tag('warning').log(`✘ ${noteText}`);
            }
          }

          if (input.status !== null && task.isComplete()) {
            if (this.pilot) {
              this.pendingReview = 'completion';
            } else {
              const hasPassed = task.hasAchievedAny();
              task.finish(hasPassed ? TestResult.PASSED : TestResult.FAILED);
            }
          }

          return {
            success: true,
            action: 'record',
            status: input.status,
            message: `Added ${input.notes.length} note(s)`,
            suggestion: 'Continue testing. Do not call record() tool again until you perform next actions',
          };
        },
      }),
    };
  }

  private async handleLoopError(task: Test, error: unknown): Promise<'continue' | 'stop'> {
    const message = error instanceof Error ? error.message : String(error);
    if (!task.hasFinished) task.addNote(`Execution error: ${message}`);

    const result = await this.explorer.recover(error);
    tag('info').log(`Browser supervisor: ${result.action} - ${result.message}`);
    task.addNote(result.message);

    if (result.action === 'stop') {
      task.finish(TestResult.FAILED);
      return 'stop';
    }

    if (result.recovered) {
      this.previousUrl = null;
      this.previousStateHash = null;
      this.stalledIterations = 0;
    } else if (this.shouldStopAfterStall(task, 'No browser progress after repeated execution errors; requesting final review')) {
      return 'stop';
    }

    this.currentConversation?.addUserText(result.message);
    return 'continue';
  }

  private shouldStopAfterStall(task: Test, note: string): boolean {
    if (task.hasFinished) return false;

    this.stalledIterations++;
    if (this.stalledIterations < this.MAX_STALLED_ITERATIONS) return false;

    task.addNote(note);
    return true;
  }

  private async cleanupStartedTest(task: Test): Promise<void> {
    await this.finishTest(task);
    await this.testRun?.stop({
      startUrl: task.startUrl,
      style: task.style,
      sessionName: task.sessionName,
    });
  }
}

interface TestSessionHandlers {
  offFailedRequest?: () => void;
}

export type Supervisor = (input: string, test: Test) => Promise<SupervisorAction>;

export interface SupervisorAction {
  action: 'inject' | 'stop' | 'pass' | 'skip';
  message: string;
}

export interface TestOptions {
  startOnCurrentPage?: boolean;
  deadline?: number;
}
