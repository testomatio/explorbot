import { tool } from 'ai';
import dedent from 'dedent';
import { z } from 'zod';
import { ActionResult } from '../action-result.js';
import type Action from '../action.ts';
import type { ExecutedStep } from '../action.ts';
import { renderAssertion } from '../browser-engines/playwright-recorder.ts';
import type { ExplorbotConfig } from '../config.ts';
import type { ExperienceTracker } from '../experience-tracker.js';
import Explorer from '../explorer.ts';
import type { KnowledgeTracker } from '../knowledge-tracker.js';
import { type StateManager, normalizeUrl } from '../state-manager.js';
import { isFatalBrowserError } from '../utils/browser-errors.ts';
import { getCliName } from '../utils/cli-name.ts';
import { extractCodeBlocks } from '../utils/code-extractor.js';
import { NavigationBlockedError, isLoginPage } from '../utils/error-page.ts';
import { HooksRunner } from '../utils/hooks-runner.ts';
import { createDebug, pluralize, tag } from '../utils/logger.js';
import { loop, pause } from '../utils/loop.js';
import { waitForAppRequest, waitForDomChange } from '../utils/page-readiness.ts';
import { RulesLoader } from '../utils/rules-loader.ts';
import { normalizeInlineText } from '../utils/strings.ts';
import type { UrlFilter } from '../utils/url-filter.ts';
import { extractStatePath, isSameHostFamily, matchesNavigationUrl, matchesUrl } from '../utils/url-matcher.js';
import { sanitizeCodeBlock } from '../utils/web-sandbox.ts';
import type { Agent, AgentDeps } from './agent.js';
import { type Decision, JUDGE_PAGE_CAP, type Judge, UNDECIDED } from './judge.ts';
import type { Provider } from './provider.js';
import { Researcher } from './researcher.ts';
import { actionRule, credentialsRule, locatorRule, unexpectedPopupRule } from './rules.js';
import { isInteractive } from './task-agent.js';
import { createLearnExperienceTool } from './tools.ts';

const debugLog = createDebug('explorbot:navigator');
const MAX_TRIED_STEPS = 5;
const MAX_DIRECT_LINKS = 3;
const SETTLE_MS = 1000;

class Navigator implements Agent {
  emoji = '🧭';
  private provider: Provider;
  private knowledgeTracker: KnowledgeTracker;
  private experienceTracker: ExperienceTracker;
  private hooksRunner: HooksRunner;

  private MAX_ATTEMPTS = Number.parseInt(process.env.MAX_ATTEMPTS || '5');
  lastFailureReason: string | null = null;
  executedSteps: ExecutedStep[] = [];

  private systemPrompt = dedent`
  <role>
    You are senior test automation engineer with master QA skills.
    You write test automation in CodeceptJS.
  </role>
  <task>
    You are given the web page and a message from user.
    You need to resolve the state of the page based on the message.
  </task>

  ${locatorRule}

  <constraints>
    NEVER navigate away from the base URL domain. Stay on the same origin at all times.
    NEVER attempt to rewrite, replace, mock, or spoof the URL via JavaScript, history API, location assignment, or any client-side trick.
    NEVER use executeScript, executeAsyncScript, or any JS evaluation to change the URL, bypass redirects, or fake the page state.
    If the target URL redirects to an authentication/login page, DO NOT try to force the original URL. Instead:
      1. Look for credentials in the provided knowledge/hint context and perform a real login through the form.
      2. If no credentials are available, stop and name the credentials that are missing. Never guess them.
    A redirect to /login, /sign_in, /auth, or similar is a signal that authentication is required — treat it as such, never as an obstacle to bypass.
  </constraints>
  `;
  private freeSailSystemPrompt = dedent`
  <role>
    You help with exploratory web navigation.
  </role>
  <rules>
    Always propose a single next navigation target, preferring least-visited pages.
    Base the suggestion only on the provided research notes and HTML snapshot.
    The target MUST be a URL path starting with "/" (e.g., /requirements, /dashboard/settings).
    Only use URLs that appear in the HTML (href attributes) or in the visited URLs list. Never guess or invent URLs.
    Never return page names, link text, or headings as targets.
    Respond with exactly two lines:
    Next: <target>
    Reason: <short justification>
  </rules>
  `;
  private explorer: Explorer;
  private config: ExplorbotConfig;
  private stateManager: StateManager;
  private judge?: Judge;

  constructor(deps: AgentDeps) {
    this.provider = deps.ai;
    this.explorer = deps.explorer;
    this.config = deps.config;
    this.stateManager = deps.stateManager;
    this.knowledgeTracker = deps.knowledgeTracker;
    this.experienceTracker = deps.stateManager.getExperienceTracker();
    this.hooksRunner = new HooksRunner(deps.explorer, deps.config);
    this.judge = deps.judge;
  }

  private get verifyAttempts(): number {
    return this.config.ai?.agents?.navigator?.verifyAttempts ?? 3;
  }

  private get verifyTimeout(): number {
    return this.config.ai?.agents?.navigator?.verifyTimeout ?? 1500;
  }

  private getComparableCurrentUrl(stateManager: any, expectedUrl: string): string {
    const currentState = stateManager.getCurrentState();
    if (!currentState) return '';
    return this.comparableUrl(currentState, expectedUrl);
  }

  private comparableUrl(state: { url?: string; fullUrl?: string }, expectedUrl: string): string {
    if (/^https?:\/\//i.test(expectedUrl)) return state.fullUrl || state.url || '';
    return state.url || '';
  }

  private isSameExpectedOrigin(expectedUrl: string, stateManager: any): boolean {
    const currentState = stateManager.getCurrentState();
    if (!currentState) return false;

    const currentFullUrl = currentState.fullUrl || currentState.url || '';
    if (!currentFullUrl) return false;

    if (!/^https?:\/\//i.test(currentFullUrl)) return !/^https?:\/\//i.test(expectedUrl);
    if (/^https?:\/\//i.test(expectedUrl)) return isSameHostFamily(currentFullUrl, expectedUrl);

    const baseUrl = this.config.playwright.url;
    if (!baseUrl) return true;
    return isSameHostFamily(currentFullUrl, baseUrl);
  }

  private isOnExpectedPage(expectedUrl: string, stateManager: any): boolean {
    if (!this.isSameExpectedOrigin(expectedUrl, stateManager)) {
      return false;
    }
    const currentUrl = this.getComparableCurrentUrl(stateManager, expectedUrl);
    return matchesNavigationUrl(expectedUrl, currentUrl);
  }

  isOn(url: string): boolean {
    return this.isOnExpectedPage(url, this.stateManager);
  }

  async reach(pattern: string): Promise<{ reached: boolean; url?: string; reason?: string }> {
    const current = this.stateManager.getCurrentState();
    if (!current) return { reached: false, reason: 'no page is open' };
    if (this.isOnPattern(pattern)) return { reached: true, url: current.fullUrl || current.url };

    tag('info').log(`Navigator reaching for a page matching ${pattern}`);
    for (const href of this.linksMatching(pattern)) {
      await this.visit(href).catch((err: unknown) => debugLog(`Direct link ${href} failed:`, err));
      if (!this.isOnPattern(pattern)) continue;
      tag('success').log(`Reached ${href} matching ${pattern}`);
      return { reached: true, url: this.stateManager.getCurrentState()?.fullUrl || href };
    }

    const action = this.explorer.action();
    const actionResult = action.actionResult || ActionResult.fromState(this.stateManager.getCurrentState()!);
    const message = dedent`
      Navigate to a page whose URL matches the pattern "${pattern}". Current page: ${actionResult.url || 'unknown'}.
      The target may be several steps away: follow the links and controls that lead to it, and start whatever flow opens it
      when needed (a record may have to be created or opened before its page exists). The browser address must match the pattern.
    `;
    const resolved = await this.resolveState(message, actionResult, { action, expectedUrl: pattern });
    if (!resolved || !this.isOnPattern(pattern)) return { reached: false, reason: this.lastFailureReason || undefined };

    const state = this.stateManager.getCurrentState();
    tag('success').log(`Reached ${state?.url} matching ${pattern}`);
    return { reached: true, url: state?.fullUrl || state?.url };
  }

  async visit(url: string, opts: { recover?: boolean } = {}): Promise<boolean> {
    return this.visitOnce(url, opts.recover !== false);
  }

  private async visitOnce(url: string, recover: boolean): Promise<boolean> {
    try {
      const action = this.explorer.action();

      await action.execute(`I.amOnPage('${url}')`);

      const currentUrl = action.stateManager.getCurrentState()?.url || '';
      if (currentUrl === 'about:blank' || currentUrl === '') {
        throw new Error(`Navigation to "${url}" opened an empty page. The target must be a valid URL path starting with "/".`);
      }

      await this.hooksRunner.runBeforeHook('navigator', url);

      if (!recover && action.lastError) throw new Error(`Navigation to ${url} failed: ${action.lastError.message}`);

      const arrived = this.isOnExpectedPage(url, action.stateManager);
      if (recover && !arrived) {
        const actualPath = action.stateManager.getCurrentState()?.url || '';
        const actionResult = action.actionResult || ActionResult.fromState(action.stateManager.getCurrentState()!);
        const originalMessage = `Navigate to: ${url}. Current page: ${actualPath}`;

        const resolved = await this.resolveState(originalMessage, actionResult, { action, expectedUrl: url });
        if (!resolved) {
          throw this.navigationError(url, `redirected to ${actualPath} and could not resolve`);
        }
      } else if (action.lastError) {
        const actionResult = action.actionResult || ActionResult.fromState(action.stateManager.getCurrentState()!);
        const originalMessage = `
          I tried to navigate to: ${url}
          And I expected to see the URL in the browser
          But I got error: ${action.lastError?.message || 'Navigation failed'}.
        `.trim();

        const resolved = await this.resolveState(originalMessage, actionResult, { action, expectedUrl: url });
        if (!resolved) {
          throw this.navigationError(url, action.lastError?.message || 'Navigation failed');
        }
      }
      await this.explorer.capture({ screenshot: true });
      await this.hooksRunner.runAfterHook('navigator', url);
      return arrived || recover;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (errorMessage.includes('ERR_CONNECTION_REFUSED')) {
        const urlMatch = errorMessage.match(/at (https?:\/\/[^\s/]+)/);
        const baseUrl = urlMatch ? urlMatch[1] : url;
        throw new Error(`Connection refused: ${baseUrl} is not accessible. Is the server running?`);
      }
      throw error;
    }
  }

  private navigationError(url: string, fallback: string): Error {
    const currentUrl = this.stateManager.getCurrentState()?.url || '';
    const tried = this.executedSteps.slice(-MAX_TRIED_STEPS).map((step) => step.command);
    return new NavigationBlockedError(url, currentUrl, this.lastFailureReason || fallback, tried);
  }

  private isOnPattern(pattern: string): boolean {
    const current = this.stateManager.getCurrentState();
    if (!current) return false;
    return matchesUrl(pattern, extractStatePath(current.url));
  }

  private linksMatching(pattern: string): string[] {
    const links = this.stateManager.getCurrentState()?.links || [];
    const hrefs = new Set<string>();
    for (const link of links) {
      if (!matchesUrl(pattern, extractStatePath(link.url))) continue;
      if (URL.parse(link.url) && !isSameHostFamily(link.url, this.config.playwright.url)) continue;
      hrefs.add(link.url);
      if (hrefs.size >= MAX_DIRECT_LINKS) break;
    }
    return [...hrefs];
  }

  private failureReason(stopReason: string | null, knowledge: string, url: string): string | null {
    const reasons: string[] = [];
    if (stopReason) reasons.push(stopReason);
    if (!knowledge) {
      const path = extractStatePath(url).split('?')[0].split('#')[0];
      reasons.push(`no knowledge is set for ${path} — teach it what this page needs (credentials, hints) with: ${getCliName()} learn "${path}" "<facts>"`);
    }
    return reasons.join('; ') || null;
  }

  async resolveState(message: string, actionResult: ActionResult, opts?: { action?: Action; expectedUrl?: string; experience?: string; onAttempt?: (attempt: { code: string; error?: string }) => void }): Promise<boolean> {
    if (!this.provider) throw new Error('AI-assisted recovery is unavailable: no AI model is configured.');

    this.lastFailureReason = null;
    this.executedSteps = [];
    tag('info').log('AI Navigator resolving state at', actionResult.url);
    debugLog('Resolution message:', message);

    const action = opts?.action ?? this.explorer.action();
    const expectedUrl = opts?.expectedUrl;

    if (expectedUrl && this.targetUrlReached(action, expectedUrl, actionResult)) {
      tag('success').log(`Already at ${expectedUrl} — navigation resolved`);
      return true;
    }

    const knowledge = this.knowledgeTracker.renderRelevantContext(actionResult);

    const conversation = this.provider.startConversation(this.systemPrompt, 'navigator');
    conversation.addUserText(await this.buildResolutionPrompt(message, actionResult, opts?.experience));

    let stopReason: string | null = null;
    const tools = {
      stop: tool({
        description: dedent`
          Stop the navigation because no locator or strategy change can reach the goal.
          Use this when reaching the goal requires something only the user can supply or that the
          page cannot grant from the current state — for example: an authentication failure you
          cannot guess past, a captcha or human-verification step, a permission the test cannot
          satisfy, a piece of data not present in the available knowledge / hint context, or a
          blocking error or dialog you cannot dismiss.
          Do NOT use this for locator or strategy problems — for those, emit new code blocks instead.
        `,
        inputSchema: z.object({
          reason: z.string().describe('Short user-facing explanation. Quote what you observed (alert text, dialog title, status message, validation note) and name what is missing or required.'),
        }),
        execute: async ({ reason }) => {
          stopReason = reason;
          return { success: true, message: 'Recorded. Navigator will stop and surface the reason.' };
        },
      }),
    };

    let codeBlocks: string[] = [];
    let htmlContextAdded = false;
    let codeBlockIndex = 0;
    let totalAttempts = 0;
    let lastFailure: string | null = null;
    const progressBlocks: string[] = [];
    const batchFailures: BatchFailure[] = [];

    let resolved = false;
    await loop(
      async ({ stop }) => {
        if (codeBlocks.length === 0) {
          const result = await this.provider.invokeConversation(conversation, tools);
          if (!result) return;
          if (stopReason) {
            resolved = false;
            stop();
            return;
          }
          const aiResponse = result?.response?.text;
          debugLog('AI:', aiResponse?.split('\n')[0]);
          debugLog('Received AI response:', aiResponse?.length ?? 0, 'characters');
          codeBlocks = extractCodeBlocks(aiResponse ?? '');
          codeBlockIndex = 0;
        }

        if (codeBlocks.length === 0) {
          stop();
          return;
        }

        const codeBlock = codeBlocks[codeBlockIndex];
        if (!codeBlock) {
          if (batchFailures.length === 0 && htmlContextAdded) {
            stop();
            return;
          }
          tag('operation').log('Feeding failures back to AI for a new batch...');
          conversation.addUserText(await this.buildRetryFeedback(batchFailures, !htmlContextAdded, action.actionResult ?? actionResult));
          htmlContextAdded = true;
          codeBlocks = [];
          batchFailures.length = 0;
          return;
        }
        codeBlockIndex++;
        totalAttempts++;

        const prevActionResult = action.actionResult ?? actionResult;
        const prevHash = prevActionResult.getStateHash();

        const attempt = await this.executeAttempt(action, codeBlock, message);
        opts?.onAttempt?.({ code: codeBlock, error: attempt.error });
        if (attempt.error) {
          batchFailures.push({ code: codeBlock, error: attempt.error });
          lastFailure = attempt.error;
        }

        if (expectedUrl) {
          const check = await this.verifyNavigation(action, expectedUrl);
          const freshHash = check.freshState.getStateHash();
          resolved = check.urlMatches && freshHash !== actionResult.getStateHash();

          if (!resolved && attempt.ok) {
            if (check.urlMatches) {
              lastFailure = `Reached ${check.freshState.url} but the page state did not change`;
              tag('warning').log(`Page state did not change at ${check.freshState.url}`);
            } else {
              const reachedUrl = check.freshState.fullUrl || check.freshState.url;
              lastFailure = `Reached ${reachedUrl}, expected ${expectedUrl}`;
              tag('warning').log(`URL verification failed: expected ${expectedUrl}, got ${reachedUrl}`);
            }
            batchFailures.push({
              code: codeBlock,
              error: lastFailure,
              ariaChanges: await this.ariaDiff(check.freshState, prevActionResult),
              urlAfter: check.freshState.url,
            });
          }
          if (freshHash !== prevHash && (attempt.ok || check.urlMatches)) {
            progressBlocks.push(codeBlock);
          }
          if (freshHash !== prevHash) codeBlockIndex = codeBlocks.length;
        } else if (attempt.ok) {
          resolved = await this.attemptChangedPage(action, prevActionResult);
          if (resolved) progressBlocks.push(codeBlock);
          if (!resolved) {
            lastFailure = 'Ran without error but nothing on the page changed';
            tag('warning').log(lastFailure);
            batchFailures.push({ code: codeBlock, error: lastFailure });
          }
        }

        if (!resolved) return;

        tag('success').log('Navigation resolved successfully');
        this.saveFlow(message, expectedUrl, actionResult, progressBlocks);
        stop();
      },
      {
        maxAttempts: this.MAX_ATTEMPTS * 2,
        observability: {
          agent: 'navigator',
        },
        catch: async ({ error }) => {
          if (isFatalBrowserError(error)) throw error;
          debugLog(error);
          resolved = false;
        },
      }
    );

    if (!resolved && expectedUrl) resolved = await this.rescueDelayedRedirect(action, expectedUrl);

    if (!resolved && stopReason) {
      tag('error').log(`Navigator stopped: ${stopReason}`);
    } else if (!resolved && totalAttempts > 0) {
      tag('error').log(`Navigation failed after ${totalAttempts} attempts`);
    }

    if (!resolved && isInteractive()) resolved = await this.askUserToResolve(action, message, expectedUrl, stopReason);

    if (!resolved) {
      let cause = 'the AI proposed no working solution for this page';
      if (lastFailure) cause = `${totalAttempts} ${pluralize(totalAttempts, 'attempt')} failed, last: ${lastFailure}`;
      if (stopReason) cause = stopReason;
      this.lastFailureReason = this.failureReason(cause, knowledge, actionResult.url || '');
    }

    return resolved;
  }

  private async buildResolutionPrompt(message: string, actionResult: ActionResult, injectedExperience?: string): Promise<string> {
    let experience = injectedExperience || '';
    if (!experience && !actionResult.isInsideIframe) {
      experience = this.experienceTracker.renderExperienceFor(actionResult);
    }

    let credentials = '';
    if (isLoginPage(actionResult)) credentials = credentialsRule;

    return dedent`
      <message>
        ${message}
      </message>

      <page>
        ${actionResult.toAiContext()}
      </page>

      <task>
        Identify the actual request of the user.
        Identify what is expected by user.
        Identify what might have caused the error.
        Propose different solutions to achieve the result.
        Solution should be valid CodeceptJS code.
        Use only data from the <page> context to plan the solution.
        The page is given as an ARIA snapshot only: use ARIA and text locators from it; propose CSS/XPath only once <page_html> is provided.
        Full HTML is provided if these solutions fail.
        Try various ways to achieve the result
      </task>

      ${actionRule}

      ${unexpectedPopupRule}

      ${credentials}

      ${RulesLoader.loadRules('navigator', ['multiple-locator', 'output'], actionResult.url || '').replace('{{maxAttempts}}', String(this.MAX_ATTEMPTS))}

      ${experience}

      ${this.knowledgeTracker.renderRelevantContext(actionResult)}
    `;
  }

  private async buildRetryFeedback(failures: BatchFailure[], includeHtml: boolean, actionResult: ActionResult): Promise<string> {
    let contextMsg = 'Previous solutions did not work. Analyze the failures and try DIFFERENT strategies (not syntactic variants of the same locator).\n\n';

    if (failures.length > 0) {
      const lines = failures
        .map((f) => {
          const head = `- \`${f.code.split('\n')[0]}\` → ${f.error}`;
          if (!f.ariaChanges) return head;
          const trimmed = f.ariaChanges.split('\n').slice(0, 12).join('\n    ');
          return `${head}\n  • ARIA changes after the action:\n    ${trimmed}`;
        })
        .join('\n');
      contextMsg += `<previous_failures>\n${lines}\n</previous_failures>\n\n`;
    }

    contextMsg += `<page>\n${actionResult.toAiContext()}\n</page>\n\n`;

    if (includeHtml) {
      contextMsg += `Full HTML context:\n\n<page_html>\n${await actionResult.combinedHtml()}\n</page_html>\n\n`;
    }

    if (!failures.some((f) => f.ariaChanges)) {
      return `${contextMsg}Propose new solutions. If errors mention "intercepts pointer events" or timeouts on visible elements, an overlay is blocking — dismiss it first (Escape, click outside, Close button) before retrying the original action.`;
    }

    return (
      contextMsg +
      dedent`
      Some steps in the previous batch did not throw, but the URL did not change to the expected target and the page changed in other ways — the ARIA diff for each such step is listed in <previous_failures> above.

      Read those diffs and judge what each step actually triggered. Different action types produce different reactions; the diff is your only evidence of what happened. A diff might show, for example: a new alert / alertdialog / status / validation message appearing near a field or at page level; a modal, dialog, or wizard step opening; a banner, toast, or notification region appearing; a section expanding or collapsing; a tab or accordion switching content. A diff might also be empty or unrelated to the step — that is also a signal.

      Choose exactly ONE path based on what the diffs actually show — do not assume the previous step submitted any particular kind of data:

      A. The diff indicates the application requires something only the user can supply — for example: an authentication failure you cannot guess past, a captcha, a permission the test cannot satisfy, or knowledge that is not present in the provided context. Call the stop() tool and quote what you saw in the diff and what is needed.

      B. The diff indicates the next step is something you can perform from the existing knowledge / hint context — for example: re-emit a step with a value that exists in the knowledge but was used incorrectly; dismiss an unexpected modal; accept a confirmation; take a follow-up step the page now requires. Emit code blocks for that next step. Do NOT change the locator of a step that already produced a reaction.

      C. The diff is empty or unrelated to your step — the action likely missed its target. Propose a different locator strategy.
    `
    );
  }

  private async executeAttempt(action: Action, codeBlock: string, message: string): Promise<{ ok: boolean; error?: string }> {
    await action.exitIframe();

    debugLog(`Attempting resolution: ${codeBlock}`);
    const ok = await action.attempt(codeBlock, message);
    this.executedSteps.push(...action.executedSteps);

    const page = action.playwrightHelper?.page;
    if (page) {
      try {
        await page.waitForLoadState('load', { timeout: 5000 });
      } catch {
        // Navigation did not reach 'load' state within timeout; continue and verify URL
      }
    }

    if (ok) return { ok };

    const raw = action.lastError?.message || 'attempt failed';
    const firstMeaningful = raw.split('\n').find((l) => l.trim() && !l.trim().startsWith('at ')) || raw;
    return { ok, error: normalizeInlineText(firstMeaningful).slice(0, 220) || 'attempt failed' };
  }

  private async verifyNavigation(action: Action, expectedUrl: string): Promise<{ freshState: ActionResult; urlMatches: boolean }> {
    const page = action.playwrightHelper?.page;
    if (page) {
      try {
        await page.waitForURL((url: URL) => matchesNavigationUrl(expectedUrl, `${url.pathname}${url.search}${url.hash}`), { timeout: 5000 });
      } catch {
        // URL did not transition to expectedUrl within timeout
      }
    }

    const freshState = await this.explorer.capture();
    const urlMatches = this.targetUrlReached(action, expectedUrl, freshState);

    return { freshState, urlMatches };
  }

  private targetUrlReached(action: Action, expectedUrl: string, state: ActionResult): boolean {
    return this.isSameExpectedOrigin(expectedUrl, action.stateManager) && matchesNavigationUrl(expectedUrl, this.comparableUrl(state, expectedUrl));
  }

  private async attemptChangedPage(action: Action, previous: ActionResult): Promise<boolean> {
    if (action.sentRequests > 0) return true;
    if (await this.pageChangedSince(previous)) return true;

    const baseOrigin = URL.parse(this.config.playwright.url)?.origin || '';
    const requestSent = await this.explorer.withPage((page) => {
      const appRequest = waitForAppRequest(page, baseOrigin, SETTLE_MS);
      const domChangeEndsWait = waitForDomChange(page, SETTLE_MS).then(() => false);
      return Promise.race([appRequest, domChangeEndsWait]);
    });
    if (requestSent) return true;

    return this.pageChangedSince(previous);
  }

  private async pageChangedSince(previous: ActionResult): Promise<boolean> {
    const freshState = await this.explorer.capture();
    return (await freshState.diff(previous)).hasChanges();
  }

  private async ariaDiff(freshState: ActionResult, previous: ActionResult): Promise<string | null> {
    if (freshState.getStateHash() === previous.getStateHash()) return null;
    try {
      const diff = await freshState.diff(previous);
      return diff.ariaChanged;
    } catch (err) {
      debugLog('Failed to compute pageDiff for failed URL verification:', err);
      return null;
    }
  }

  private saveFlow(message: string, expectedUrl: string | undefined, actionResult: ActionResult, progressBlocks: string[]): void {
    let scenario = message.split('\n')[0];
    if (expectedUrl) {
      scenario = `reach ${extractStatePath(expectedUrl)} from ${extractStatePath(actionResult.url || '')}`;
    }

    const recipe = progressBlocks
      .join('\n')
      .split('\n')
      .filter((line) => !/^\s*I\.amOnPage\s*\(/.test(line))
      .join('\n')
      .trim();
    if (!recipe) return;

    this.experienceTracker.writeFlow(actionResult, `## FLOW: ${scenario}\n\n* ${scenario}\n\n\`\`\`js\n${recipe}\n\`\`\`\n\n---\n`);
  }

  private async rescueDelayedRedirect(action: Action, expectedUrl: string): Promise<boolean> {
    await (action.getActor() as any).wait(1);
    if (!this.isOnExpectedPage(expectedUrl, action.stateManager)) return false;
    tag('success').log('Navigation resolved after delayed redirect');
    return true;
  }

  private async askUserToResolve(action: Action, message: string, expectedUrl: string | undefined, stopReason: string | null): Promise<boolean> {
    let stopLine = '';
    if (stopReason) stopLine = `Navigator stopped: ${stopReason}\n`;

    const userInput = await pause(`${stopLine}Navigator failed to resolve. Current: ${action.stateManager.getCurrentState()?.url}\nTarget: ${expectedUrl ?? '(none)'}\nEnter CodeceptJS commands (or press Enter to skip):`);
    if (!userInput?.trim()) return false;

    const resolved = await action.attempt(userInput, message);
    if (!resolved) return false;
    if (!expectedUrl) return true;

    await (action.getActor() as any).wait(1);
    return this.isOnExpectedPage(expectedUrl, action.stateManager);
  }

  private buildExperienceTools(): { learnExperience: unknown } | undefined {
    if (!this.experienceTracker) return undefined;
    const stateManager = this.stateManager;
    const getState = () => {
      const s = stateManager.getCurrentState();
      return s ? ActionResult.fromState(s) : null;
    };
    return { learnExperience: createLearnExperienceTool({ getExperienceTracker: () => this.experienceTracker, getState }) };
  }

  async freeSail(opts?: { strategy?: 'deep' | 'shallow'; scope?: string; visitedUrls?: Set<string>; urlFilter?: UrlFilter; prefer?: string[] }, actionResult?: ActionResult): Promise<{ target: string; reason: string } | null> {
    const stateManager = this.stateManager;
    const state = stateManager.getCurrentState();
    if (!state) {
      return null;
    }

    const currentActionResult = actionResult || ActionResult.fromState(state);
    const research = Researcher.getCachedResearch(currentActionResult) || '';
    const combinedHtml = await currentActionResult.combinedHtml();

    const history = stateManager.getStateHistory();
    const visitCounts = new Map<string, number>();

    const countVisit = (value?: string | null) => {
      if (!value) return;
      const normalized = normalizeUrl(value);
      visitCounts.set(normalized, (visitCounts.get(normalized) || 0) + 1);
    };

    for (const transition of history) {
      countVisit(transition.toState.url);
    }
    countVisit(state.url);

    if (opts?.visitedUrls) {
      for (const url of opts.visitedUrls) {
        const normalized = normalizeUrl(url);
        if (!visitCounts.has(normalized)) {
          visitCounts.set(normalized, 1);
        }
      }
    }

    const sortedVisits = [...visitCounts.entries()].sort((a, b) => a[1] - b[1]);
    const visitedBlock = sortedVisits.length > 0 ? sortedVisits.map(([url, count]) => `${url} (${count} ${count === 1 ? 'visit' : 'visits'})`).join('\n') : 'none';

    let strategyInstruction = '';
    if (opts?.strategy === 'deep') {
      strategyInstruction = 'Prefer nearby pages with low visit counts. Explore depth-first: prioritize newly discovered pages close to current URL.';
    } else if (opts?.strategy === 'shallow') {
      strategyInstruction = 'Pick the globally least-visited page. Spread exploration breadth-first across many different pages.';
    }

    let scopeInstruction = '';
    if (opts?.scope) {
      scopeInstruction = `IMPORTANT: Only suggest URLs that start with "${opts.scope}". Do not suggest URLs outside this scope.`;
    }
    if (opts?.urlFilter?.include.length) {
      scopeInstruction += `\nOnly suggest URLs matching one of these patterns: ${opts.urlFilter.include.join(', ')}`;
    }
    if (opts?.urlFilter?.exclude.length) {
      scopeInstruction += `\nNever suggest URLs matching these patterns: ${opts.urlFilter.exclude.join(', ')}`;
    }

    const knownUrls = [state.url, ...visitCounts.keys()];
    const pendingPrefer = (opts?.prefer || []).filter((pattern) => !knownUrls.some((url) => matchesUrl(pattern, extractStatePath(url))));
    if (pendingPrefer.length) {
      scopeInstruction += `\nPages matching these URL patterns have not been reached yet: ${pendingPrefer.join(', ')}. Prefer a link that leads toward one of them, directly or through a page closer to it.`;
    }

    const prompt = dedent`
      <research>
      ${research || 'No cached research available'}
      </research>

      <page_html>
      ${combinedHtml}
      </page_html>

      <context>
      Current URL: ${currentActionResult.url || 'unknown'}
      Visited URLs (sorted by visit count):
      ${visitedBlock}
      </context>

      <task>
      Suggest the next navigation target, preferring least-visited pages.
      ${strategyInstruction}
      ${scopeInstruction}
      </task>
    `;

    const conversation = this.provider.startConversation(this.freeSailSystemPrompt, 'navigator');
    conversation.addUserText(prompt);

    const minVisits = sortedVisits.length > 0 ? sortedVisits[0][1] : 0;
    let suggestion: { target: string; reason: string } | null = null;

    await loop(
      async ({ stop }) => {
        const result = await this.provider.invokeConversation(conversation);
        const text = result?.response?.text?.trim();
        if (!text) {
          stop();
          return;
        }

        const nextMatch = text.match(/Next:\s*(.+)/i);
        const reasonMatch = text.match(/Reason:\s*(.+)/i);
        const target = nextMatch?.[1]?.trim();
        if (!target) {
          stop();
          return;
        }

        const normalizedTarget = normalizeUrl(target);

        if (opts?.scope && !target.startsWith(opts.scope)) {
          conversation.addUserText(`"${target}" is outside scope "${opts.scope}". Suggest a URL within scope.`);
          return;
        }

        if (opts?.urlFilter && !opts.urlFilter.allows(target)) {
          conversation.addUserText(`"${target}" does not pass the URL filter. Suggest a URL that does.`);
          return;
        }

        if (!target.startsWith('/') && !target.startsWith('http')) {
          conversation.addUserText(`"${target}" is not a valid URL path. Suggest a URL path starting with "/".`);
          return;
        }

        const targetVisits = visitCounts.get(normalizedTarget) || 0;
        if (targetVisits >= 5 && minVisits < 5) {
          conversation.addUserText(`"${target}" has been visited ${targetVisits} times. Choose a less-visited page from this list:\n${visitedBlock}`);
          return;
        }

        suggestion = {
          target,
          reason: `${reasonMatch?.[1]?.trim() || ''} (visited ${targetVisits}x)`,
        };
        stop();
      },
      {
        maxAttempts: 3,
        observability: {
          agent: 'navigator',
        },
      }
    );

    return suggestion;
  }

  async verifyState(message: string, actionResult: ActionResult): Promise<{ verified: boolean; inexpressible: boolean; results: AssertionResult[]; successfulCodes: string[]; assertionSteps: Array<{ name: string; args: any[] }>; totalAttempted: number; judged?: Decision }> {
    tag('info').log('AI Navigator verifying state at', actionResult.url);
    debugLog('Verification message:', message);

    const cachedVerification = actionResult.getVerification(message);
    if (cachedVerification !== null) {
      tag('operation').log(`Reusing cached verification: ${cachedVerification ? 'PASS' : 'FAIL'}`);
      return { verified: cachedVerification, inexpressible: false, results: [], successfulCodes: [], assertionSteps: [], totalAttempted: 0 };
    }

    const verifiedClaims = Object.keys(actionResult.verifications ?? {}).filter((claim) => actionResult.getVerification(claim) === true);
    const same = await this.judge?.decide('Which already verified claim means the same as the claim under consideration?', [...verifiedClaims, UNDECIDED], { claim: message });
    if (same?.approved) {
      tag('operation').log(`Judge matched claim to an already verified one: "${same.value}"`);
      return { verified: true, inexpressible: false, results: [], successfulCodes: [], assertionSteps: [], totalAttempted: 0 };
    }

    const knowledge = this.knowledgeTracker.renderRelevantContext(actionResult);
    let experience = '';

    if (!actionResult.isInsideIframe) {
      experience = this.experienceTracker.renderExperienceTocFor(actionResult);
    }

    const priorVerifications = Object.entries(actionResult.verifications ?? {});
    let verificationContext = '';
    if (priorVerifications.length > 0) {
      const lines = priorVerifications.map(([claim, passed]) => `- "${claim}" → ${passed ? 'passed' : 'failed'}`).join('\n');
      verificationContext = dedent`
        <already_verified>
        These claims were already checked on this page:
        ${lines}

        If the claim to verify has the same meaning as one above (even if worded differently), do NOT write any assertion code.
        Respond with a single line and nothing else: ALREADY_VERIFIED: <exact text of the matching claim>
        </already_verified>
      `;
    }

    const prompt = dedent`
      <message>
        ${message}
      </message>

      <page>
        ${actionResult.toAiContext()}

        <page_html>
        ${await actionResult.combinedHtml()}
        </page_html>
      </page>

      ${verificationContext}

      <task>
        Identify what assertion the user wants to verify on the page.
        Propose 2-3 strong, distinct CodeceptJS assertion code blocks that each directly prove the claim.
        Use only data from the <page> context to plan the verification.
        Prefer the fewest, most specific assertions over many variants of the same locator.

        IMPORTANT: Each code block must verify the SPECIFIC claim in the message, not just a generic aspect of it.
        Bad: I.seeElement({"role":"button","aria-pressed":"true"}) — matches ANY button, not the specific one
        Good: I.see("My Item", ".starred-list") — checks the specific item mentioned in the message
        If the message mentions a specific item, name, or value, EVERY assertion must include that specific text or identifier.
        Do not generate assertions that would pass even if the specific claim is false.
      </task>

      ${RulesLoader.loadRules('navigator', ['verification-actions', 'verification-output'], actionResult.url || '').replace('{{maxAttempts}}', String(this.verifyAttempts))}

      ${experience}

      ${knowledge}
    `;

    debugLog('Sending verification prompt to AI provider');
    tag('debug').log('Prompt:', prompt);

    const conversation = this.provider.startConversation(this.systemPrompt, 'navigator');
    conversation.addUserText(prompt);

    let alreadyVerified = false;
    const tools = this.buildExperienceTools();

    let codeBlocks: string[] = [];
    const successfulCodes: string[] = [];
    const results: AssertionResult[] = [];
    const assertionSteps: Array<{ name: string; args: any[] }> = [];

    const action = this.explorer.action();
    let failures = 0;

    const page = this.explorer.page;
    const originalTimeout = this.config.playwright.timeout ?? 3000;
    page?.setDefaultTimeout(this.verifyTimeout);

    try {
      await loop(
        async ({ stop, iteration }) => {
          if (codeBlocks.length === 0) {
            const result = await this.provider.invokeConversation(conversation, tools);
            if (!result) return;
            const aiResponse = result?.response?.text ?? '';
            debugLog('Received AI response:', aiResponse.length, 'characters');
            tag('step').log('Verifying assertion...');

            if (this.checkAlreadyVerified(aiResponse, actionResult)) {
              alreadyVerified = true;
              stop();
              return;
            }

            codeBlocks = extractCodeBlocks(aiResponse).filter((block) => sanitizeCodeBlock(block));
          }

          if (codeBlocks.length === 0) {
            return;
          }

          const codeBlock = codeBlocks[iteration - 1];
          if (!codeBlock) {
            stop();
            return;
          }

          await action.exitIframe();

          const verified = await action.attempt(codeBlock, message);
          const proof = action.assertionSteps.map(renderAssertion).filter(Boolean);
          const result: AssertionResult = { code: codeBlock, passed: verified, proof };
          if (!verified && action.lastError) result.error = action.lastError.message;
          results.push(result);

          if (verified) {
            tag('success').log('Verification passed');
            successfulCodes.push(codeBlock);
            assertionSteps.push(...action.assertionSteps);
          } else {
            failures++;
          }
        },
        {
          maxAttempts: this.verifyAttempts,
          observability: {
            agent: 'navigator',
          },
        }
      );
    } finally {
      page?.setDefaultTimeout(originalTimeout);
    }

    const totalAttempted = Math.min(codeBlocks.length, this.verifyAttempts);
    let verified = successfulCodes.length > 0 && !failures;
    const pageAria = actionResult.getCompactARIA().slice(0, JUDGE_PAGE_CAP);
    if (successfulCodes.length && failures) {
      const note = 'A model wrote these assertions to test the claim, so a failed one may have selected the wrong elements. The page is what the claim is about.';
      const assertions = results.map(({ code, passed, error }) => ({ code, passed, error }));
      verified = (await this.provider.oracle(message, { page: pageAria, assertions, note }, { agentName: 'navigator', telemetry: { functionId: 'navigator.verifyState' } })) === true;
    }
    if (alreadyVerified) verified = true;

    const inexpressible = !alreadyVerified && totalAttempted === 0;
    if (inexpressible) {
      tag('warning').log('No assertion could express this claim');
      const judged = await this.judge?.decide('The page shows that this claim is true.', null, { claim: message, page: pageAria });
      return { verified: false, inexpressible, results, successfulCodes, assertionSteps, totalAttempted, judged };
    }

    actionResult.addVerification(message, verified);
    this.stateManager.updateState(actionResult);

    return { verified, inexpressible, results, successfulCodes, assertionSteps, totalAttempted };
  }

  private checkAlreadyVerified(aiResponse: string, actionResult: ActionResult): boolean {
    const verifiedMatch = aiResponse.match(/ALREADY_VERIFIED:\s*(.+)/i);
    if (!verifiedMatch) return false;
    const claim = verifiedMatch[1].trim().replace(/^["']|["']$/g, '');
    return actionResult.getVerification(claim) === true;
  }
}

type BatchFailure = { code: string; error: string; ariaChanges?: string | null; urlAfter?: string };

export type AssertionResult = { code: string; passed: boolean; proof: string[]; error?: string };

export { Navigator };
