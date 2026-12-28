import fs from 'node:fs';
import { join } from 'node:path';
import { context, trace } from '@opentelemetry/api';
import { container, recorder } from 'codeceptjs';
import * as codeceptjs from 'codeceptjs';
import { ActionResult, type FocusedElement, type NetworkCall } from './action-result.js';
import { clearActivity, setActivity } from './activity.ts';
import type { PlaywrightRecorder } from './browser-engines/playwright-recorder.ts';
import { ConfigParser, outputPath } from './config.js';
import type { ExplorbotConfig } from './config.js';
import { Observability } from './observability.ts';
import type { StateManager } from './state-manager.js';
import { Stats } from './stats.ts';
import { browserErrorMessage, isFatalBrowserError, isNavigationTransitionError } from './utils/browser-errors.ts';
import { captureHtmlForSnapshot, htmlCombinedSnapshot, minifyHtml } from './utils/html.js';
import { createDebug, setStepSpanParent, tag } from './utils/logger.js';
import { Overlay, OverlayPage } from './utils/overlay.js';
import { sleep, waitForPageReadiness } from './utils/page-readiness.ts';
import type { Region } from './utils/region.js';
import { fullPageScreenshot, viewportScreenshot } from './utils/screenshot.ts';
import { isInternalStep } from './utils/step-analyzer.ts';
import { safeFilename } from './utils/strings.ts';
import { withTargets } from './utils/touches.ts';
import { isAppRequest } from './utils/url-matcher.js';
import { codeceptJSSandbox, hasPlaywrightCommands, playwrightSandbox, sanitizeCodeBlock } from './utils/web-sandbox.ts';

const debugLog = createDebug('explorbot:action');
const CAPTURE_NAVIGATION_TRANSITION_ATTEMPTS = 3;
const DEFAULT_ACTION_TIMEOUT = 3000;
const DEFAULT_PAGE_TIMEOUT = 3000;
const MAX_NETWORK_CALLS = 10;
const IMPORTANT_LOG_LEVELS = new Set(['info', 'error', 'warning', 'warn']);

class Action {
  private actor: CodeceptJS.I;
  public stateManager: StateManager;
  public actionResult: ActionResult | null = null;
  private config: ExplorbotConfig;

  public lastError: Error | null = null;
  public playwrightHelper: any;
  public playwrightGroupId: string | null = null;
  public assertionSteps: Array<{ name: string; args: any[] }> = [];
  public executedSteps: ExecutedStep[] = [];
  public sentRequests = 0;
  public lastValue: unknown;
  private recorder?: PlaywrightRecorder;
  private recovery: RecoveryRunner;
  private mainDocumentStatus: number | undefined = undefined;
  private networkRequests: NetworkCall[] = [];
  private baseOrigin: string;

  constructor(actor: CodeceptJS.I, stateManager: StateManager, recorder?: PlaywrightRecorder, recovery?: RecoveryRunner) {
    this.actor = actor;
    this.stateManager = stateManager;
    this.config = ConfigParser.getInstance().getConfig();
    this.playwrightHelper = container.helpers('Playwright');
    this.recorder = recorder;
    this.recovery = recovery || ((fn) => fn());
    this.baseOrigin = URL.parse(this.config.playwright?.url || '')?.origin || '';
  }

  async saveScreenshot(): Promise<string | undefined> {
    if (!Stats.capabilities.screenshots) return undefined;
    const currentState = this.stateManager.getCurrentState();
    if (currentState?.screenshotFile) return currentState.screenshotFile;

    const stateHash = currentState?.hash || 'screenshot';
    const filename = `${stateHash}_${Date.now()}.png`;
    try {
      const area = await fullPageScreenshot(this.playwrightHelper.page, outputPath('states', filename));
      if (currentState) currentState.screenshotFile = filename;
      tag('data').log('screenshot', { path: outputPath('states', filename), area });
      return filename;
    } catch (err) {
      debugLog('Screenshot failed:', err);
      return undefined;
    }
  }

  async capturePageState(opts: { includeScreenshot?: boolean; codeBlock?: string } = {}): Promise<ActionResult> {
    return this.recovery(() => this.captureOnce(opts));
  }

  async execute(code: string, opts: ExecuteOptions = {}): Promise<Action> {
    return this.recovery(() => this.executeOnce(code, opts.verbatim));
  }

  private async captureOnce({ includeScreenshot = false, codeBlock }: { includeScreenshot?: boolean; codeBlock?: string } = {}): Promise<ActionResult> {
    try {
      const currentState = this.stateManager.getCurrentState();
      const stateHash = currentState?.hash || 'screenshot';
      const timestamp = Date.now();
      const page = this.playwrightHelper.page;
      const frame = this.playwrightHelper.frame;
      await this.waitForPageReadiness(page);
      const grabAll = () => Promise.all([captureHtml(page, frame, this.actor), captureTitle(page, this.actor), this.captureBrowserLogs()]);
      let html = '';
      let title = '';
      let browserLogs: any[] = [];
      for (let attempt = 1; attempt <= CAPTURE_NAVIGATION_TRANSITION_ATTEMPTS; attempt++) {
        try {
          [html, title, browserLogs] = await grabAll();
          break;
        } catch (err) {
          if (!isNavigationTransitionError(err)) throw err;
          if (attempt === CAPTURE_NAVIGATION_TRANSITION_ATTEMPTS) throw err;
          await this.waitForPageReadiness(page);
        }
      }
      const url = page?.url() || (await (this.actor as any).grabCurrentUrl?.());

      let screenshotFile: string | undefined = undefined;
      const statesDir = outputPath('states');
      fs.mkdirSync(statesDir, { recursive: true });

      if (!Stats.capabilities.screenshots) includeScreenshot = false;

      if (includeScreenshot) {
        const filename = safeFilename(`${stateHash}_${timestamp}`, '.png');
        const screenshotPath = join(statesDir, filename);
        await page?.screencast?.hideOverlays().catch(() => {});
        screenshotFile = await fullPageScreenshot(page, screenshotPath)
          .then((area) => {
            tag('data').log('screenshot', { path: screenshotPath, area });
            return filename;
          })
          .catch((err: Error) => {
            debugLog('Screenshot failed, continuing without it:', err);
            return undefined;
          });
        await page?.screencast?.showOverlays().catch(() => {});
      }

      // Save HTML to file
      const htmlFile = safeFilename(`${stateHash}_${timestamp}`, '.html');
      const htmlPath = join(statesDir, htmlFile);
      fs.writeFileSync(htmlPath, html, 'utf8');

      debugLog('Captured page state');
      // Save logs to file
      const logFile = safeFilename(`${stateHash}_${timestamp}`, '.log');
      const logPath = join(statesDir, logFile);
      const formattedLogs = browserLogs.map((log: any) => {
        const logTimestamp = new Date().toISOString();
        return `[${logTimestamp}] ${log.type.toUpperCase()}: ${log.text}`;
      });
      fs.writeFileSync(logPath, `${formattedLogs.join('\n')}\n`, 'utf8');

      debugLog('Page:', { url, title, size: html.length, html: html.substring(0, 100) });

      // Capture iframe HTML snapshots
      const iframeSnapshots = await this.captureIframeSnapshots(html);

      let ariaSnapshot: string | null = null;
      let ariaSnapshotFile: string | undefined = undefined;
      let focusedElement: FocusedElement | null = null;

      try {
        const page = this.playwrightHelper.page;
        ariaSnapshot = await page.locator('body').ariaSnapshot();
        focusedElement = await page.evaluate(readFocusedElement);
      } catch (err) {
        debugLog('ARIA snapshot failed:', err instanceof Error ? `${err.message}\n${err.stack}` : err);
      }

      if (ariaSnapshot) {
        const ariaFileName = safeFilename(`${stateHash}_${timestamp}`, '.aria.yaml');
        const ariaPath = join(statesDir, ariaFileName);
        fs.writeFileSync(ariaPath, ariaSnapshot, 'utf8');
        ariaSnapshotFile = ariaFileName;
      }

      const networkRequests = this.networkRequests;
      this.networkRequests = [];

      const result = new ActionResult({
        html,
        title,
        httpStatus: await this.captureMainDocumentStatus(),
        url,
        browserLogs,
        networkRequests,
        htmlFile,
        logFile,
        screenshotFile,
        iframeSnapshots,
        ariaSnapshot,
        ariaSnapshotFile,
        focusedElement,
        iframeURL: frame ? frame.url?.() || 'iframe' : undefined,
      });
      if (!frame) {
        await this.detectRegion(result).catch((err: Error) => debugLog('Region detection failed:', err.message));
        const regionRoot = result.overlay.root;
        if (result.overlay.isModal && regionRoot) {
          result.regionAria = await this.playwrightHelper.page
            .locator(regionRoot)
            .ariaSnapshot()
            .catch((err: Error) => {
              debugLog('Region ARIA snapshot failed:', err.message);
              return null;
            });
        }
      }
      this.stateManager.updateState(result, codeBlock);
      return result;
    } catch (err) {
      const msg = browserErrorMessage(err);
      if (isFatalBrowserError(err)) throw err;
      debugLog('capturePageState failed with non-fatal error:', msg);
      const url = this.playwrightHelper.page?.url?.() || '';
      return new ActionResult({ url, error: msg });
    }
  }

  private async detectRegion(result: ActionResult): Promise<void> {
    const previousState = this.stateManager.getCurrentState();
    if (!previousState) return;
    const previous = ActionResult.fromState(previousState);
    const previousRegion = previous.overlay;
    const sameUrl = !!previous.url && result.isSameUrl({ url: previous.url });
    const overlayPage = new OverlayPage(this.playwrightHelper.page);

    if (result.overlay.isModal && previousRegion.isModal && previousRegion.root && previousRegion.type === result.overlay.type && previousRegion.name === result.overlay.name) {
      result.overlay = previousRegion;
      return;
    }

    if (!previous.html) return;

    if (previous.html === result.html) {
      if (sameUrl && previousRegion.isOpen && previousRegion.xpath && !result.overlay.isModal) result.overlay = previousRegion;
      return;
    }

    let carried: Region | null = null;
    if (sameUrl && previousRegion.isOpen && previousRegion.xpath) {
      if (await overlayPage.isStillOpen(previousRegion)) {
        carried = previousRegion;
      } else {
        debugLog(`Region closed: ${previousRegion.name || previousRegion.type}`);
        if (!result.overlay.isModal) {
          const parent = previousRegion.parent;
          if (parent?.xpath) {
            const restored = Overlay.resolve({ overlay: parent });
            if (await overlayPage.isStillOpen(restored)) result.overlay = restored;
          }
          return;
        }
      }
    }

    const diff = await result.diff(previous);
    const detected = await overlayPage.detectRegion({
      parts: diff.htmlParts,
      pageSize: diff.pageSize,
      similarity: diff.similarity,
      sameUrl,
      previousHtml: previous.html,
    });

    if (result.overlay instanceof Overlay) {
      if (detected) result.overlay = result.overlay.withGeometry(detected);
      return;
    }

    if (detected) {
      result.overlay = detected;
      if (carried) result.overlay = detected.withParent(carried);
      return;
    }

    if (carried) result.overlay = carried;
  }

  private async captureMainDocumentStatus(): Promise<number | undefined> {
    if (this.mainDocumentStatus) return this.mainDocumentStatus;

    try {
      const page = this.playwrightHelper.page;
      const status = await page.evaluate(() => {
        const navigation = performance.getEntriesByType('navigation').at(-1) as PerformanceNavigationTiming & { responseStatus?: number };
        if (!navigation) return undefined;
        if (new URL(navigation.name).href !== window.location.href) return undefined;
        return navigation.responseStatus;
      });
      if (typeof status !== 'number') return undefined;
      if (status <= 0) return undefined;
      return status;
    } catch {
      return undefined;
    }
  }

  private captureResponses(): () => void {
    const page = this.playwrightHelper.page;
    if (!page?.on || !page?.off) return () => {};

    this.mainDocumentStatus = undefined;
    this.networkRequests = [];
    this.sentRequests = 0;

    const onRequest = (request: any) => {
      if (isAppRequest(request, this.baseOrigin)) this.sentRequests++;
    };

    const handler = (response: any) => {
      const request = response.request();
      const status = response.status();
      if (typeof status !== 'number') return;
      if (status <= 0) return;

      if (request.resourceType() === 'document') {
        if (response.frame() !== page.mainFrame()) return;
        this.mainDocumentStatus = status;
        return;
      }

      this.recordNetworkCall(request, status);
    };

    page.on('request', onRequest);
    page.on('response', handler);
    return () => {
      page.off('request', onRequest);
      page.off('response', handler);
    };
  }

  private recordNetworkCall(request: any, status: number): void {
    if (!isAppRequest(request, this.baseOrigin)) return;

    const url = URL.parse(request.url());
    if (!url) return;

    const call: NetworkCall = { method: request.method(), path: url.pathname, status };
    if (this.networkRequests.some((r) => r.method === call.method && r.path === call.path && r.status === call.status)) return;

    if (this.networkRequests.length >= MAX_NETWORK_CALLS) {
      if (status < 400) return;
      const succeeded = this.networkRequests.findIndex((r) => r.status < 400);
      if (succeeded === -1) return;
      this.networkRequests.splice(succeeded, 1);
    }

    this.networkRequests.push(call);
  }

  /**
   * Capture HTML snapshots of all iframes on the page
   */
  private async captureIframeSnapshots(mainHtml: string): Promise<Array<{ src: string; html: string; id?: string }>> {
    const iframeSnapshots: Array<{ src: string; html: string }> = [];
    if (!Stats.capabilities.iframes) return iframeSnapshots;

    if (!/<iframe/i.test(mainHtml)) {
      return iframeSnapshots;
    }

    const page = this.playwrightHelper.page;
    const frames = page.frames();

    for (const frame of frames) {
      if (frame === page.mainFrame()) {
        continue;
      }

      const url = frame.url();
      if (url === 'about:blank') {
        continue;
      }

      try {
        const iframeHtml = await frame.evaluate(() => document.documentElement.outerHTML);
        const compactedIframeHtml = await minifyHtml(htmlCombinedSnapshot(iframeHtml));

        iframeSnapshots.push({
          src: url,
          html: compactedIframeHtml,
        });

        debugLog(`Captured iframe ${url}: ${compactedIframeHtml.length} characters (compacted)`);
      } catch (error) {
        debugLog(`Failed to capture iframe ${url}:`, error instanceof Error ? `${error.message}\n${error.stack}` : error);
      }
    }

    return iframeSnapshots;
  }

  private async sendLiveFrame(): Promise<void> {
    if (!Stats.liveFrames || !Stats.capabilities.screenshots) return;

    const page = this.playwrightHelper.page;
    const path = outputPath('states', 'live.jpg');
    await page.screencast?.hideOverlays().catch(() => {});
    try {
      const { image, area } = await viewportScreenshot(page, path, { type: 'jpeg', quality: 70, scale: 'css' });
      tag('data').log('screenshot', { path, area, image: image.toString('base64') });
    } catch (err) {
      debugLog('Live frame failed:', err);
    }
    await page.screencast?.showOverlays().catch(() => {});
  }

  private async captureBrowserLogs(): Promise<any[]> {
    try {
      const logs = await (this.actor as any).grabBrowserLogs();

      return logs.map(toBrowserLog).filter((log: any) => IMPORTANT_LOG_LEVELS.has(log.type));
    } catch (error) {
      debugLog('Failed to capture browser logs:', error);
      return [];
    }
  }

  private async executeOnce(code: string, verbatim = false): Promise<Action> {
    setActivity('🔎 Browsing...', 'action');

    let codeString = code.replace(/^\(I\) => /, '').trim();

    let settled: ActionResult | null = null;
    const executedSteps: ExecutedStep[] = [];
    const assertionSteps: Array<{ name: string; args: any[] }> = [];
    const detachSteps = attachStepLogger(executedSteps, assertionSteps);
    const groupId = this.recorder ? await this.recorder.beginAction(codeString) : null;
    this.playwrightGroupId = groupId;
    const detachResponses = this.captureResponses();
    const activeSpan = Observability.getSpan();
    const tracer = trace.getTracer('ai');
    const stepSpan = activeSpan ? tracer.startSpan('codeceptjs.step', undefined, trace.setSpan(context.active(), activeSpan)) : null;
    setStepSpanParent(stepSpan);
    const sanitizedCode = verbatim ? codeString : sanitizeCodeBlock(codeString);
    const isPlaywright = !verbatim && hasPlaywrightCommands(sanitizedCode);
    const startedAt = performance.now();

    try {
      debugLog('Executing action:', codeString);

      if (!sanitizedCode) {
        throw new Error('No valid I.* or page.* commands found in code block');
      }

      this.playwrightHelper?.page?.setDefaultTimeout(this.config.action?.timeout ?? DEFAULT_ACTION_TIMEOUT);

      if (isPlaywright) {
        const page = this.playwrightHelper.page;
        await playwrightSandbox(page, sanitizedCode);
        await sleep(this.config.action?.delay || 500);
      } else {
        const returned = codeceptJSSandbox(this.actor, sanitizedCode);
        await recorder.add(() => sleep(this.config.action?.delay || 500));
        await recorder.promise();
        this.lastValue = await returned;
        if (!recorder.isRunning()) throw new Error('CodeceptJS recorder is stopped, commands were skipped and never reached the browser');
      }

      this.restorePageTimeout();

      if (executedSteps.length > 0) {
        codeString = executedSteps.map((step) => step.command).join('\n');
      }

      const pageState = await this.captureOnce({ codeBlock: codeString });
      settled = pageState;

      this.actionResult = pageState;
      this.assertionSteps = assertionSteps;
    } catch (err) {
      debugLog('Action error', errorToString(err));
      if (!isPlaywright) {
        await recorder.reset();
        await recorder.start();
      }
      if (executedSteps.length > 0) {
        codeString = executedSteps.map((step) => step.command).join('\n');
      }
      if (!isFatalBrowserError(err)) {
        const captured = await this.captureOnce({ codeBlock: codeString }).catch(() => null);
        if (captured && !captured.error) {
          this.actionResult = captured;
          settled = captured;
        }
      }
      this.assertionSteps = [];
      throw err;
    } finally {
      this.executedSteps = executedSteps;
      this.restorePageTimeout();
      detachResponses();
      tag('data').log('action', { url: settled?.url, steps: withTargets(this.playwrightHelper?.browserContext, executedSteps, startedAt), logs: (settled?.browserLogs || []).map(toBrowserLog), requests: settled?.networkRequests || [] });
      if (settled) await this.sendLiveFrame();
      if (groupId) await this.recorder!.endAction();
      detachSteps();
      if (stepSpan) {
        stepSpan.end();
      }
      setStepSpanParent(null);
      clearActivity();
    }

    return this;
  }

  public async attempt(codeBlock: string, originalMessage?: string): Promise<boolean> {
    const wasInFrame = !!this.playwrightHelper.frame;
    try {
      debugLog('Resolution attempt...');
      setActivity('🦾 Acting in browser...', 'action');

      if (!this.actionResult) {
        this.actionResult = ActionResult.fromState(this.stateManager.getCurrentState()!);
      }
      this.lastError = null;
      await this.execute(codeBlock);

      return true;
    } catch (error) {
      this.lastError = error as Error;
      if (isFatalBrowserError(error)) throw error;
      if (!wasInFrame) await this.exitIframe().catch(() => {});
      debugLog(`Attempt failed: ${codeBlock}: ${errorToString(error) || this.lastError?.toString()}`);
      return false;
    }
  }

  public async attemptExactElementIndex(codeBlock: string, elementIndex: number, originalMessage?: string): Promise<boolean> {
    const applyElementIndex = (step: any) => {
      step.opts = { ...step.opts, elementIndex };
    };
    codeceptjs.event.dispatcher.once(codeceptjs.event.step.started, applyElementIndex);
    return this.attempt(codeBlock, originalMessage).finally(() => codeceptjs.event.dispatcher.off(codeceptjs.event.step.started, applyElementIndex));
  }

  async exitIframe(): Promise<void> {
    if (!this.playwrightHelper.frame) return;
    debugLog('Switching to main frame');
    await this.playwrightHelper.switchTo();
  }

  getActor(): CodeceptJS.I {
    return this.actor;
  }

  getActionResult(): ActionResult | null {
    return this.actionResult;
  }

  private restorePageTimeout(): void {
    this.playwrightHelper?.page?.setDefaultTimeout(this.config.playwright.timeout ?? DEFAULT_PAGE_TIMEOUT);
  }

  private async waitForPageReadiness(page: any): Promise<void> {
    await waitForPageReadiness(page, {
      timeout: this.config.playwright.waitForTimeout,
      spinnerSelectors: this.config.playwright.spinnerSelectors,
    });
  }
}

export default Action;

export type RecoveryRunner = <T>(fn: () => Promise<T>) => Promise<T>;

export interface ExecuteOptions {
  verbatim?: boolean;
}

function errorToString(error: any): string {
  if (error.cliMessage) {
    return error.cliMessage();
  }
  return error.message || error.toString();
}

async function captureHtml(page: any, frame: any, actor: any): Promise<string> {
  for (const scope of [frame, page]) {
    if (!scope?.evaluate) continue;
    const html = await scope.evaluate(captureHtmlForSnapshot).catch(() => null);
    if (typeof html === 'string') return html;
  }
  if (frame?.content) return frame.content();
  if (page?.content) return page.content();
  if (actor?.grabSource) return actor.grabSource();
  throw new Error('Playwright page is unavailable for HTML capture');
}

function toBrowserLog(log: any): { type: string; text: string } {
  const type = typeof log.type === 'function' ? log.type() : log.type || log.level || 'log';
  const text = typeof log.text === 'function' ? log.text() : log.text || log.message || String(log);
  return { type, text: text.replace(/\s+/g, ' ').trim() };
}

async function captureTitle(page: any, actor: any): Promise<string> {
  if (page?.title) return page.title();
  if (actor?.grabTitle) return actor.grabTitle();
  return '';
}

const ASSERTION_STEP_NAMES = new Set(['see', 'dontSee', 'seeElement', 'dontSeeElement', 'seeNumberOfVisibleElements', 'seeInField', 'dontSeeInField', 'seeInCurrentUrl', 'dontSeeInCurrentUrl']);

type StepListener = (step: any, error?: any) => void;

export const attachStepLogger = (target: ExecutedStep[], assertionsTarget?: Array<{ name: string; args: any[] }>): (() => void) => {
  const recorded = new WeakMap<object, ExecutedStep>();
  let batchFailed = false;
  const listener: StepListener = (step, error) => {
    if (!step?.toCode) return;
    if (isInternalStep(step)) return;

    const existing = recorded.get(step);
    if (existing) {
      if (!error && !existing.success) {
        existing.success = true;
        existing.error = undefined;
        batchFailed = target.some((entry) => !entry.success);
      }
      return;
    }
    if (batchFailed) return;

    const endedAt = performance.now();
    const executed: ExecutedStep = { command: stepCode(step), success: !error, startedAt: endedAt - (step.duration || 0), endedAt };
    if (error) {
      executed.error = errorToString(error);
      batchFailed = true;
    }
    recorded.set(step, executed);
    target.push(executed);
    if (assertionsTarget && ASSERTION_STEP_NAMES.has(step.name)) {
      assertionsTarget.push({ name: step.name, args: step.args || [] });
    }
    if (error) {
      tag('step').log(step, error);
      return;
    }
    tag('step').log(step);
  };
  const onPassed: StepListener = (step) => listener(step);
  codeceptjs.event.dispatcher.on(codeceptjs.event.step.passed, onPassed);
  codeceptjs.event.dispatcher.on(codeceptjs.event.step.failed, listener);
  return () => {
    codeceptjs.event.dispatcher.off(codeceptjs.event.step.passed, onPassed);
    codeceptjs.event.dispatcher.off(codeceptjs.event.step.failed, listener);
  };
};

function stepCode(step: any): string {
  const needsEscaping = (step.args || []).some((arg: any) => typeof arg === 'string' && arg.includes('"'));
  if (!needsEscaping) {
    if (!Object.keys(step.opts || {}).length) return step.toCode();
    const { elementIndex, ...rest } = step.opts;
    const args = [step.humanizeArgs()];
    if (Object.keys(rest).length) args.push(`step.opts(${JSON.stringify(rest)})`);
    let command = `${step.prefix}${step.actor}.${step.title}(${args.filter(Boolean).join(', ')})`;
    if (elementIndex !== undefined) command += `.at(${JSON.stringify(elementIndex)})`;
    return `${command}${step.suffix}`;
  }
  const args = (step.args || [])
    .filter((arg: any) => arg !== undefined)
    .map((arg: any) => {
      if (typeof arg === 'function') return arg.toString();
      if (arg && typeof arg.getMasked === 'function') return JSON.stringify(arg.getMasked());
      return JSON.stringify(arg);
    });
  if (Object.keys(step.opts || {}).length) args.push(`step.opts(${JSON.stringify(step.opts)})`);
  return `${step.prefix}${step.actor}.${step.name}(${args.join(', ')})${step.suffix}`;
}

const readFocusedElement = () => {
  const el = document.activeElement as any;
  if (!el || el === document.body) return null;

  const tag = el.tagName.toLowerCase();
  const textish = new Set(['text', 'search', 'email', 'password', 'url', 'tel', 'number']);
  let role = el.getAttribute('role') || tag;
  if (tag === 'textarea' || el.isContentEditable) role = 'textbox';
  if (tag === 'input' && textish.has(el.type)) role = 'textbox';
  if (tag === 'select') role = 'combobox';
  if (tag === 'a') role = 'link';

  const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.labels?.[0]?.textContent || el.textContent || '';
  const focused: { role: string; name: string; value?: string } = { role, name: label.trim().slice(0, 80) };

  const value = el.value ?? el.textContent;
  if (typeof value === 'string' && value) focused.value = value.slice(0, 200);
  return focused;
};

export interface ExecutedStep {
  command: string;
  success: boolean;
  error?: string;
  startedAt?: number;
  endedAt?: number;
}
