import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright';
import type { AgentDeps } from './ai/agent.ts';
import { Captain } from './ai/captain.ts';
import { Driller } from './ai/driller.ts';
import { ExperienceCompactor } from './ai/experience-compactor.ts';
import { Fisherman } from './ai/fisherman.ts';
import { Historian } from './ai/historian.ts';
import { Judge } from './ai/judge.ts';
import { Navigator } from './ai/navigator.ts';
import { Odysseus } from './ai/odysseus.ts';
import { loadSpecCorpus } from './ai/odysseus/tools.ts';
import { Pilot } from './ai/pilot.ts';
import { Planner } from './ai/planner.ts';
import { AIProvider } from './ai/provider.ts';
import { Quartermaster } from './ai/quartermaster.ts';
import { Rerunner } from './ai/rerunner.ts';
import { Researcher } from './ai/researcher.ts';
import { Scout } from './ai/scout.ts';
import { SessionAnalyst } from './ai/session-analyst.ts';
import { Tester } from './ai/tester.ts';
import { createAgentTools } from './ai/tools.ts';
import { ApiClient } from './api/api-client.ts';
import { RequestStore } from './api/request-store.ts';
import { loadSpec } from './api/spec-reader.ts';
import { resolveSpecBundlePath } from './application-spec.ts';
import { PlaywrightRecorder } from './browser-engines/playwright-recorder.ts';
import type { ExplorbotConfig, ReporterConfig } from './config.js';
import { ConfigParser } from './config.ts';
import { ExperienceTracker } from './experience-tracker.ts';
import Explorer from './explorer.ts';
import { KnowledgeTracker } from './knowledge-tracker.ts';
import { Reporter } from './reporter.ts';
import { StateManager, WebPageState } from './state-manager.ts';
import { Stats } from './stats.ts';
import type { Suite } from './suite.ts';
import { Plan, type Test } from './test-plan.ts';
import { browserErrorMessage } from './utils/browser-errors.ts';
import { type DigestOrigin, digestSlug } from './utils/change-digest.ts';
import { parseDocsRepoUrl, resolveDocsRepo } from './utils/docs-repo.ts';
import { setVerboseMode, tag } from './utils/logger.ts';
import { relativeToCwd } from './utils/next-steps.ts';
import { sanitizeFilename } from './utils/strings.ts';
import { parsePlansFromMarkdown } from './utils/test-plan-markdown.ts';

export interface ExplorBotOptions {
  from?: string;
  baseUrl?: string;
  verbose?: boolean;
  config?: string;
  path?: string;
  show?: boolean;
  headless?: boolean;
  incognito?: boolean;
  session?: string | boolean;
  instance?: string;
  optionalAi?: boolean;
  urlOptional?: boolean;
  reporter?: ReporterConfig;
  attachedBrowser?: Browser;
  applicationSpec?: string | string[];
  requirements?: string[];
  docs?: string[];
}

export type UserResolveFunction = (error?: Error, showWelcome?: boolean) => Promise<string | null>;

export class ExplorBot {
  private configParser: ConfigParser;
  private explorer!: Explorer;
  private provider!: AIProvider;
  private config!: ExplorbotConfig;
  private options: ExplorBotOptions;
  private userResolveFn: UserResolveFunction | null = null;
  private currentPlan?: Plan;
  private planFeature?: string;
  lastPlanError: Error | null = null;
  lastSavedPlanPath: string | null = null;
  private aiFailure: string | null = null;
  private agents: Record<string, any> = {};
  private sessionPlans: Plan[] = [];
  private lastReportedTestCount = 0;
  private _experienceTracker?: ExperienceTracker;
  private _knowledgeTracker?: KnowledgeTracker;
  private _stateManager?: StateManager;
  private _reporter?: Reporter;
  private _requestStore?: RequestStore;
  private _playwrightRecorder?: PlaywrightRecorder;
  private judgeInstance: Judge | null | undefined;

  constructor(options: ExplorBotOptions = {}) {
    this.options = options;
    this.configParser = ConfigParser.getInstance();
    if (this.options.verbose) {
      process.env.DEBUG = 'explorbot:*';
      setVerboseMode(true);
    }
  }

  get isExploring(): boolean {
    return !!this.explorer;
  }

  setUserResolve(fn: UserResolveFunction): void {
    this.userResolveFn = fn;
  }

  attachBrowser(browser: Browser): void {
    this.options.attachedBrowser = browser;
  }

  async start(): Promise<void> {
    if (this.explorer) {
      return;
    }

    try {
      await this.startProviderOnly();
      const explorerOptions = { ...this.options, session: typeof this.options.session === 'string' ? this.options.session : undefined };
      this.explorer = new Explorer(this.config, explorerOptions, {
        stateManager: this.stateManager(),
        knowledgeTracker: this.knowledgeTracker(),
        reporter: this.reporter(),
        requestStore: this.requestStore(),
        playwrightRecorder: this.playwrightRecorder(),
      });
      await this.explorer.start();
      if (!this.options.incognito && this.provider) {
        await this.agentExperienceCompactor().autocompact();
      }
    } catch (error) {
      const message = browserErrorMessage(error);
      console.error('\nFailed to start:', message);
      process.exit(1);
    }
  }

  async startProviderOnly(): Promise<void> {
    if (this.provider) return;
    this.config = await this.configParser.loadConfig(this.options);
    for (const source of this.options.requirements || []) {
      if (!resolveSpecBundlePath(source)) throw new Error(`Requirements not found: ${source}`);
    }
    if (this.options.session === true) this.options.session = path.join(this.configParser.getOutputDir(), 'session.json');
    if (typeof this.options.session === 'string') this.options.session = path.resolve(this.options.path || '.', this.options.session);
    if (this.options.optionalAi) return this.bootstrapOptionalProvider();
    this.provider = new AIProvider(this.config.ai);
    this.provider.setJudge(this.judge());
    await this.provider.validateConnection();
  }

  aiFailureReason(): string | null {
    return this.aiFailure;
  }

  async stop(): Promise<void> {
    this.agents.quartermaster?.stop();
    await this.explorer?.stop();
    await this.provider?.stop();
  }

  async visitInitialState(): Promise<void> {
    await this.visit(this.options.from || '/');
  }

  async visit(url: string): Promise<void> {
    const target = this.configParser.resolveTargetPath(url);
    await this.agentNavigator()
      .visit(target)
      .catch(async (err) => {
        if (await this.agentCaptain().resolveBlocker(err, () => this.agentNavigator().isOn(target))) return;
        throw err;
      });
  }

  async openTab(): Promise<void> {
    await this.explorer.openTab();
  }

  getCurrentState(): WebPageState | null {
    return this._stateManager?.getCurrentState() ?? null;
  }

  getExplorer(): Explorer {
    return this.explorer;
  }

  knowledgeTracker(): KnowledgeTracker {
    return (this._knowledgeTracker ||= new KnowledgeTracker({ applicationSpec: this.options.applicationSpec }));
  }

  experienceTracker(): ExperienceTracker {
    return (this._experienceTracker ||= new ExperienceTracker(this.knowledgeTracker()));
  }

  stateManager(): StateManager {
    return (this._stateManager ||= new StateManager(this.experienceTracker(), this.knowledgeTracker()));
  }

  reporter(): Reporter {
    return (this._reporter ||= new Reporter(this.options.reporter || this.config.reporter, this.stateManager()));
  }

  requestStore(): RequestStore {
    return (this._requestStore ||= new RequestStore(this.configParser.getOutputDir()));
  }

  playwrightRecorder(): PlaywrightRecorder {
    return (this._playwrightRecorder ||= new PlaywrightRecorder());
  }

  judge(): Judge | null {
    if (this.judgeInstance === undefined) this.judgeInstance = Judge.fromConfig(this.config.ai?.decisionModel);
    return this.judgeInstance;
  }

  getConfig(): ExplorbotConfig {
    return this.config;
  }

  getOptions(): ExplorBotOptions {
    return this.options;
  }

  getProvider(): AIProvider {
    return this.provider;
  }

  createAgent<T>(factory: (deps: AgentDeps) => T): T {
    const agent = factory({
      explorer: this.explorer,
      ai: this.provider,
      config: this.config,
      stateManager: this.stateManager(),
      knowledgeTracker: this.knowledgeTracker(),
      requestStore: this.requestStore(),
      playwrightRecorder: this.playwrightRecorder(),
      judge: this.judge() || undefined,
    });

    const agentName = (agent as any).constructor.name.toLowerCase();
    tag('debug').log(`Created ${agentName} agent`);

    return agent;
  }

  agentResearcher(): Researcher {
    return (this.agents.researcher ||= this.createAgent((deps) => new Researcher(deps)));
  }

  agentNavigator(): Navigator {
    return (this.agents.navigator ||= this.createAgent((deps) => new Navigator(deps)));
  }

  agentPlanner(): Planner {
    if (!this.agents.planner) {
      this.agents.planner = this.createAgent((deps) => new Planner(deps, this.agentResearcher()));
      const fisherman = this.agentFisherman();
      if (fisherman) this.agents.planner.setFisherman(fisherman);
      const scout = this.agentScout();
      if (scout) this.agents.planner.setScout(scout);
    }
    return this.agents.planner;
  }

  agentPilot(): Pilot {
    return (this.agents.pilot ||= this.createAgent((deps) => {
      const researcher = this.agentResearcher();
      const navigator = this.agentNavigator();
      const tools = createAgentTools({ ...deps, researcher, navigator, supervisor: true });
      return new Pilot(deps, tools, researcher);
    }));
  }

  agentTester(): Tester {
    if (!this.agents.tester) {
      this.agents.tester = this.createAgent((deps) => {
        const researcher = this.agentResearcher();
        const navigator = this.agentNavigator();
        const tools = createAgentTools({ ...deps, researcher, navigator, withExperience: false });
        return new Tester(deps, researcher, navigator, tools);
      });

      if (this.config.ai?.agents?.quartermaster?.enabled === true) {
        const quartermaster = this.agentQuartermaster();
        quartermaster.start(this.stateManager());
        this.agents.tester.setQuartermaster(quartermaster);
      }
      if (this.isHistorianEnabled()) this.agents.tester.setHistorian(this.agentHistorian());
      this.agents.tester.setPilot(this.agentPilot());
      this.agents.tester.setSupervisor((input: string, test: Test) => this.agentCaptain().processSupervisorInterrupt(input, test));

      const fisherman = this.agentFisherman();
      if (fisherman) this.agentPilot().setFisherman(fisherman);
    }
    return this.agents.tester;
  }

  agentCaptain(): Captain {
    if (!this.agents.captain) {
      this.agents.captain = new Captain(this);
    }
    return this.agents.captain;
  }

  agentExperienceCompactor(): ExperienceCompactor {
    return (this.agents.experienceCompactor ||= new ExperienceCompactor(this.provider, this.experienceTracker(), { forgetUnusedAfterDays: this.config?.experience?.forgetUnusedAfterDays }));
  }

  agentQuartermaster(): Quartermaster {
    return (this.agents.quartermaster ||= new Quartermaster(this.provider, this.explorer, { model: this.config.ai?.agents?.quartermaster?.model }));
  }

  agentHistorian(): Historian {
    return (this.agents.historian ||= this.createAgent(({ ai, explorer, config, stateManager, playwrightRecorder }) => {
      return new Historian(ai, this.experienceTracker(), this.reporter(), stateManager, config, {
        recorder: playwrightRecorder,
        explorer,
      });
    }));
  }

  agentRerunner(): Rerunner {
    if (!this.agents.rerunner) {
      this.agents.rerunner = this.createAgent((deps) => {
        const researcher = this.agentResearcher();
        const navigator = this.agentNavigator();
        const tools = createAgentTools({ ...deps, researcher, navigator, withExperience: false });
        return new Rerunner(deps, tools);
      });
      if (this.isHistorianEnabled()) this.agents.rerunner.setHistorian(this.agentHistorian());
    }
    return this.agents.rerunner;
  }

  agentDriller(): Driller {
    return (this.agents.driller ||= this.createAgent((deps) => {
      const navigator = this.agentNavigator();
      return new Driller(deps, navigator);
    }));
  }

  agentSessionAnalyst(): SessionAnalyst {
    return (this.agents.sessionAnalyst ||= this.createAgent(({ ai }) => new SessionAnalyst(ai)));
  }

  agentFisherman(): Fisherman | null {
    const fishermanConfig = this.config.ai?.agents?.fisherman;
    const hasApiConfig = !!this.config.api;

    if (!hasApiConfig && fishermanConfig?.enabled !== true) return null;

    if (!this.agents.fisherman) {
      const apiConfig = this.config.api;
      const outputDir = this.configParser.getOutputDir();
      const requestStore = this.requestStore();
      const baseEndpoint = apiConfig?.baseEndpoint || this.config.playwright.url;
      const configHeaders = apiConfig?.headers || {};
      const apiClient = new ApiClient(baseEndpoint);

      const specPaths = apiConfig?.spec;
      const specLoader = async () => {
        if (!specPaths?.length) return null;
        try {
          return await loadSpec(specPaths, outputDir);
        } catch {
          return null;
        }
      };

      const browserHeaderProvider = async (): Promise<Record<string, string>> => {
        const session = await this.explorer
          .withPage(async (page) => ({
            cookies: await page.context().cookies(baseEndpoint),
            csrf: await page.evaluate(() => document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '').catch(() => ''),
          }))
          .catch(() => ({ cookies: [] as any[], csrf: '' }));

        const headers: Record<string, string> = {};
        if (session.cookies.length) headers.Cookie = session.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ');
        if (session.csrf) headers['x-csrf-token'] = session.csrf;
        return headers;
      };

      this.agents.fisherman = this.createAgent(({ ai }) => {
        return new Fisherman(ai, apiClient, requestStore, specLoader, baseEndpoint, browserHeaderProvider, configHeaders, hasApiConfig);
      });
    }
    return this.agents.fisherman;
  }

  agentScout(): Scout | null {
    const scoutConfig = this.config.ai?.agents?.scout;
    const dirs = this.scoutCorpusDirs();
    const hasSpec = dirs.length > 0;
    const explicitlyDisabled = scoutConfig?.enabled === false;
    const explicitlyEnabled = scoutConfig?.enabled === true;

    if (explicitlyDisabled) return null;
    if (!explicitlyEnabled && !hasSpec) return null;

    if (dirs.length === 0) {
      tag('warning').log('Scout enabled but no documentation found — set --requirements, --docs, --spec or ai.agents.scout.dirs');
      return null;
    }

    return (this.agents.scout ||= this.createAgent(({ ai }) => new Scout(ai, dirs)));
  }

  agentOdysseus(): Odysseus {
    return (this.agents.odysseus ||= new Odysseus(this.provider, loadSpecCorpus(this.scoutCorpusDirs())));
  }

  private scoutCorpusDirs(): string[] {
    const dirs: string[] = [];

    const specPaths = normalizeSpecPaths(this.options.applicationSpec || this.config.dirs?.spec);
    for (const specPath of [...specPaths, ...(this.options.requirements || [])]) {
      const bundle = resolveSpecBundlePath(specPath);
      if (bundle && existsSync(bundle)) dirs.push(bundle);
    }

    for (const source of [...(this.options.docs || []), ...(this.config.ai?.agents?.scout?.dirs || [])]) {
      const resolved = parseDocsRepoUrl(source) ? resolveDocsRepo(source) : this.configParser.resolveProjectDir(source);
      if (resolved && existsSync(resolved)) dirs.push(resolved);
    }

    return [...new Set(dirs)];
  }

  getCurrentPlan(): Plan | undefined {
    return this.currentPlan;
  }

  getSuite(): Suite | null {
    return this.agentPlanner().getSuite();
  }

  getPlanFeature(): string | undefined {
    return this.planFeature;
  }

  clearPlan(): void {
    this.currentPlan = undefined;
    this.agents.planner = undefined;
  }

  async plan(feature?: string, opts: { fresh?: boolean; style?: string; extend?: Plan; noSave?: boolean; minTests?: number; maxTests?: number; codeChanges?: string; targetPages?: string } = {}) {
    this.planFeature = feature;

    if (opts.fresh) {
      this.clearPlan();
    }

    if (!opts.extend && this.currentPlan?.url) {
      const currentUrl = this._stateManager?.getCurrentState()?.url;
      if (currentUrl && currentUrl !== this.currentPlan.url) {
        tag('info').log('Different page detected, clearing previous plan');
        this.clearPlan();
      }
    }

    const planner = this.agentPlanner();
    planner.freshStart = !!opts.fresh;
    if (opts.minTests !== undefined || opts.maxTests !== undefined) {
      planner.setTestCount({ minTests: opts.minTests, maxTests: opts.maxTests });
    }
    planner.setCodeChanges(opts.codeChanges || '');
    planner.setTargetPages(opts.targetPages || '');
    if (this.currentPlan) {
      planner.setPlan(this.currentPlan);
    }
    this.lastPlanError = null;
    const before = new Set(this.currentPlan?.tests ?? []);
    try {
      this.setCurrentPlan(await planner.plan(feature, opts.style, opts.extend));
    } catch (err) {
      if (await this.agentCaptain().resolveBlocker(err, () => !!this.currentPlan?.tests.some((t) => !before.has(t)))) return this.currentPlan;
      this.lastPlanError = err instanceof Error ? err : new Error(String(err));
      tag('warning').log(`Planning failed: ${this.lastPlanError.message}`);
      if (!this.currentPlan) return undefined;
      return this.currentPlan;
    }

    if (!opts.noSave) this.savePlan();

    return this.currentPlan;
  }

  getPlansDir(): string {
    const outputDir = this.configParser.getOutputDir();
    return path.join(outputDir, 'plans');
  }

  savePlan(filename?: string): string | null {
    if (!this.currentPlan) return null;
    return this.savePlans([this.currentPlan], filename);
  }

  savePlans(plans: Plan[], filename?: string): string | null {
    if (plans.length === 0) return null;

    const plansDir = this.getPlansDir();
    if (!existsSync(plansDir)) {
      mkdirSync(plansDir, { recursive: true });
    }

    const planFilename = filename || this.generatePlanFilename();
    const planPath = path.join(plansDir, planFilename);
    Plan.saveMultipleToMarkdown(plans, planPath);
    this.lastSavedPlanPath = planPath;
    return planPath;
  }

  generatePlanFilename(feature?: string, digest?: DigestOrigin): string {
    if (digest) return `diff-${digestSlug(digest)}.md`;
    const state = this._stateManager?.getCurrentState();
    const urlPath = state?.url || '/';
    const urlPart = sanitizeFilename(urlPath) || 'root';
    const suffix = '.md';
    const f = feature ?? this.planFeature;
    if (!f) return urlPart.slice(0, 256 - suffix.length) + suffix;
    const featurePart = `_${sanitizeFilename(f)}`;
    const maxFeatureLen = 256 - suffix.length - urlPart.length;
    if (maxFeatureLen <= 1) return urlPart.slice(0, 256 - suffix.length) + suffix;
    return urlPart + featurePart.slice(0, maxFeatureLen) + suffix;
  }

  loadPlan(filename: string): Plan {
    const plan = Plan.loadFromFile(filename, this.getPlansDir());
    if (!plan) throw new Error(`Plan file not found: ${filename}`);
    this.setCurrentPlan(plan);
    return plan;
  }

  loadPlans(filename: string): Plan[] {
    const filePath = Plan.resolveFile(filename, this.getPlansDir());
    if (!filePath) throw new Error(`Plan file not found: ${filename}`);
    return parsePlansFromMarkdown(filePath);
  }

  setCurrentPlan(plan?: Plan): void {
    this.currentPlan = plan;
    if (!plan) return;
    if (plan.url) plan.url = this.configParser.applyBasePath(plan.url);
    for (const test of plan.tests) test.startUrl = this.configParser.applyBasePath(test.startUrl);
    if (!this.sessionPlans.includes(plan)) {
      this.sessionPlans.push(plan);
    }
    plan.notifyChange();
  }

  getSessionTests(): Test[] {
    return this.sessionPlans.flatMap((p) => p.tests.filter((t) => t.startTime != null));
  }

  async printSessionAnalysis(): Promise<void> {
    const analystConfig = this.config.ai?.agents?.analyst;
    if (analystConfig?.enabled === false) return;

    const tests = this.getSessionTests();
    if (tests.length === 0) return;
    if (tests.length === this.lastReportedTestCount) return;

    try {
      const markdown = await this.agentSessionAnalyst().analyze(tests);
      if (!markdown) {
        this.lastReportedTestCount = tests.length;
        return;
      }

      tag('multiline').log(markdown, { maxLines: 22 });

      const filePath = this.agentSessionAnalyst().writeReport(markdown);
      tag('info').log(`Session report saved: ${relativeToCwd(filePath)}`);

      const reporter = this._reporter;
      if (reporter?.isEnabled()) {
        let description = markdown;
        const modelsTable = Stats.modelsTable(this.provider.getConfiguredModels());
        if (modelsTable) description = `${markdown}\n\n${modelsTable}`;
        await reporter.setRunDescription(description);
      }

      this.lastReportedTestCount = tests.length;
    } catch (error) {
      const message = browserErrorMessage(error);
      tag('warning').log(`Session analysis failed: ${message}`);
    }
  }

  private isHistorianEnabled(): boolean {
    return this.config.ai?.agents?.historian?.enabled !== false;
  }

  private async bootstrapOptionalProvider(): Promise<void> {
    try {
      const provider = new AIProvider(this.config.ai);
      provider.setJudge(this.judge());
      await provider.validateConnection();
      this.provider = provider;
    } catch (error) {
      this.aiFailure = browserErrorMessage(error);
      tag('debug').log(`AI provider unavailable: ${this.aiFailure}`);
    }
  }
}

function normalizeSpecPaths(spec: string | string[] | undefined): string[] {
  if (!spec) return [];
  return Array.isArray(spec) ? spec : [spec];
}
