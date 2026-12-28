import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { AIProvider } from '../../../src/ai/provider.ts';
import { Scout, ScoutQuery } from '../../../src/ai/scout.ts';
import { loadScoutCorpus } from '../../../src/ai/scout/tools.ts';
import { RequestStore } from '../../../src/api/request-store.ts';
import { extractEndpointDefinition, loadSpec, resolveEndpoints, searchEndpoints } from '../../../src/api/spec-reader.ts';
import { resolveSpecBundlePath } from '../../../src/application-spec.ts';
import { KnowledgeTracker } from '../../../src/knowledge-tracker.ts';
import { Reporter } from '../../../src/reporter.ts';
import { Plan, type Test } from '../../../src/test-plan.ts';
import { setVerboseMode, tag } from '../../../src/utils/logger.ts';
import { Chief } from './ai/chief.ts';
import { Curler, type CurlerTestOptions } from './ai/curler.ts';
import { ApiClient } from './api-client.ts';
import { type ApibotConfig, ApibotConfigParser, type ApibotRunOptions } from './config.ts';
import { SampleRequests } from './sample-request.ts';

export class ApiBot {
  private configParser: ApibotConfigParser;
  private provider!: AIProvider;
  private config!: ApibotConfig;
  private agents: Record<string, any> = {};
  private currentPlan?: Plan;
  private apiClient!: ApiClient;
  private requestState!: RequestStore;
  private reporter!: Reporter;
  private knowledgeTracker!: KnowledgeTracker;
  private options: ApibotOptions;
  private apiSpec?: any;
  private sampleRequests = new SampleRequests([]);

  constructor(options: ApibotOptions = {}) {
    this.options = options;
    this.configParser = ApibotConfigParser.getInstance();
    if (this.options.verbose) {
      process.env.DEBUG = 'apibot:*';
      setVerboseMode(true);
    }
  }

  async start(): Promise<void> {
    this.config = await this.configParser.loadConfig(this.options);
    this.provider = new AIProvider(this.config.ai);
    await this.provider.validateConnection();

    this.apiClient = new ApiClient(this.config.api.baseEndpoint, this.config.api.headers || {}, {
      bootstrap: this.config.api.bootstrap,
      teardown: this.config.api.teardown,
    });
    await this.apiClient.bootstrap();

    const outputDir = this.configParser.getOutputDir();
    this.configParser.ensureDirectory(outputDir);
    this.requestState = new RequestStore(outputDir);
    this.reporter = new Reporter(this.config.reporter);
    this.knowledgeTracker = new KnowledgeTracker({ knowledgeDir: this.configParser.getKnowledgeDir() });

    if (this.config.api.spec?.length) {
      this.apiSpec = await loadSpec(this.config.api.spec, outputDir);
      tag('info').log('OpenAPI spec loaded');
    } else {
      tag('info').log('No OpenAPI spec: learning the endpoint from its responses');
    }

    this.sampleRequests = SampleRequests.parse(this.options.body);
    this.sampleRequests.rebase((endpoint) => this.configParser.resolveEndpointPath(endpoint));

    await this.healthCheck();
  }

  private async healthCheck(): Promise<void> {
    const baseUrl = this.config.api.baseEndpoint;
    const headers = this.config.api.headers || {};
    const headerSummary = Object.entries(headers)
      .map(([k, v]) => {
        const lower = k.toLowerCase();
        if (lower === 'authorization' || lower === 'x-api-key') return `${k}: ${v.slice(0, 12)}...`;
        return `${k}: ${v}`;
      })
      .join(', ');

    tag('info').log(`Connecting to ${baseUrl}`);
    if (headerSummary) tag('info').log(`Headers: ${headerSummary}`);

    const result = await this.apiClient.request({ method: 'GET', path: '/' });

    if (result.error) {
      tag('error').log(`Connection failed: ${result.error}`);
      throw new Error(`Cannot connect to ${baseUrl}: ${result.error}`);
    }

    tag('success').log(`Connected to ${baseUrl} (${result.status} ${result.statusText})`);
  }

  async stop(): Promise<void> {
    await this.reporter?.finishRun();
    await this.apiClient?.teardown();
    await this.provider?.stop();
  }

  createAgent<T>(factory: (deps: { ai: AIProvider; config: ApibotConfig; apiClient: ApiClient; requestState: RequestStore; knowledge: KnowledgeTracker }) => T): T {
    return factory({
      ai: this.provider,
      config: this.config,
      apiClient: this.apiClient,
      requestState: this.requestState,
      knowledge: this.knowledgeTracker,
    });
  }

  agentChief(): Chief {
    return (this.agents.chief ||= this.createAgent(({ ai, config, apiClient, knowledge }) => new Chief(ai, config, apiClient, knowledge)));
  }

  agentCurler(): Curler {
    return (this.agents.curler ||= this.createAgent(({ ai, apiClient, requestState, knowledge }) => new Curler(ai, apiClient, requestState, this.reporter, knowledge)));
  }

  agentScout(): Scout | null {
    const requirements = this.options.requirements;
    if (!requirements) return null;
    if (this.config.ai?.agents?.scout?.enabled === false) return null;

    return (this.agents.scout ||= this.createAgent(({ ai }) => {
      const dir = resolveSpecBundlePath(requirements);
      if (!dir) throw new Error(`Requirements not found: ${requirements}`);
      const corpus = loadScoutCorpus([dir]);
      if (!corpus.files.length) tag('warning').log(`No markdown files in requirements: ${dir}`);
      return new Scout(ai, corpus);
    }));
  }

  async plan(target: string, opts: { style?: string; fresh?: boolean } = {}): Promise<Plan> {
    if (opts.fresh) {
      this.currentPlan = undefined;
      this.agents.chief = undefined;
    }

    const endpoint = this.resolveEndpoint(target);
    const chief = this.agentChief();
    const specDefinition = this.tryGetEndpointDefinition(endpoint);
    const requirements = await this.collectRequirements(endpoint);
    this.currentPlan = await chief.plan(endpoint, {
      style: opts.style,
      specDefinition,
      requirements,
      hasSpec: !!this.apiSpec,
      focus: this.options.focus,
      sampleRequests: this.sampleRequests,
      maxTests: this.options.maxTests,
    });
    const savedPath = this.savePlan();
    if (savedPath) {
      tag('info').log(`Plan saved to: ${path.relative(process.cwd(), savedPath)}`);
    }
    return this.currentPlan;
  }

  loadPlan(filename: string): Plan {
    const plansDir = this.configParser.getPlansDir();
    let planPath = filename;

    if (!path.isAbsolute(filename)) {
      planPath = path.join(plansDir, filename);
      if (!existsSync(planPath) && !filename.endsWith('.md')) {
        planPath = path.join(plansDir, `${filename}.md`);
      }
    }

    if (!existsSync(planPath)) {
      throw new Error(`Plan file not found: ${planPath}`);
    }

    this.currentPlan = Plan.fromMarkdown(planPath);
    return this.currentPlan;
  }

  savePlan(suffix?: string): string | null {
    if (!this.currentPlan) return null;

    const plansDir = this.configParser.getPlansDir();
    if (!existsSync(plansDir)) {
      mkdirSync(plansDir, { recursive: true });
    }

    const planPath = path.join(plansDir, this.generatePlanFilename(suffix));
    this.currentPlan.saveToMarkdown(planPath);
    return planPath;
  }

  getCurrentPlan(): Plan | undefined {
    return this.currentPlan;
  }

  getProvider(): AIProvider {
    return this.provider;
  }

  getConfig(): ApibotConfig {
    return this.config;
  }

  getConfigParser(): ApibotConfigParser {
    return this.configParser;
  }

  getOptions(): ApibotOptions {
    return this.options;
  }

  async runTest(test: Test): Promise<{ success: boolean }> {
    const opts: CurlerTestOptions = {
      specDefinition: this.tryGetEndpointDefinition(test.startUrl!),
      baseEndpoint: this.config.api.baseEndpoint,
      hasSpec: !!this.apiSpec,
      focus: this.options.focus,
      sampleRequests: this.sampleRequests,
    };
    if (this.apiSpec) opts.searchSpec = (query: string) => this.searchSpec(query);
    return this.agentCurler().test(test, opts);
  }

  getRequestState(): RequestStore {
    return this.requestState;
  }

  getEndpointDefinition(endpoint: string): string | undefined {
    if (!this.apiSpec) return undefined;
    return extractEndpointDefinition(this.apiSpec, endpoint, this.config.api.baseEndpoint);
  }

  expandEndpoints(pattern: string): string[] {
    const endpoint = this.resolveEndpoint(pattern);
    if (!this.apiSpec) return [endpoint];
    return resolveEndpoints(this.apiSpec, endpoint, this.config.api.baseEndpoint);
  }

  searchSpec(query: string): string {
    return searchEndpoints(this.apiSpec, query, this.config.api.baseEndpoint);
  }

  tryGetEndpointDefinition(endpoint: string): string | undefined {
    try {
      return this.getEndpointDefinition(endpoint);
    } catch (e) {
      tag('warning').log(e instanceof Error ? e.message : 'Could not extract spec for endpoint');
      return undefined;
    }
  }

  private resolveEndpoint(target: string): string {
    const endpoint = this.configParser.resolveEndpointPath(target);
    if (!this.apiSpec && (endpoint.includes('{') || endpoint.includes('*'))) throw new Error(noSpecMessage(endpoint));
    return endpoint;
  }

  private async collectRequirements(endpoint: string): Promise<string> {
    const scout = this.agentScout();
    if (!scout) return '';

    const query = new ScoutQuery({ url: `${this.config.api.baseEndpoint}${endpoint}`, title: `API endpoint ${endpoint}`, feature: `the ${endpoint} API endpoint` });
    if (this.options.focus) query.feature = `${this.options.focus}, in ${query.feature}`;

    return scout.collectDocs(query).catch((error: Error) => {
      tag('warning').log(`Scout failed, planning without requirements: ${error.message}`);
      return '';
    });
  }

  private generatePlanFilename(suffix?: string): string {
    const parts = [this.currentPlan?.url || '/', this.options.focus, suffix].filter(Boolean);
    const name = parts.map((part) => part.replace(/^\//, '').replace(/[^a-zA-Z0-9]/g, '_')).join('_') || 'root';
    return `${name.slice(0, 200)}.md`;
  }
}

interface ApibotOptions extends ApibotRunOptions {
  verbose?: boolean;
}

export type { ApibotOptions };

function noSpecMessage(endpoint: string): string {
  return `Endpoint "${endpoint}" has a parameter or a pattern with no value. Without an OpenAPI spec there is nothing to fill it from: pass real values instead of {parameter} and *, or add a spec with --spec.`;
}
