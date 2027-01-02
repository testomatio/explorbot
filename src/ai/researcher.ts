import dedent from 'dedent';
import { ActionResult } from '../action-result.js';
import { setActivity } from '../activity.ts';
import { type ExplorbotConfig, type ResearcherAgentConfig, agentSettings, outputPath } from '../config.ts';
import { executionController } from '../execution-controller.ts';
import type { ExperienceTracker } from '../experience-tracker.ts';
import type Explorer from '../explorer.ts';
import { Observability } from '../observability.ts';
import type { StateManager } from '../state-manager.js';
import { WebPageState } from '../state-manager.js';
import { Stats } from '../stats.ts';
import { diffAriaSnapshots } from '../utils/aria.ts';
import { ErrorPageError, type PageCondition, detectPageCondition } from '../utils/error-page.ts';
import { collapseRepeatedRows, isBodyEmpty } from '../utils/html.ts';
import { createDebug, tag } from '../utils/logger.js';
import { mdq } from '../utils/markdown-query.ts';
import { waitForDomChange, waitForPageReadiness } from '../utils/page-readiness.ts';
import { RulesLoader } from '../utils/rules-loader.ts';
import { annotatePageElements } from '../utils/web-annotate.ts';
import type { Agent, AgentDeps } from './agent.js';
import { UNDECIDED, pageEvidence } from './judge.ts';
import type { Navigator } from './navigator.ts';
import { ContextLengthError, type Provider } from './provider.js';
import { findSimilarResearch, getCachedResearch, getPreviousResearch, reportResearch, saveResearch } from './researcher/cache.ts';
import { type CoordinateMethods, WithCoordinates } from './researcher/coordinates.ts';
import { type DeepAnalysisMethods, WithDeepAnalysis } from './researcher/deep-analysis.ts';
import { detectFocusedSection, hasFocusedSection, markSectionAsFocused, pickDefaultFocusedSection } from './researcher/focus.ts';
import { type LocatorMethods, WithLocators } from './researcher/locators.ts';
import { type PaginationMethods, WithPagination } from './researcher/pagination.ts';
import { extractValidContainers, formatResearchSummary, parseResearchSections } from './researcher/parser.ts';
import { ResearchResult } from './researcher/research-result.ts';
import { type SectionMethods, WithSections } from './researcher/sections.ts';
import { type WallMethods, WithWalls } from './researcher/walls.ts';
import { locatorRule as generalLocatorRuleText } from './rules.js';
import { TaskAgent } from './task-agent.ts';

export type { Locator } from './researcher/locators.ts';

const debugLog = createDebug('explorbot:researcher');
const DEFAULT_TIMEOUT = 60;
const HIDDEN_CONTENT_STATEMENT = 'The page has collapsed or hidden content behind controls that open or expand it.';

export const POSSIBLE_SECTIONS = {
  overlay: 'dialog, modal, drawer, popup, or active form overlay',
  list: 'list area (items collection, table, cards, or list view)',
  detail: 'detail area (selected item preview or full details)',
  panes: 'screen is split into equal panes, describe each pane',
  content: 'main area of page',
  menu: 'page menu (toolbar, context actions, filters, dropdowns)',
  navigation: 'main navigation (top bar, sidebar, breadcrumbs)',
};

const ResearcherBase = WithWalls(WithSections(WithPagination(WithDeepAnalysis(WithCoordinates(WithLocators(TaskAgent as unknown as new (...args: any[]) => TaskAgent))))));

export interface Researcher extends LocatorMethods, CoordinateMethods, DeepAnalysisMethods, SectionMethods, PaginationMethods, WallMethods {}

export class Researcher extends ResearcherBase implements Agent {
  protected readonly ACTION_TOOLS = ['click'];
  emoji = '🔍';
  declare explorer: Explorer;
  declare provider: Provider;
  declare stateManager: StateManager;
  declare config: ExplorbotConfig;
  private experienceTracker!: ExperienceTracker;
  private hasScreenshotToAnalyze = false;
  private timedOutStates = new Set<string>();
  declare actionResult: ActionResult | undefined;

  constructor(deps: AgentDeps) {
    super(deps);
    this.experienceTracker = deps.stateManager.getExperienceTracker();
    this.settings.reasoning ??= 'low';
  }

  get settings(): ResearcherAgentConfig {
    return agentSettings(this.config, 'researcher');
  }

  isEnabled(): boolean {
    return this.settings.enabled !== false;
  }

  enable(): void {
    this.settings.enabled = true;
  }

  disable(): void {
    this.settings.enabled = false;
  }

  protected getNavigator(): Navigator {
    throw new Error('not implemented');
  }

  static getCachedResearch(state: WebPageState): string {
    if (state instanceof ActionResult) return getCachedResearch(state.baseHash);
    return getCachedResearch(ActionResult.fromState(state).baseHash);
  }

  getSystemMessage(): string {
    const currentUrl = this.stateManager.getCurrentState()?.url;
    const customPrompt = this.provider.getSystemPromptForAgent('researcher', currentUrl);
    return dedent`
    <role>
    You are senior QA focused on exploritary testig of web application.
    </role>

    ${customPrompt || ''}
    `;
  }

  async research(state: WebPageState, opts: ResearchOptions = {}): Promise<string> {
    if (opts.noTimeout) return this.researchPage(state, opts);

    const { baseHash } = ActionResult.fromState(state);
    if (!opts.force && this.timedOutStates.has(baseHash)) return getCachedResearch(baseHash);

    const research = await this.withinTimeout(() => this.researchPage(state, opts));
    if (research !== null) return research;
    this.timedOutStates.add(baseHash);
    return '';
  }

  async withinTimeout<T>(work: () => Promise<T>): Promise<T | null> {
    const timeout = this.settings.timeout ?? DEFAULT_TIMEOUT;
    if (timeout <= 0) return work();

    return executionController.withDeadline(timeout * 1000, async () => {
      try {
        return await work();
      } catch (error) {
        if (error instanceof ErrorPageError || !executionController.isDeadlineExceeded()) throw error;
        tag('warning').log(`Research took longer than ${timeout}s, continuing with the ARIA snapshot only`);
        return null;
      }
    });
  }

  async researchPage(state: WebPageState, opts: ResearchOptions = {}): Promise<string> {
    const { screenshot = false, force = false, deep = false, data = false, fix = true, light = false } = opts;
    const maxRetries = this.settings.retries ?? 2;
    let retriesLeft = opts._retriesLeft ?? maxRetries;
    this.actionResult = ActionResult.fromState(state);
    const stateHash = this.actionResult.baseHash;
    const researchState = { ...state, hash: stateHash };

    if (!force && stateHash) {
      const cached = getCachedResearch(stateHash);
      if (cached) {
        debugLog('Previous research result found');
        reportResearch(stateHash, cached);
        return cached;
      }
    }

    if (!this.isEnabled()) {
      debugLog('Researcher is disabled, answering with the recorded map');
      const recorded = getPreviousResearch(stateHash);
      if (recorded) reportResearch(stateHash, recorded);
      return recorded;
    }

    Stats.researches++;

    const sessionName = `researcher: ${state.url}`;
    return Observability.run(sessionName, { tags: ['researcher'], sessionId: stateHash }, async () => {
      const displayUrl = state.fullUrl || state.url;
      tag('info').log(`Researching ${displayUrl} to understand the context...`);
      if (light) tag('info').log('Light research: single pass, locator verification skipped');
      setActivity(`${this.emoji} Researching...`, 'action');

      const retrying = opts._retriesLeft !== undefined;
      if (!retrying) await this.ensureNavigated(displayUrl, screenshot && this.provider.hasVision());
      await this.hooksRunner.runBeforeHook('researcher', state.url);

      const { elements: annotatedElements } = await this.explorer.withPage(annotatePageElements);
      debugLog(`Annotated ${annotatedElements.length} interactive elements with eidx`);
      this.actionResult = await this.explorer.capture({ screenshot: screenshot && this.provider.hasVision() });

      const condition = detectPageCondition(this.actionResult!);
      if (condition === 'error') {
        tag('warning').log(`Detected error page at ${state.url}`);
        throw new ErrorPageError(state.url, this.actionResult!.title, this.actionResult!.httpStatus);
      }
      if (condition === 'loading' && !retrying) {
        const settled = await this.waitUntilSettled(screenshot);
        if (!settled) {
          tag('warning').log(`Page at ${state.url} did not finish loading within timeout, continuing with best-effort research`);
        }
      }
      if (this.actionResult!.overlay.isModal) await this.closeWall(screenshot);

      debugLog('Researching web page:', this.actionResult!.url);

      const combinedHtml = await this.actionResult!.combinedHtml();

      if (!deep && !force) {
        const similar = await findSimilarResearch(combinedHtml, state.url);
        if (similar) {
          tag('operation').log('Similar research found, reusing cached result');
          if (stateHash) saveResearch(researchState, similar, combinedHtml);
          tag('multiline').log(formatResearchSummary(similar));
          tag('success').log('Research complete (reused)');
          await this.hooksRunner.runAfterHook('researcher', state.url);
          return similar;
        }
      }

      const isOnCurrentState = this.actionResult!.getStateHash() === this.stateManager.getCurrentState()?.hash;
      this.hasScreenshotToAnalyze = !light && screenshot && this.provider.hasVision() && isOnCurrentState;

      const conversation = this.provider.startConversation(this.getSystemMessage(), 'researcher');

      const prompt = await this.buildResearchPrompt();
      conversation.addUserText(prompt);

      let researchText: string;
      let activeConversation = conversation;
      try {
        const invocationResult = await this.provider.invokeConversation(conversation, undefined, { agentName: 'researcher' });
        if (!invocationResult) throw new Error('Failed to get response from provider');
        researchText = invocationResult.response.text;
      } catch (error) {
        if (!(error instanceof ContextLengthError) || retriesLeft <= 0) {
          if (error instanceof ContextLengthError) {
            tag('warning').log('Output truncated. Try lowering reasoning effort or increasing maxOutputTokens in ai.config.');
          }
          throw error;
        }
        retriesLeft = 0;
        researchText = await this.researchBySections();
        executionController.throwIfDeadlineExceeded();
        activeConversation = this.provider.startConversation(this.getSystemMessage(), 'researcher');
      }

      const result = new ResearchResult(researchText, state.url);
      debugLog(`Original research response length: ${result.text.length} chars`);

      const interrupted = () => executionController.isInterrupted();

      // Stage 2: Test containers + locators
      result.parseLocators();
      debugLog(`Extracted ${result.locators.length} locators from research`);

      if (!light && !interrupted() && result.locators.length === 0 && retriesLeft > 0) {
        tag('warning').log(`No locators parsed, retrying research (${maxRetries - retriesLeft + 1}/${maxRetries})...`);
        await new Promise((r) => setTimeout(r, 1000));
        return this.researchPage(state, { ...opts, force: true, _retriesLeft: retriesLeft - 1 });
      }

      if (!light && !interrupted()) {
        const brokenContainers = await this.resolveContainers(result);
        const containerCount = result.containers.length;
        if (containerCount > 0 && brokenContainers.length === containerCount && retriesLeft > 0) {
          tag('warning').log(`All ${containerCount} containers broken, retrying research (${maxRetries - retriesLeft + 1}/${maxRetries})...`);
          await new Promise((r) => setTimeout(r, 2000));
          return this.researchPage(state, { ...opts, force: true, _retriesLeft: retriesLeft - 1 });
        }

        for (const loc of result.locators) {
          if (loc.container && brokenContainers.some((c) => c.locator === loc.container)) {
            loc.valid = false;
            loc.error = 'container broken';
          }
        }

        const toTest = result.locators.filter((l) => l.valid === null);
        await this.testLocators(toTest);
      }

      // Stage 3: Fix broken sections via AI conversation continuation
      if (!light && !interrupted() && fix && result.locators.some((l) => l.valid === false)) {
        await this.fixBrokenSections(result, activeConversation);
      }

      // Focused section: unified Playwright probe (HTML+CSS+visibility).
      // Must run BEFORE visuallyAnnotateContainers — annotation overlays inject z-index 99998+ which would pollute the scoring.
      if (!interrupted() && this.hasScreenshotToAnalyze) {
        const sections = parseResearchSections(result.text);
        const focused = await this.explorer.withPage((page) => detectFocusedSection(page, sections));
        if (focused) markSectionAsFocused(result, focused);
      }

      // Stage 4: Visual analysis
      if (!interrupted() && this.hasScreenshotToAnalyze) {
        const validContainers = extractValidContainers(result.text);
        result.parseLocators();
        const freshContainerLocs = result.containerLocators;
        await this.testLocators(freshContainerLocs, { scope: true });
        const freshBroken = freshContainerLocs.filter((l) => l.valid === false).map((l) => l.locator);
        const containers = validContainers.filter((c) => !freshBroken.includes(c.css));
        await this.visuallyAnnotateElements({ containers });
        this.actionResult = await this.explorer.capture({ screenshot: true });
        const visualResult = await this.analyzeScreenshotForVisualProps().finally(() => this.removeVisualAnnotations());
        if (visualResult.elements.size > 0) {
          await this.mergeVisualData(result, visualResult.elements);
          result.parseLocators();
        }
        if (visualResult.pagePurpose || visualResult.primaryActions?.length) {
          const lines: string[] = ['## Primary Actions', ''];
          if (visualResult.pagePurpose) lines.push(visualResult.pagePurpose, '');
          if (visualResult.primaryActions?.length) lines.push(...visualResult.primaryActions);
          result.text = `${lines.join('\n')}\n\n${result.text}`;
        }

        // Focused section: visual fallback
        if (!hasFocusedSection(result.text) && visualResult.focusedSection) {
          markSectionAsFocused(result, visualResult.focusedSection);
        }
      }

      // Stage 5: Backfill broken elements
      if (!light && !interrupted()) {
        await this.backfillCoordinates(result);
        await this.backfillBrokenLocators(result);
      }

      if (!light && !interrupted()) {
        await this.detectPagination(result);
      }

      // Focused section: final fallback (vision-only — without a screenshot we don't infer focus)
      if (this.hasScreenshotToAnalyze && !hasFocusedSection(result.text)) {
        const sections = parseResearchSections(result.text);
        const fallback = pickDefaultFocusedSection(sections);
        if (fallback) markSectionAsFocused(result, fallback);
      }

      const keepMap = (error: Error) => {
        if (!executionController.isDeadlineExceeded()) throw error;
      };

      if (!interrupted() && deep && (await this.hasHiddenContent().catch(keepMap)) && !interrupted()) {
        try {
          await this.performDeepAnalysis(researchState, result);
        } catch (err) {
          tag('warning').log(`Deep analysis failed, continuing with best-effort research: ${err instanceof Error ? err.message : err}`);
        }
      }

      if (!interrupted() && data) {
        const extractedData = await this.extractData(state).catch(keepMap);
        if (extractedData) result.text += `\n\n## Data\n\n${extractedData}`;
      }

      if (interrupted()) {
        tag('info').log('Research interrupted, returning partial result');
      }

      result.cleanup();

      let researchFile: string | null = null;
      if (stateHash && !light) {
        researchFile = saveResearch(researchState, result.text, combinedHtml);
      }

      const summaryText = mdq(result.text).query('section2(/^summary/i)').query('paragraph[0]').text().trim();
      const summaryLine = summaryText.split('\n')[0]?.trim().slice(0, 200);
      if (summaryLine) this.experienceTracker.updateSummary(this.actionResult!, summaryLine);

      tag('multiline').log(formatResearchSummary(result.text, { visionUsed: this.hasScreenshotToAnalyze }));
      tag('success').log('Research complete');
      if (researchFile) tag('operation').log(`Research file saved to: ${researchFile}`);
      if (this.actionResult?.screenshotFile) {
        const screenshotPath = outputPath('states', this.actionResult.screenshotFile);
        tag('operation').log(`UI screenshot: file://${screenshotPath}`);
      }

      await this.hooksRunner.runAfterHook('researcher', state.url);
      return result.text;
    });
  }

  private async ensureNavigated(url: string, screenshot?: boolean): Promise<void> {
    if (!this.actionResult) {
      debugLog('No action result, navigating to URL');
      this.actionResult = await this.explorer.visit(url, { screenshot });
      return;
    }

    const isOnCurrentState = this.actionResult.getStateHash() === this.stateManager.getCurrentState()?.hash;
    const stateHtml = await this.actionResult.combinedHtml();
    const isEmpty = isBodyEmpty(stateHtml);

    if (!isEmpty && isOnCurrentState) {
      if ((!this.actionResult.screenshot && screenshot) || !this.actionResult.ariaSnapshot) {
        this.actionResult = await this.explorer.capture({ screenshot });
      }
      return;
    }

    if (isEmpty && isOnCurrentState) {
      debugLog('HTML body empty on current URL, waiting for content');
      tag('step').log('Page body is empty, waiting for content...');
      this.actionResult = await this.explorer.visit(url, { screenshot: screenshot ?? false });
      await this.waitUntilSettled(screenshot ?? false);
      return;
    }

    debugLog('Not on current state, navigating to URL');
    tag('step').log('Navigating to URL...');

    this.actionResult = await this.explorer.visit(url, { screenshot: screenshot ?? false });
  }

  private async waitUntilSettled(screenshot: boolean): Promise<boolean> {
    const errorPageTimeout = this.settings.errorPageTimeout ?? 10;
    const deadline = Date.now() + errorPageTimeout * 1000;

    for (let remaining = errorPageTimeout * 1000; remaining > 0; remaining = deadline - Date.now()) {
      const rendered = await this.explorer.withPage((page) => waitForPageReadiness(page, { timeout: remaining, spinnerSelectors: this.config.playwright.spinnerSelectors }));
      await this.explorer.withPage(annotatePageElements);
      this.actionResult = await this.explorer.capture({ screenshot: screenshot && this.provider.hasVision() });
      const condition = await this.pageCondition(rendered);
      if (condition === 'error') throw new ErrorPageError(this.actionResult!.url, this.actionResult!.title, this.actionResult!.httpStatus);
      if (condition === 'ok') return true;

      tag('step').log('Page is still loading, waiting for content...');
      if (!(await this.explorer.withPage((page) => waitForDomChange(page, deadline - Date.now())))) return false;
    }

    return false;
  }

  private async pageCondition(rendered: boolean): Promise<PageCondition> {
    const condition = detectPageCondition(this.actionResult!);
    if (condition !== 'loading') return condition;
    if (!this.judge && rendered) return 'ok';
    if (!this.judge) return condition;

    const conditions: Record<string, PageCondition> = {
      'still loading: blank, splash screen, skeleton or loading placeholder': 'loading',
      'error page: shows an error instead of the requested content': 'error',
      'loaded: the main content is rendered': 'ok',
    };
    const decision = await this.judge.decide('The page was blank or barely rendered when it opened. What state is it in now?', [...Object.keys(conditions), UNDECIDED], pageEvidence(this.actionResult!));
    return conditions[decision.value ?? ''] || 'ok';
  }

  private async hasHiddenContent(): Promise<boolean> {
    const captured = await this.explorer.capture({ screenshot: true });
    const hidden = await this.provider.oracle(HIDDEN_CONTENT_STATEMENT, pageEvidence(captured), { agentName: 'researcher', screenshot: captured.screenshot, telemetry: { functionId: 'researcher.hasHiddenContent' } });
    if (hidden === null) {
      tag('warning').log('Could not check the page for hidden content, running deep analysis');
      return true;
    }
    if (!hidden) tag('step').log('Nothing to expand on this page, skipping deep analysis');
    return hidden;
  }

  private getConfiguredSections(): Record<string, string> {
    const configSections = this.settings.sections;
    if (!configSections?.length) return POSSIBLE_SECTIONS;
    const filtered: Record<string, string> = {};
    for (const key of configSections) {
      if (key in POSSIBLE_SECTIONS) filtered[key] = POSSIBLE_SECTIONS[key as keyof typeof POSSIBLE_SECTIONS];
    }
    return Object.keys(filtered).length > 0 ? filtered : POSSIBLE_SECTIONS;
  }

  private researchRules(): string {
    const sections = this.getConfiguredSections();
    const currentUrl = this.stateManager.getCurrentState()?.url || '';
    return dedent`
      <task>
      Examine the page and explain its main purpose from the user perspective.
      Identify the primary user actions and break the page into sections.
      Provide a UI map report in markdown.
      </task>

      <rules>
      - Explain what the user can achieve on this page.
      - Focus on primary user actions and interactive elements only.
      - Research all menus and navigational areas.
      - Ignore decorative sidebars, footer-only links, and external links.
      - Detect layout patterns: list/detail split, 2-pane, or 3-pane layouts.
      - In split-pane layouts, keep global toolbar, list pane, and detail pane as separate sections. Do not copy toolbar/list elements into the detail section unless they are physically inside that detail container.
      - If the URL or page state opens an entity detail panel, describe that panel as the active detail context and include its close/back/pin controls when present.
      - If an element has data-explorbot-hit="covered" or "offscreen", do not present it as directly actionable. Prefer the overlay, drawer, dialog, or focused section covering it, and mention what must be dismissed or revealed first.
      - Every distinct control MUST appear in exactly one matching UI map section — describe icon-only buttons by their visual role.
      - Every UI map row needs a CSS selector; ARIA may be "-" for icon-only buttons, CSS must never be "-".
      - Mark elements with likely hover interactions (title, aria-describedby, menu items with submenus) as "(hover)".
      </rules>

      ${generalLocatorRuleText}

      ${RulesLoader.loadRules('researcher', ['ui-map-table', 'list-element', 'container-rules', 'pagination'], currentUrl)}

      <section_identification>
      Identify page sections in this priority order:
      ${Object.entries(sections)
        .map(([name, description]) => `* ${name}: ${description}`)
        .join('\n')}

      - Sections can overlap; prefer more detailed sections over broader ones.
      - Section tables must list only elements physically inside the declared container. If a control belongs to a global toolbar, list it only in the toolbar section.
      - Never name a section "Focus" or "Focused" — use what it contains (Detail, Modal, Form, Content, List).
      - Omit sections that are not present or not relevant.
      - Each section needs a container CSS locator; UI map CSS locators are relative to it.
      </section_identification>

      <section_format>
      ## Section Name

      Explanation of this section and its purpose.

      > Container: '.container-css-selector'

      | Element | ARIA | CSS | eidx |
      </section_format>
    `;
  }

  private async buildResearchPrompt(): Promise<string> {
    if (!this.actionResult) throw new Error('actionResult is not set');

    const html = collapseRepeatedRows(await this.actionResult.combinedHtml());
    const knowledge = this.knowledgeTracker.renderRelevantContext(this.actionResult);

    const ariaSnapshot = this.actionResult.getCompactARIA();

    return dedent`
      Analyze this web page and describe its sections and controls in a concise markdown report.

      ${this.researchRules()}

      URL: ${this.actionResult.url || 'Unknown'}
      Title: ${this.actionResult.title || 'Unknown'}

      <eidx_mapping>
      Elements have \`eidx\` attribute (e.g. \`eidx="5"\`) — include its value in the eidx column.
      Never include \`eidx\` attribute in CSS or XPath selectors.
      </eidx_mapping>

      <context>
      HTML Content:
      ${html}

      ${ariaSnapshot ? `ARIA Tree:\n${ariaSnapshot}` : ''}
      </context>

      ${knowledge}

      <output>

      <output_rules>
      - Please provide a structured analysis in markdown format divided by sections
      - Use tables for section UI maps only.
      - List sections by provided priorities: ${Object.keys(this.getConfiguredSections()).join(', ')}
      - If a section is not present, do not include it in the output.
      - Include coordinates when available from screenshot analysis. Use "-" when not available.
      - If some sections are not present, do not include them in the output.
      - Proposed sections must be relevant to the page.
      - Put every distinct control of the page into the appropriate section.
      - At minimum include Main section if no other sections are clear.
      - For pane sections, explain the relationship between panes.
      - Each section must include only its relevant UI elements.
      - Follow <section_format> and provided <section_example> when describing sections.
      - When a section contains a list of similar data items (records, entities, rows — content that varies by data, not by app UI), output it as a Data section with NO table.
      - Data section heading MUST be a level-2 heading (##) that starts exactly with "Data:" — for example: "## Data: Suites List". Do NOT use ### or add section numbers.
      - Data sections must NOT include a UI map table. Only include the container and a brief summary line. The controls its items repeat go once into the table of the section that holds the list.
      - When the data list has controls that move between pages of the collection, add "> Pagination: controls" under its container.
      - Example data section:

      ## Data: Suites List

      > Container: \`.suites-list-content\`

      Suite items, 13 items. List of test suites with expand/collapse buttons.
      </output_rules>


    `;
  }

  private getScreenshotFromState(state: WebPageState): { actionResult: ActionResult; image: Buffer } | null {
    const actionResult = ActionResult.fromState(state);
    const image = actionResult.screenshot;
    if (!image) {
      debugLog('No screenshot found', actionResult);
      return null;
    }
    return { actionResult, image };
  }

  async checkElementLocation(state: WebPageState, elementDescription: string): Promise<string | null> {
    const screenshotData = this.getScreenshotFromState(state);
    if (!screenshotData) return null;

    const { actionResult, image } = screenshotData;
    tag('step').log('Checking element location on screenshot');
    const prompt = dedent`
        <role>
        You are a precise UI inspector focused on confirming a single interface element on a webpage screenshot.
        </role>

        <task>
        Focus ONLY on the element described as: "${elementDescription}".
        Determine whether it is present and usable. If you locate it, respond with a short sentence describing the element and include its coordinates in the format "<description> at <x>X, <y>Y" (numbers must be integers followed by X and Y respectively).
        If it is not visible or cannot be reached, explain that it was not found and provide a brief suggestion.
        Do not list other elements.
        </task>

        <rules>
        - Keep the answer under two sentences.
        - Mention if the element is obscured or disabled when applicable.
        - Always include coordinates only when the element is found.
        - Coordinates must follow the pattern "123X, 456Y" with X and Y suffixes.
        </rules>

        URL: ${actionResult.url || 'Unknown'}
        Title: ${actionResult.title || 'Unknown'}

        The screenshot is provided below.
        `;

    const r = await this.provider.processImage(prompt, image.toString('base64'));
    return r.text;
  }

  async checkDragPoints(state: WebPageState, fromDescription: string, toDescription: string): Promise<string | null> {
    const screenshotData = this.getScreenshotFromState(state);
    if (!screenshotData) return null;

    const { actionResult, image } = screenshotData;
    tag('step').log('Locating drag points on screenshot');
    const prompt = dedent`
        <role>
        You are a precise UI inspector preparing a drag-and-drop operation on a webpage screenshot.
        </role>

        <task>
        Locate the element to grab: "${fromDescription}".
        Locate the drop target: "${toDescription}".
        When both are visible, respond with one short sentence naming each and give the point
        coordinates: the grab point at the center of what is dragged, the drop point at the center
        of where it must land. End the answer with "grab <x>X, <y>Y; drop <x>X, <y>Y"
        (numbers must be integers followed by X and Y respectively).
        If either element is not visible or cannot be reached, say which one and why — no coordinates then.
        Do not describe other elements.
        </task>

        <rules>
        - Keep the answer under three sentences.
        - Give both points only when both elements are located.
        - Coordinates must follow the pattern "123X, 456Y" with X and Y suffixes.
        </rules>

        URL: ${actionResult.url || 'Unknown'}
        Title: ${actionResult.title || 'Unknown'}

        The screenshot is provided below.
        `;

    const r = await this.provider.processImage(prompt, image.toString('base64'));
    return r.text;
  }

  async answerQuestionAboutScreenshot(state: WebPageState, question: string): Promise<string | null> {
    const screenshotData = this.getScreenshotFromState(state);
    if (!screenshotData) return null;

    const { actionResult, image } = screenshotData;
    tag('step').log('Answering question about screenshot');
    const prompt = dedent`
      <role>
      You are a UI analyst examining a webpage screenshot to answer specific questions about its state or content.
      </role>

      <task>
      Answer the following question about the webpage screenshot: "${question}"

      Examine the screenshot carefully and provide a clear, concise answer based on what you observe.
      Be specific and factual in your response.
      If the question cannot be answered from the screenshot alone, explain what information is missing.
      </task>

      <rules>
      - Provide a direct answer to the question.
      - Be specific and reference visual elements when relevant.
      - If the answer requires checking form fields, buttons, or other UI elements, describe their state clearly.
      - Keep the response focused and under 5 sentences unless more detail is needed.
      </rules>

      URL: ${actionResult.url || 'Unknown'}
      Title: ${actionResult.title || 'Unknown'}

      The screenshot is provided below.
      `;

    const r = await this.provider.processImage(prompt, image.toString('base64'));
    return r.text;
  }

  async extractData(state: WebPageState): Promise<string> {
    const actionResult = ActionResult.fromState(state);
    tag('step').log('Extracting data from page');

    const html = await actionResult.combinedHtml();

    const prompt = dedent`
      <task>
      Extract all domain-specific content data items from this HTML page.
      Focus only on actual content entities that represent business data, not navigation or UI controls.
      </task>

      <rules>
      Include:
      - Articles, posts, products, items, entries, records, cards, listings
      - User profiles, accounts, entities
      - Documents, files, resources that can be accessed individually
      - Any data items that have their own detail pages
      - Content that represents actual domain entities (users, products, tasks, etc.)

      Exclude:
      - Navigation menus, breadcrumbs, pagination controls
      - Buttons, form inputs, search boxes, filters
      - Headers, footers, sidebars (unless they contain actual content items)
      - UI controls, toolbars, action buttons
      - Links that are purely navigational (home, about, contact, etc.)
      - Decorative elements, logos, icons without content
      - Empty placeholders or loading states

      Type requirements:
      - The type field must be explicit and specific to the domain
      - Use precise type names: "article", "comment", "product", "review", "order", etc.
      - Never use generic terms like "content", "item", "element", "entry", "data"
      - Infer the specific type from context, HTML structure, URL patterns, or semantic meaning
      - Each distinct domain entity type should have its own specific name
      </rules>

      <output_format>
      Return a markdown table with columns: type | title | link | meta

      - type: Explicit and specific category of the content item. Must be a precise type name, not generic terms.
        Examples: "article", "comment", "product", "user", "task", "document", "post", "review", "order", "project".
        DO NOT use generic types like "content", "item", "element", "entry" - always use the specific domain type.
        If unsure, infer the type from the context, URL structure, or surrounding elements.
      - title: Display name or heading of the item
      - link: URL or relative path to the item's detail page if available, otherwise "-"
      - meta: Additional metadata (author, date, status, etc.) as key-value pairs or "-"
      </output_format>

      <example>
      For a blog listing page with comments, extract:
      | type | title | link | meta |
      | article | "Getting Started with Testing" | "/articles/getting-started" | "author: John, date: 2024-01-15" |
      | article | "Advanced Patterns" | "/articles/advanced-patterns" | "author: Jane, date: 2024-01-20" |
      | comment | "Great tutorial!" | "/articles/getting-started#comment-1" | "author: Alice, date: 2024-01-16" |

      Correct types: "article", "comment", "product", "review", "user", "order"
      Incorrect types: "content", "item", "element", "entry", "data"

      Do NOT include navigation like:
      - "Home" link
      - "Next Page" button
      - Search input field
      - Category filter dropdown
      </example>

      URL: ${actionResult.url || 'Unknown'}
      Title: ${actionResult.title || 'Unknown'}

      HTML:
      ${html}
    `;

    const model = this.provider.getModelForAgent('researcher');
    const r = await this.provider.chat([{ role: 'user', content: prompt }], model, { agentName: 'researcher', telemetryFunctionId: 'researcher.extractData' });

    return r.text;
  }

  async summary(state: WebPageState, opts: { allowNewResearch?: boolean } = {}): Promise<string> {
    const { allowNewResearch = false } = opts;
    let researchText = Researcher.getCachedResearch(state);
    if (!researchText && allowNewResearch) {
      researchText = await this.research(state);
    }
    if (!researchText) return '';
    return this.extractBrief(researchText);
  }

  extractBrief(researchText: string): string {
    return mdq(researchText)
      .query('section2')
      .each()
      .map((s) => {
        const heading = s.query('h2').text().trim();
        const paragraph = s.query('paragraph[0]').text().trim();
        const elements = s
          .query('table')
          .toJson()
          .map((row) => Object.values(row)[0])
          .filter(Boolean);

        const parts = [heading];
        if (paragraph) parts.push(paragraph);
        if (elements.length) parts.push(`Elements: ${elements.join(', ')}`);
        if (heading.toLowerCase() === 'primary actions') {
          const listItems = s.query('list').text().trim();
          if (listItems) parts.push(listItems);
        }
        return parts.join('\n');
      })
      .filter(Boolean)
      .join('\n\n');
  }

  async navigateTo(url: string): Promise<void> {
    await this.explorer.visit(url);
  }

  async cancelInUi() {
    const beforeAria = this.stateManager.getCurrentState()?.ariaSnapshot || null;

    let click = "I.click('//body')";
    if (Stats.capabilities.coordinateClicks) click = 'I.clickXY(0, 0)';
    await this.explorer.action().execute(click);
    if (diffAriaSnapshots(beforeAria, this.stateManager.getCurrentState()?.ariaSnapshot || null).text) return;

    await this.explorer.action().execute(`I.pressKey('Escape')`);
  }
}

interface ResearchOptions {
  screenshot?: boolean;
  force?: boolean;
  deep?: boolean;
  data?: boolean;
  fix?: boolean;
  light?: boolean;
  noTimeout?: boolean;
  _retriesLeft?: number;
}
