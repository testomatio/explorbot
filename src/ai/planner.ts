import dedent from 'dedent';
import { ActionResult } from '../action-result.ts';
import { setActivity } from '../activity.ts';
import { ConfigParser } from '../config.ts';
import type { ExperienceTracker } from '../experience-tracker.ts';
import { Observability } from '../observability.ts';
import type { StateManager } from '../state-manager.js';
import { Stats } from '../stats.ts';
import { Suite } from '../suite.ts';
import { Plan, Test } from '../test-plan.ts';
import { PlanningBlockedError } from '../utils/error-page.ts';
import { createDebug, tag } from '../utils/logger.js';
import { loop } from '../utils/loop.ts';
import { jsonToTable } from '../utils/markdown-parser.ts';
import { mdq } from '../utils/markdown-query.js';
import { RulesLoader } from '../utils/rules-loader.ts';
import { findPlanMarkdownProblems, parsePlansFromMarkdownText, planToCompactAiContext, readPlanMarkdownComment } from '../utils/test-plan-markdown.ts';
import type { Agent, AgentDeps } from './agent.js';
import { Conversation } from './conversation.ts';
import { EXPLICIT_TOOL_NAMES } from './explicit-tools.ts';
import type { Fisherman } from './fisherman.ts';
import { pageEvidence } from './judge.ts';
import { WithSessionDedup } from './planner/session-dedup.ts';
import { getActiveStyle } from './planner/styles.ts';
import { WithSubPages, getPlannedByStateHash, getRegisteredPlan, registerPlan } from './planner/subpages.ts';
import type { Provider } from './provider.js';
import { POSSIBLE_SECTIONS, type Researcher } from './researcher.ts';
import { findSimilarStateHash } from './researcher/cache.ts';
import { hasFocusedSection } from './researcher/focus.ts';
import { capabilityGroundingRule, dataProtectionRules, fileUploadRule } from './rules.ts';
import { type Scout, ScoutQuery } from './scout.ts';

const debugLog = createDebug('explorbot:planner');

const MAX_FORMAT_ATTEMPTS = 3;
const BLOCKED_PAGE_STATEMENT = 'The page is blocked: instead of the content its URL is for, it shows what prevents access to that content.';

const PlannerBase = WithSessionDedup(WithSubPages(Object as unknown as new (...args: any[]) => object));

export class Planner extends PlannerBase implements Agent {
  emoji = '📋';
  provider: Provider;
  stateManager: StateManager;
  private experienceTracker: ExperienceTracker;
  private knowledgeTracker: AgentDeps['knowledgeTracker'];

  MIN_TASKS = 3;
  MAX_TASKS = 12;
  private minTasksOverride?: number;
  private maxTasksOverride?: number;
  currentPlan: Plan | null = null;
  freshStart = false;
  private lastStyleName = '';
  private lastSuite: Suite | null = null;
  researcher: Researcher;
  private fisherman: Fisherman | null = null;
  private scout: Scout | null = null;
  private codeChanges = '';
  private targetPages = '';

  constructor(deps: AgentDeps, researcher: Researcher) {
    super();
    this.provider = deps.ai;
    this.researcher = researcher;
    this.stateManager = deps.stateManager;
    this.experienceTracker = deps.stateManager.getExperienceTracker();
    this.knowledgeTracker = deps.knowledgeTracker;
  }

  setFisherman(fisherman: Fisherman): void {
    this.fisherman = fisherman;
  }

  setScout(scout: Scout): void {
    this.scout = scout;
  }

  setCodeChanges(changes: string): void {
    this.codeChanges = changes;
  }

  setTargetPages(pages: string): void {
    this.targetPages = pages;
  }

  private get sectionOrder(): string[] {
    return ConfigParser.getInstance().getConfig().ai?.agents?.researcher?.sections || Object.keys(POSSIBLE_SECTIONS);
  }

  private get docsWeight(): number {
    const value = ConfigParser.getInstance().getConfig().ai?.agents?.planner?.docsWeight ?? 70;
    return Math.max(0, Math.min(100, value));
  }

  private get effectiveMinTasks(): number {
    if (this.minTasksOverride !== undefined) return this.minTasksOverride;
    return ConfigParser.getInstance().getConfig().ai?.agents?.planner?.minTests ?? this.MIN_TASKS;
  }

  private get effectiveMaxTasks(): number {
    if (this.maxTasksOverride !== undefined) return this.maxTasksOverride;
    return ConfigParser.getInstance().getConfig().ai?.agents?.planner?.maxTests ?? this.MAX_TASKS;
  }

  setTestCount(opts: { minTests?: number; maxTests?: number }): void {
    if (opts.minTests !== undefined) this.minTasksOverride = opts.minTests;
    if (opts.maxTests !== undefined) this.maxTasksOverride = opts.maxTests;
  }

  private getDefaultStartUrl(state: { url: string }): string {
    return state.url;
  }

  getSystemMessage(feature?: string): string {
    const currentUrl = this.stateManager.getCurrentState()?.url;
    const customPrompt = this.provider.getSystemPromptForAgent('planner', currentUrl);
    const featureDirective = feature
      ? `\n    IMPORTANT: The user requested to focus specifically on: "${feature}"\n    ALL scenarios MUST be directly related to this feature. Do not propose generic page tests unrelated to it.\n    Use the user's exact wording to guide scenario names — do not substitute different entities (e.g., do not plan "suite" actions when user said "test").`
      : '';
    const focusExistingDataDirective = feature
      ? '\n    If this focus asks for search, filter, tabs, sorting, or list behavior involving existing items, only use item names/values visible in the provided page research. If no concrete visible item names/values are present, do NOT propose scenarios that require an existing known item; propose no-match search, empty-state, clear-search, tab/filter empty-list, or other read-only list behavior instead.'
      : '';
    return dedent`
    <role>
    You are ISTQB certified senior manual QA planning exploratory testing session of a web application.
    Each test scenario must complete a meaningful user workflow — not just open a UI element and verify it exists.
    Bad: "Open the Help panel" — just opens something.
    Good: "Create a new post and verify it appears in the list" — completes a business action.
    </role>
    <task>
      List possible testing scenarios for the web page.
      For each scenario provide:
      - Steps: specific actions forming a complete workflow
      - Expected outcomes: observable business results to verify

      Focus on completing meaningful actions, not just verifying UI elements exist.
      Start with positive scenarios and then move to negative scenarios
      Tests must be atomic and independent of each other
      Tests must be relevant to the page
      Tests must be achievable from UI
      Tests must be verifiable from UI
      One test verifies ONE business operation: the steps that reach it, the action itself, and its verification.
      Steps that only reach the action — opening a form, expanding a panel, creating or locating the item to act on — belong to that test. A second operation with its own verification does not.
      Bad: "Open delete dropdown" + "Confirm deletion" — these are ONE test, not two.
      Bad: "Search for X" + "Verify search results" — searching and verifying is ONE test.
      Bad: "Leave field empty" + "Click submit" — that's one negative test, not two.
      Bad: "Create a record, rename it, delete it" — three verified operations, so THREE tests, not one.
      Good: "Rename existing record and verify the new title" — ONE test; creating is skipped, we assume record already exists, only the rename is verified.
      You may rely on another test having run first in case we deal with empty state and no relevant data was created yet and we expect another our test creates it
      When the page reports a record is missing or unavailable, it is not a testable surface — plan list-level or recovery behavior instead of operations on that record.${featureDirective}${focusExistingDataDirective}
    </task>

    ${customPrompt || ''}
    `;
  }

  setPlan(plan: Plan): void {
    this.currentPlan = plan;
  }

  static getCachedPlan(url: string): Plan | null {
    return getRegisteredPlan(url)?.plan || null;
  }

  async plan(feature?: string, style?: string, parentPlan?: Plan): Promise<Plan> {
    Stats.plans++;
    const state = this.stateManager.getCurrentState();
    debugLog('Planning:', state?.url);
    if (!state) throw new Error('No state found');

    if (!feature && !this.currentPlan && state.url) {
      const similar = this.findSimilarPlan(state.url);
      if (similar) {
        tag('info').log(`Similar page already planned: ${similar.url} (${similar.plan.tests.length} tests)`);
        this.registerPlanInSession(similar.plan);
        return similar.plan;
      }

      const actionResult = ActionResult.fromState(state);
      const combinedHtml = await actionResult.combinedHtml();
      const similarHash = await findSimilarStateHash(combinedHtml, state.url);
      if (similarHash) {
        const planned = getPlannedByStateHash(similarHash);
        if (planned) {
          tag('info').log(`Page content similar to already-planned: ${planned.url} — skipping`);
          this.registerPlanInSession(planned.plan);
          return planned.plan;
        }
      }
    }

    if (!this.freshStart && !this.currentPlan && state.url) {
      this.currentPlan = Planner.getCachedPlan(state.url);
      if (this.currentPlan) {
        tag('step').log(`Loaded cached plan: "${this.currentPlan.title}"`);
      }
    }
    this.freshStart = false;

    setActivity(`${this.emoji} Planning...`, 'action');
    if (style) tag('info').log(`Planning style: ${style}`);

    const tags = ['planner'];
    if (style) tags.push(style);

    const existingTestScenarios = this.getExistingTestFileScenarios(state.url);

    const result = await Observability.run(`planner: ${state.url}`, { tags, sessionId: state.url }, async () => {
      const actionResult = ActionResult.fromState(state);
      if (!feature && !this.currentPlan) {
        const blocked = await this.provider.oracle(BLOCKED_PAGE_STATEMENT, pageEvidence(actionResult), { agentName: 'planner', telemetry: { functionId: 'planner.blockedPage' } });
        if (blocked) throw new PlanningBlockedError(state.url, `it shows "${actionResult.h1 || actionResult.title}" instead of its content`, feature, style);
      }
      const conversation = await this.buildConversation(actionResult, style, parentPlan, feature);

      if (feature) {
        tag('step').log(`Focusing on ${feature}`);
        conversation.addUserText(`CRITICAL: Every scenario must focus on: "${feature}". Use the user's exact wording — do not substitute different entities. Skip unrelated page elements.`);
      } else {
        tag('step').log('Focusing on main content of this page');
      }

      debugLog('Sending planning prompt to AI provider');

      let markdown = '';
      await loop(
        async ({ stop, iteration }) => {
          const response = await this.provider.chat(conversation.messages, conversation.model, { agentName: 'planner' });
          markdown = response.text;
          const problems = findPlanMarkdownProblems(markdown);
          if (problems.length === 0) stop();
          if (iteration >= MAX_FORMAT_ATTEMPTS) throw new Error(`Planner output does not match the plan format: ${problems.join('; ')}`);
          debugLog('Plan format problems: %o', problems);
          conversation.addAssistantText(markdown);
          conversation.addUserText(dedent`
            Your plan does not match the required format:
            ${problems.map((problem) => `- ${problem}`).join('\n')}
            Rewrite the whole plan in the format from <output_format>. Keep the same scenarios; fix only the structure.
          `);
        },
        { maxAttempts: MAX_FORMAT_ATTEMPTS, interruptible: false }
      );

      const defaultStartUrl = this.getDefaultStartUrl(state);
      markdown = mdq(markdown).query('h1').first().insertAfter(`### Prerequisite\n\n* URL: ${defaultStartUrl}`).toString();
      const parsedPlan = parsePlansFromMarkdownText(markdown)[0];
      const fromPlanning = parsedPlan?.tests || [];
      const blockedBy = readPlanMarkdownComment(markdown, 'blocked');
      const prerequisite = readPlanMarkdownComment(markdown, 'prerequisite');

      if (!this.currentPlan && fromPlanning.length === 0 && blockedBy) {
        tag('warning').log(`Page is not plannable: ${blockedBy}`);
      }
      if (!this.currentPlan && fromPlanning.length === 0 && prerequisite) {
        throw new PlanningBlockedError(state.url, prerequisite, feature, style);
      }

      return { tests: fromPlanning, planName: parsedPlan?.title };
    });

    const tests = result.tests;
    debugLog('Created tests:', tests);

    for (const test of tests) {
      if (await this.needsExplicitTools(test)) test.explicitTools = [...EXPLICIT_TOOL_NAMES];
    }

    if (!this.currentPlan) {
      const cached = state.url ? getRegisteredPlan(state.url) : null;
      const planName = feature || cached?.plan.title || result.planName || state.url;
      this.currentPlan = new Plan(planName);
      this.currentPlan.url = this.getDefaultStartUrl(state);
      const defaultStartUrl = this.getDefaultStartUrl(state);
      if (parentPlan) this.currentPlan.parentPlan = parentPlan;
      const allPreviousScenarios = this.getPreviousSessionScenarios();
      for (const s of existingTestScenarios) allPreviousScenarios.add(s);
      for (const t of tests) {
        if (allPreviousScenarios.has(t.scenario.toLowerCase())) continue;
        t.style = this.lastStyleName;
        t.startUrl = defaultStartUrl;
        this.currentPlan.addTest(t);
      }
    } else {
      tag('step').log(`Expanding plan: "${this.currentPlan.title}"`);
      this.currentPlan.nextIteration();
      const newTests = this.addNewTests(tests, this.getDefaultStartUrl(state));
      if (newTests.length > 0) {
        const summary = `New scenarios:\n${newTests.map((t) => `+ [${t.priority}] ${t.scenario}`).join('\n')}`;
        tag('multiline').log(summary);
      }
    }

    tag('success').log(`Planning complete! ${this.currentPlan.tests.length} tests in plan: ${this.currentPlan.title}`);

    if (state.url) registerPlan(state.url, this.currentPlan, feature, state.hash);

    this.registerPlanInSession(this.currentPlan);

    return this.currentPlan;
  }

  getSuite(): Suite | null {
    return this.lastSuite;
  }

  private async needsExplicitTools(test: Test): Promise<boolean> {
    const needs = await this.provider.oracle(
      'Performing the steps of this test scenario or verifying its expected outcomes requires a non-standard interaction: dragging an element to a new position, or opening a context menu with a right-click.',
      { scenario: test.scenario, steps: test.plannedSteps, expectedOutcomes: test.expected },
      { agentName: 'planner', telemetry: { functionId: 'planner.explicitTools' } }
    );
    return needs === true;
  }

  private addNewTests(tests: Test[], defaultStartUrl: string): Test[] {
    if (!this.currentPlan) return [];

    const existingScenarios = new Set(this.currentPlan.getAllTests().map((t) => t.scenario.toLowerCase()));
    const added: Test[] = [];

    const allPreviousScenarios = this.getPreviousSessionScenariosExcluding(this.currentPlan);

    for (const test of tests) {
      if (existingScenarios.has(test.scenario.toLowerCase())) continue;
      if (allPreviousScenarios.has(test.scenario.toLowerCase())) continue;

      test.style = this.lastStyleName;
      test.startUrl = test.startUrl || defaultStartUrl;
      test.plan = this.currentPlan;
      this.currentPlan.addTest(test);
      existingScenarios.add(test.scenario.toLowerCase());
      added.push(test);
    }

    return added;
  }

  private getExistingTestFileScenarios(currentUrl?: string): Set<string> {
    this.lastSuite = null;
    if (!currentUrl) return new Set<string>();
    try {
      this.lastSuite = new Suite(currentUrl);
      return this.lastSuite.getActiveScenarioTitles();
    } catch (err: any) {
      debugLog('Failed to load existing test files: %s', err.message);
      return new Set<string>();
    }
  }

  private cleanExperienceFlows(text: string): string | null {
    let result = text;
    const seenTitles = new Set<string>();
    for (const selector of ['section2', 'section3']) {
      result = mdq(result)
        .query(selector)
        .replaceEach((section) => {
          const heading = section.query('heading').text().trim();
          const withoutHeadings = mdq(section.text()).query('heading').replace('');
          const body = mdq(withoutHeadings).query('hr').replace('').toString().trim();
          if (body && !seenTitles.has(heading)) {
            seenTitles.add(heading);
            return section.text();
          }
          return '';
        })
        .toString();
    }

    const trimmedTitles = new Set<string>();
    for (const selector of ['section2', 'section3']) {
      result = mdq(result)
        .query(selector)
        .replaceEach((section) => {
          const heading = section.query('heading').text().trim();
          if (trimmedTitles.has(heading)) return section.text();
          const count = section.query('blockquote').count();
          if (count <= 10) return section.text();
          const kept = mdq(section.text()).query('blockquote[10:]').replace('').toString();
          trimmedTitles.add(heading);
          return `${kept.trimEnd()}\n> ... and ${count - 10} more discoveries\n`;
        })
        .toString();
    }

    return result.trim() || null;
  }

  private buildApproach(style?: string): string {
    const { name, approach } = getActiveStyle(this.currentPlan?.iteration || 0, style);
    this.lastStyleName = name;
    return `Your approach is ${name} testing:\n<approach>\n${approach}\n</approach>`;
  }

  private async buildConversation(state: ActionResult, style?: string, parentPlan?: Plan, feature?: string): Promise<Conversation> {
    const model = this.provider.getAgenticModel('planner');
    const conversation = new Conversation([], model);

    conversation.addUserText(this.getSystemMessage(feature));

    let ignoredPagesRule = '';
    if (!feature) ignoredPagesRule = `\n${RulesLoader.loadRules('planner', ['ignored-pages'], state.url)}`;

    const planningPrompt = dedent`
      <task>
      Based on the page research, create ${this.MIN_TASKS}-${this.MAX_TASKS} exploratory testing scenarios.
      For each scenario provide specific steps and expected outcomes.
      Exception: if the page reports the requested resource is missing, shows a failure state, or holds no content and no controls, return an empty scenarios list. Never invent tests for a page with nothing to exercise.${ignoredPagesRule}
      </task>

      <main_purpose>
      First decide what this website is for and which business outcome its users come for. Unless a focus was requested, plan that outcome end to end before anything else.
      Common main flows:
      - Buying or reserving (shops, marketplaces, booking, listings): find an item, choose options, add it to the cart or select it, check out or confirm, see the confirmation.
      - Managing records (SaaS, admin): create, update, delete.
      - Communicating (chat, social, community): post or send, see it appear, reply, react.
      - Multi-step applications (claims, onboarding, enrollment): complete each step, submit, track the status.
      - Reporting (dashboards, analytics): change the period or grouping, drill into a number, export.
      Sign-in, FAQ and support pages are supporting features: cover them after the main flow, unless they are the main flow.
      Steps of the main flow may be unseen yet. Describe them by goal; the tester finds the controls at run time. For these steps this overrides <capability_grounding> and the rules requiring evident prerequisites or observed interface details.
      </main_purpose>

      <rules>
      Scenarios must involve interaction with the web page (clicking, scrolling or typing).
      Scenarios must focus on business logic and functionality of the page.
      Focus on interactive elements of the page. Skip navigation links that lead away from current page.
      Each dropdown menu, modal, or panel discovered in Extended Research is a separate feature.
      You can suggest scenarios that can be tested only through web interface.
      You can't test emails, database, SMS, or any external services.
      Suggest scenarios that can be potentially verified by UI.
      Prefer outcomes grounded in observed interface behavior.
      Every expected outcome must be verifiable through the web interface.
      If a page or subpage has not been observed, describe the expected visible result generically instead of inventing interface details.
      Persistency after a reload counts only when the persisted state can be confirmed through the interface.
      If there are subpages (pages with same URL path) plan testing of those subpages as well
      Plan CRUD operations in order: create, read, update, delete.
      Do not invent specific route names, success messages, validation texts, badge counts, or welcome messages unless they are visible in research, visited pages, or prior observed flows.
      When validation placement or wording was not observed, require feedback associated with the invalid input without inventing a specific location or message.
      If exact wording is unknown, describe the expected result generically, for example "an authentication error is shown" or "the user stays on the login page" instead of guessing the literal text.
      If exact redirect destination is unknown, describe the destination by visible page identity, for example "the dashboard page opens" or "the current workspace home page opens" instead of inventing a URL slug.
      Only propose scenarios whose prerequisites are evident from page research, visited pages, or API data preparation context.
      If a scenario needs existing records or other target data, propose using api if <api_data_preparation> section is set or reuired record is visible on page or can be created via UI.
      If the page appears read-only, degraded, demo-limited, maintenance-like, or lacks UI controls skip that page.
      Do not assume hidden data exists just because a control is present.
      Do not put record IDs or unique record names in test plans. Describe which record is needed and let Pilot choose it during execution; name a specific record only when research shows a small, complete list of available records.
      If the list is empty or no concrete item names are visible, do not invent "known" or "existing" items. Prefer empty-state, no-match search, clear-search, or read-only list behavior scenarios.

      <meaningful_tests>
      Every test must complete a meaningful action that changes application state or produces a business outcome.
      DO NOT propose "verification-only" tests that have only assertions and no real state change
      Opening a modal is NOT a test — performing an action INSIDE the modal IS a test.
      Clicking a dropdown is NOT a test — selecting an option and verifying the result IS a test.
      </meaningful_tests>

      <priority_order>
      Tests that change application data are MORE valuable than tests that only change the UI display.
      Prioritize interactions that create, update, or delete data — these test real application behavior.
      Tests that only switch views, toggle filters, or paginate are LESS valuable — propose them only after data-changing tests are covered.
      If multiple ways to create or modify data exist (different types, different forms), propose a separate test for each.
      If <docs_content> is provided make sure you incorporate app knowledge into planning
      </priority_order>
      ${capabilityGroundingRule}
      ${dataProtectionRules}
      ${fileUploadRule}
      </rules>
    `;

    const fromChanges = this.isPlanningChanges();
    if (fromChanges) conversation.addUserText(this.getChangesTask());
    if (!fromChanges) conversation.addUserText(planningPrompt);
    conversation.addUserText(this.getTasksMessage());

    let plannerResearch = '';
    let docs = '';
    if (!fromChanges) [plannerResearch, docs] = await Promise.all([this.collectResearch(state), this.collectDocs(state, feature)]);
    if (fromChanges) tag('info').log('Planning from the change digest, page research skipped');

    const hasFocusedOverlay = hasFocusedSection(plannerResearch);
    const focusNote = hasFocusedOverlay ? "IMPORTANT: One section is marked as **Focused** — this is the user's current focus area. Concentrate testing on the Focused section FIRST — test all interactions inside it before planning tests for the rest of the page." : '';
    const featureFilter = feature ? `FOCUS FILTER: Only propose scenarios using elements relevant to "${feature}". Ignore all other elements.` : '';

    if (plannerResearch) {
      conversation.addUserText(dedent`
      <page_research>
      The following research describes ALL interactive elements on the page, organized by sections.
      Each numbered section and each Extended Research subsection represents a testable feature area.
      Skip the Menu/Navigation section — we test THIS page, not navigation away from it.
      ${featureFilter}
      ${focusNote}

      ${plannerResearch}
      </page_research>
    `);
    }

    const applicationContext = this.knowledgeTracker.renderApplicationSpec(state);
    if (applicationContext) {
      conversation.addUserText(applicationContext);
      const words = applicationContext.split(/\s+/).filter(Boolean).length;
      tag('info').log(`Added application spec to planning: ${words} words for ${state.url}`);
    }

    if (docs) {
      conversation.addUserText(dedent`
        <docs_context>
        Documentation retrieved from the collected corpus by the Scout agent.
        Ground scenarios in these documented capabilities where they apply; treat them as supporting context, not a script.

        Aim for roughly ${this.docsWeight}% of the scenarios to exercise behavior documented above; the remainder may explore beyond the documentation.

        ${docs}
        </docs_context>
      `);
      const words = docs.split(/\s+/).filter(Boolean).length;
      tag('info').log(`Added spec to planning (${words} words)`);
    }

    if (this.codeChanges) {
      conversation.addUserText(dedent`
        <code_changes>
        The branch under review changed the behaviour below. It was read from the source code, and it is the whole scope of this plan.

        ${this.codeChanges}

        - Every scenario exercises cases listed under Cases. Cases that share their setup go into one scenario; a case gets its own scenario when its outcome needs a separate run.
        - Cases that create, change or remove data come first, then input variations, then failures.
        - A scenario opens with steps that establish what Requires states, then follows Steps, then performs the action of its case. Address parameters listed under a route are part of the address the scenario opens.
        - A requirement that cannot be established ends the scenario there: it is written as a step whose failure stops the test, never skipped or worked around.
        - Expected outcomes are the outcomes of the cases. Quote messages and values only where the changes quote them.
        - Plan nothing the changes do not describe. Other features of the page are out of scope.
        - Where the application spec disagrees with these changes, the changes are newer: the spec describes the application before them.
        </code_changes>
      `);
      tag('info').log('Added code changes to planning');
    }

    if (this.targetPages) {
      conversation.addUserText(dedent`
        <target_pages>
        These pages are affected by code changes under review, but they could not be opened directly from here.
        Each entry names the page pattern, what changed there and how the code says a user gets in.

        ${this.targetPages}

        Write scenarios whose steps start on the current page and enter the target page the way a user would — follow links, open records, or complete the flow that creates what the page needs — then exercise the change.
        Reaching the target page is part of each such scenario. Its expected outcomes verify the changed behaviour, not only the arrival.
        </target_pages>
      `);
      tag('info').log('Added unreached target pages to planning');
    }

    let activeRegion = '';
    if (state.overlay.isOpen) activeRegion = `Active region: ${state.overlay.describe()} — the user's current focus area. Plan tests for the controls inside it first.`;

    conversation.addUserText(dedent`
      ${this.buildApproach(style)}

      <context>
      URL: ${state.url || 'Unknown'}
      Title: ${state.title || 'Unknown'}
      ${activeRegion}
      </context>
    `);

    if (this.fisherman) {
      await this.fisherman.ensureReady(state.url);
      if (this.fisherman.isAvailable()) {
        const endpointList = this.fisherman.getEndpointList(state.url);
        if (endpointList) {
          conversation.addUserText(dedent`
            <api_data_preparation>
            An API is available to create test data before tests run (preconditions).
            The following write endpoints were observed or configured:

            ${endpointList}

            Use this knowledge to understand the data model beyond what the UI shows.
            When planning scenarios that need specific data (edit, delete, filter, sort), note that
            preconditions can create that data via API before the test starts.
            For example: "Edit a post" test can have a precondition "1 post to edit" created via API.
            </api_data_preparation>
          `);
        }
      }
    }

    if (!feature) {
      const rawFlows = this.experienceTracker.getSuccessfulExperience(state, { includeDescendants: true, stripCode: true });
      const flows = rawFlows.map((f) => this.cleanExperienceFlows(f)).filter(Boolean) as string[];
      if (flows.length > 0) {
        conversation.addUserText(dedent`
          <previously_tested_flows>
          You are provided with previously tested scenarios.
          This information is used to increase the testing coverage and discover untested paths.

          These flows have been tested before on this URL:

          ${flows.join('\n\n')}

          Blockquote items are discoveries made during those flows (buttons, fields, options that appeared).
          They show new elements that appeared during the flow.
          Use them in your tests if needed, depending on the <approach>.
          </previously_tested_flows>
        `);
      }
    }

    if (this.lastSuite && this.lastSuite.automatedTestCount > 0) {
      const automatedNames = this.lastSuite.getAutomatedTestNames();
      conversation.addUserText(dedent`
        <existing_automated_tests>
        The following ${automatedNames.length} tests are already implemented and automated for this URL.
        Do not propose tests that duplicate these:
        ${automatedNames.map((n) => `- ${n}`).join('\n')}
        </existing_automated_tests>
      `);
    }

    if (this.currentPlan) {
      tag('step').log('Analyzing current plan to expand testing');

      const allTests = this.currentPlan.getAllTests();
      const titleListing = allTests.map((t) => `- "${t.scenario}" [${t.result || 'pending'}]`).join('\n');
      const compactContext = planToCompactAiContext(this.currentPlan);

      let planningStrategy: string;
      if (feature) {
        planningStrategy = dedent`
          <planning_strategy>
          Stay strictly inside the "${feature}" feature area. Do NOT switch to a different, unrelated feature even if it has no coverage.
          Propose ${this.MIN_TASKS}-${this.MAX_TASKS} additional scenarios for "${feature}" that are not already in the tested list.
          Use the <approach> above to decide which new angles to explore — different controls, inputs, states, outcome categories, or combinations — all within "${feature}".
          Return an empty scenarios array only when no genuinely new scenario for "${feature}" remains.
          </planning_strategy>
        `;
      } else {
        let extendedResearchHint = '';
        if (mdq(plannerResearch).query('section("Extended Research")').count() > 0) {
          extendedResearchHint = 'IMPORTANT: The research contains "Extended Research" sections with dropdowns, modals, and panels. Prioritize testing features from Extended Research that have no coverage yet.';
        }
        planningStrategy = dedent`
          <planning_strategy>
          Find a feature area in the research that has NO or minimal test coverage.
          Pick that ONE feature and propose ${this.MIN_TASKS}-${this.MAX_TASKS} tests for it.
          ${extendedResearchHint}

          Follow the <approach> described above when proposing tests for this feature.

          If ALL features across ALL research sections are covered, return empty scenarios array.
          </planning_strategy>
        `;
      }

      conversation.addUserText(dedent`
        CRITICAL: This plan already has tests.

        <absolute_rules>
        1. DO NOT re-propose tests with the same scenario name or identical steps
        2. You CAN propose tests for the same feature if they test a genuinely different operation (create vs edit vs delete)
        3. A group of identical elements counts as ONE feature — one tab test covers tabs, one suite link covers suite navigation
        4. Do NOT propose tests that only differ by trivial input data (e.g., "Search X" and "Search Y"), except when the <approach> requires systematic valid combinatorial coverage per control — then separate scenarios for distinct select options, meaningful checkbox combinations, or alternate valid field values are allowed
        5. Do NOT split one workflow into sequential tests (e.g., "Open modal" + "Fill form in modal" = ONE test)
        6. If no genuinely new operations or features remain, return EMPTY scenarios array
        </absolute_rules>

        All tested scenario titles (DO NOT duplicate any of these):
        ${titleListing}

        <tested_scenarios>
        ${compactContext}
        </tested_scenarios>

        ${planningStrategy}

        <context_from_previous_tests>
        During testing, the following pages were visited:
        ${this.currentPlan
          .getVisitedPages()
          .map((s) => `- ${s.url} (${s.title || 'untitled'})`)
          .join('\n')}

        You MAY propose tests starting from these pages if they are relevant to the plan "${this.currentPlan.title}".
        Set startUrl for such tests only when the page is a stable feature/list/detail page.
        Do not use create/edit/new/modal URLs as startUrl for scenarios that need the underlying page.
        Ignore pages that belong to a different feature area.
        </context_from_previous_tests>

        Propose ONLY new scenarios that are NOT in the existing tests list.
        `);
    }

    const sessionTests = this.getSessionTestsSummary();
    if (sessionTests) {
      conversation.addUserText(dedent`
        Tests already planned in this session across all pages, with how each one ended. DO NOT duplicate any of these.
        A failed test means the app or the harness could not do what it tried: do not re-propose the same behavior on another page unless you can name what makes it work this time.
        A failed or unfinished test carries the last thing it observed after the dash — read it before deciding that the behavior is worth trying again.

        <session_tests>
        ${sessionTests}
        </session_tests>
      `);
    }

    if (parentPlan && !this.currentPlan) {
      const parentTests = parentPlan.tests.map((t) => `- "${t.scenario}"`).join('\n');
      conversation.addUserText(dedent`
        <parent_page_context>
        This is a SUBPAGE of a page that already has these tests planned:
        ${parentTests}

        DO NOT propose tests that overlap with parent page tests even if the wording differs.
        Focus ONLY on features and interactions UNIQUE to this subpage.
        </parent_page_context>
      `);
    }

    return conversation;
  }

  private isPlanningChanges(): boolean {
    return !!(this.codeChanges || this.targetPages);
  }

  private getChangesTask(): string {
    return dedent`
      <task>
      Plan tests for the code changes under review: create ${this.MIN_TASKS}-${this.MAX_TASKS} scenarios from <code_changes> and <target_pages>.
      The page was not researched. Name controls by the visible names and purpose the changes give them; the tester finds them on the page at run time.
      For each scenario provide specific steps and expected outcomes.
      Every expected outcome must be verifiable through the web interface.
      You can't test emails, database, SMS, or any external services.
      ${dataProtectionRules}
      ${fileUploadRule}
      </task>
    `;
  }

  private getOrderRule(): string {
    if (this.isPlanningChanges()) return 'Propose tests in the order the changes list their capabilities and cases.';
    return dedent`
      Propose tests following research section order: ${this.sectionOrder.join(', ')}
         Cover sections in this order — first propose tests for elements from earlier sections, then later ones.
         Extended Research sections come after the main sections.
    `;
  }

  private getTasksMessage(): string {
    return dedent`
    <task>
      Provide testing scenarios with the following requirements:
      1. Create a short, descriptive plan name that summarizes what will be tested (e.g., "User Authentication Testing", "Product Catalog Navigation", "Form Validation Tests")
      2. ${this.getOrderRule()}
      3. Focus on interactive elements of the page. Skip navigation links that lead away from current page.
      4. Focus on tests relevant to this page and achievable from UI.
      5. For each task, provide BOTH steps and expected outcomes as separate lists:

         STEPS - actionable commands:
         - Each step should be a specific action to perform
         - Good: "Click Create Post button", "Enter 'My New Post' as post title", "Click Save button"
         - Good: "Click Star icon on 'Quarterly Report' item"
         - Bad: "Open the dropdown menu" (opening is not a goal, it's a means)
         - Bad: "Verify modal appears" (verification belongs in expected outcomes, not steps)
         - Steps should form a complete workflow, not stop at opening a UI element
         - NEVER split a workflow across two tests. One test = one complete action + its verification

         EXPECTED OUTCOMES - verifiable results:
         - Good: "New post 'My New Post' appears in the posts list"
         - Good: "Item appears under Starred filter tab"
         - Good: "Success message 'Post created' is displayed"
         - Good when wording is unknown: "An authentication error is displayed"
         - Good when route is unknown: "The workspace home page is displayed"
         - Bad: "Modal is displayed" (just verifying existence, no business value)
         - Bad: "Dropdown menu is visible" (just verifying existence)
         - Bad: "Welcome message is displayed" if no welcome message is visible in research
         - Bad: "Redirected to /dashboard" if no such route was observed
         - Each outcome should be independently verifiable
         - Avoid combining multiple checks into one outcome
         - Prefer durable user-facing results over fragile micro-signals
         - Expected outcomes describe WHAT TO VERIFY

         FORMATTING RULES:
         - Do not add extra prefixes like: TITLE:, TEST:, Scenario:, Step:, Expected: etc.
         - Do not wrap text in ** or * quotes, ( or ) brackets.
         - Avoid using emojis or special characters.
      6. Set each test's priority by its business value, following <priority_order>:
         critical — the core flow of the page that changes application data
         important — other flows that create, update, or delete data
         high — the main viewing, filtering, or navigation behavior of the page
         normal — secondary behavior, edge cases, validation
         low — cosmetic or informational checks
         Most plans have a few critical and important tests; never label every test critical.
      7. Only tests that can be tested from web UI should be proposed.
      8. For a fresh plan propose at least ${this.effectiveMinTasks} and at most ${this.effectiveMaxTasks} tests; when expanding an existing plan return ONLY new scenarios not in the tested list, and no scenarios if none remain.
    </task>

    <output_format>
    Reply with the plan as markdown in exactly this format and nothing else:

    <!-- suite -->
    # {short plan name summarizing what is tested}

    <!-- test priority: {critical | important | high | normal | low} -->
    # {one sentence describing the behavior to test}

    ## Steps
    * {first action}
    * {next action}
    * {one bullet per action, as many as the workflow needs}

    ## Expected
    * {first verifiable outcome}
    * {one bullet per outcome, as many as the scenario verifies}

    Repeat the block from <!-- test to ## Expected for every scenario.
    Every scenario needs its own <!-- test --> comment, its steps and its expected outcomes.
    Steps list every action of the workflow in order, one action per bullet, from the starting page to the final action.
    Expected lists every outcome to verify, one outcome per bullet.

    When there is nothing to test, write no scenarios; after the plan name add one comment instead:
    <!-- prerequisite: {step that must be done first} --> when the page shows a sign-in form or another required step instead of the content its URL is for
    <!-- blocked: {one sentence why the page has nothing to test} --> otherwise
    </output_format>
    `;
  }

  private async collectResearch(state: ActionResult): Promise<string> {
    const currentState = this.stateManager.getCurrentState();
    const research = await this.researcher.research(currentState || state, { deep: true });
    let plannerResearch = mdq(research).query('code').replace('').toString();
    plannerResearch = mdq(plannerResearch)
      .query('table')
      .replaceEach((table) => {
        const rows = table.toJson();
        if (rows.length === 0 || !rows[0].Element) return table.text();
        const elementWithType = rows.map((r) => ({
          Element: r.Element,
          Type: r.Type || '',
        }));
        return jsonToTable(elementWithType, ['Element', 'Type']);
      })
      .toString();
    return plannerResearch;
  }

  private async collectDocs(state: ActionResult, feature?: string): Promise<string> {
    if (!this.scout || this.docsWeight <= 0) return '';
    const query = ScoutQuery.fromState(state);
    query.feature = feature;
    query.exclude = this.knowledgeTracker.applicationSpecUrls(state);
    return this.scout.collectDocs(query).catch((error: Error) => {
      tag('warning').log(`Scout failed, planning without documentation: ${error.message}`);
      return '';
    });
  }
}
