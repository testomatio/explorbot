import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createOpenAI } from '@ai-sdk/openai';
import { LLMock } from '@copilotkit/aimock';
import { MockLanguageModelV3 } from 'ai/test';
import { ActionResult, Diff } from '../../src/action-result.ts';
import { clearActivity } from '../../src/activity.ts';
import { Provider } from '../../src/ai/provider.ts';
import { Researcher } from '../../src/ai/researcher.ts';
import { clearResearchCache, getCachedResearch, saveResearch } from '../../src/ai/researcher/cache.ts';
import { parseResearchSections } from '../../src/ai/researcher/parser.ts';
import { ConfigParser } from '../../src/config.ts';

const UI_MAPS_DIR = join(process.cwd(), 'test-data', 'ui-maps');
const taskBoardResearch = readFileSync(join(UI_MAPS_DIR, 'task-board-research.md'), 'utf8');

const taskBoardHtml = `<html>
<head><title>Task Board - Task Tracker</title></head>
<body>
  <nav class="sidebar-nav">
    <a href="/dashboard">Dashboard</a>
    <a href="/tasks/board">Task Board</a>
    <a href="/projects">Projects</a>
    <a href="/reports">Reports</a>
    <a href="/settings">Settings</a>
  </nav>
  <main>
    <header class="board-header">
      <button class="primary">Create Task</button>
      <input type="search" placeholder="Search tasks">
      <select class="assignee-filter"><option>All assignees</option></select>
      <select class="sort"><option>Sort by date</option></select>
      <button class="view-board">Board</button>
      <button class="view-list">List</button>
    </header>
    <section class="board-columns">
      <div class="column-todo"><h2>To Do</h2><button class="add-task">Add</button></div>
      <div class="column-progress"><h2>In Progress</h2></div>
      <div class="column-done"><h2>Done</h2></div>
    </section>
  </main>
</body>
</html>`;

const fakeState = {
  url: '/tasks/board',
  title: 'Task Board - Task Tracker',
  hash: 'researcher-test-hash-001',
  html: taskBoardHtml,
  ariaSnapshot: '- region "main":\n  - button "Create Task"\n  - textbox "Search tasks"\n  - combobox "Assignee"\n  - combobox "Sort by"',
};

function createMockDeps(state = fakeState) {
  const mockExperienceTracker = {
    getSuccessfulExperience: () => [],
    updateSummary: () => {},
  };
  const mockKnowledgeTracker = {
    getRelevantKnowledge: () => [],
    renderRelevantKnowledge: () => '',
    renderRelevantContext: () => '',
  };
  const mockStateManager = {
    getCurrentState: () => state,
    getVisitCount: () => 0,
    getExperienceTracker: () => mockExperienceTracker,
    getRelevantKnowledge: () => [],
  };
  const fakePage: any = {};
  fakePage.locator = () => fakePage;
  fakePage.getByRole = () => fakePage;
  fakePage.count = async () => 1;
  fakePage.ariaSnapshot = async () => '';
  fakePage.evaluateAll = async () => [];
  const explorer = {
    visit: async () => ActionResult.fromState(state),
    capture: async () => ActionResult.fromState(state),
    withPage: async (fn: any) => fn(fakePage),
    action: () => ({
      capturePageState: async () => ActionResult.fromState(state),
    }),
    page: fakePage,
  } as any;
  return {
    explorer,
    config: ConfigParser.getInstance().getConfig(),
    stateManager: mockStateManager,
    knowledgeTracker: mockKnowledgeTracker,
    requestStore: {},
    playwrightRecorder: {},
  };
}

function fakeStateBaseHash(): string {
  return ActionResult.fromState(fakeState as any).baseHash;
}

function extractPromptText(entry: any): string {
  if (!entry?.body?.messages) return '';
  return entry.body.messages
    .map((m: any) => {
      if (typeof m.content === 'string') return m.content;
      if (Array.isArray(m.content)) {
        return m.content
          .filter((p: any) => p.type === 'text')
          .map((p: any) => p.text || '')
          .join('\n');
      }
      return '';
    })
    .join('\n');
}

const TREE_ROW = '<li class="tree-node flex items-center px-2 space-x-2 opacity-40"><button class="expand-btn">Open folder</button><span>Folder name here</span></li>';

async function buildExpansionDiff(rows: number): Promise<Diff> {
  const page = (body: string, aria: string) => new ActionResult({ url: '/tasks/board', title: 'Task Board', html: `<html><body><main>${body}</main></body></html>`, ariaSnapshot: aria });
  const previous = page('<div class="tree"></div>', '- main');
  const current = page(`<div class="tree"><ul>${TREE_ROW.repeat(rows)}</ul></div>`, '- main\n- button "Select folder"');
  return Diff.create(current, previous);
}

describe('Researcher time limit', () => {
  const calls: AbortSignal[] = [];

  function createSlowResearcher(answers: string[] = [], matchesPerLocator = 1) {
    const model = new MockLanguageModelV3({
      provider: 'test',
      modelId: 'slow-model',
      doGenerate: async ({ abortSignal }: any) => {
        calls.push(abortSignal);
        const text = answers.shift();
        if (text) return { finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 }, content: [{ type: 'text' as const, text }] } as any;
        return new Promise((_resolve, reject) => abortSignal?.addEventListener('abort', () => reject(abortSignal.reason)));
      },
    });
    const deps = createMockDeps();
    deps.explorer.page.count = async () => matchesPerLocator;
    const config = { ...deps.config, ai: { ...deps.config.ai, agents: { researcher: { timeout: 0.3 } } } };
    return new Researcher({ ...deps, config, ai: new Provider({ model, config: {} }) } as any);
  }

  beforeEach(() => {
    calls.length = 0;
    clearResearchCache();
    ConfigParser.setupTestConfig();
  });

  it('cancels the AI call and answers without a map', async () => {
    const slow = createSlowResearcher();
    const started = Date.now();

    expect(await slow.research(fakeState, { fix: false, force: true })).toBe('');
    expect(Date.now() - started).toBeLessThan(3000);
    expect(calls.length).toBe(1);
    expect(calls[0].aborted).toBe(true);
    expect(getCachedResearch(fakeStateBaseHash())).toBe('');
  });

  it('does not spend the time again on a page that already timed out', async () => {
    const slow = createSlowResearcher();
    await slow.research(fakeState, { fix: false });
    expect(await slow.research(fakeState, { fix: false })).toBe('');
    expect(calls.length).toBe(1);
  });

  it('keeps a finished map when the time runs out in a later step', async () => {
    const slow = createSlowResearcher([taskBoardResearch]);
    const map = await slow.research(fakeState, { fix: false, force: true, data: true });

    expect(calls.length).toBe(2);
    expect(calls[1].aborted).toBe(true);
    expect(map).toContain('Create Task');
    expect(map).not.toContain('## Data');
    expect(getCachedResearch(fakeStateBaseHash())).toContain('Create Task');
  });

  it('keeps the map when the time runs out while its locators are being fixed', async () => {
    const slow = createSlowResearcher([taskBoardResearch], 2);
    const map = await slow.research(fakeState, { force: true });

    expect(calls.length).toBe(2);
    expect(calls[1].aborted).toBe(true);
    expect(map).toContain('Create Task');
    expect(await slow.research(fakeState)).toContain('Create Task');
    expect(calls.length).toBe(2);
  });

  it('waits for the map when the caller asked for no limit', async () => {
    const slow = createSlowResearcher();
    const pending = slow.research(fakeState, { fix: false, force: true, noTimeout: true });
    const outcome = await Promise.race([pending.then(() => 'answered'), new Promise((resolve) => setTimeout(() => resolve('still waiting'), 900))]);
    expect(outcome).toBe('still waiting');
    expect(calls[0]?.aborted || false).toBe(false);
  });
});

describe('Researcher with aimock', () => {
  let mock: LLMock;
  let provider: Provider;
  let researcher: Researcher;

  beforeAll(async () => {
    mock = new LLMock({ port: 0, logLevel: 'silent' });
    await mock.start();

    const openai = createOpenAI({
      baseURL: `${mock.url}/v1`,
      apiKey: 'test-key',
      compatibility: 'compatible',
    });

    provider = new Provider({
      model: openai.chat('test-model'),
      config: {},
    });
  });

  beforeEach(() => {
    mock.clearRequests();
    mock.resetMatchCounts();
    mock.clearFixtures();
    clearResearchCache();
    ConfigParser.setupTestConfig();
    clearActivity(true);

    researcher = new Researcher({ ...createMockDeps(), ai: provider } as any);

    mock.on({}, { content: taskBoardResearch });
  });

  afterAll(async () => {
    await mock.stop();
    clearActivity(true);
  });

  it('returns research markdown from AI response', async () => {
    const result = await researcher.research(fakeState, { fix: false });

    expect(result).toContain('## Navigation');
    expect(result).toContain('## Content');
    expect(result).toContain('Create Task');
    expect(result).toContain('Search tasks');
  });

  it('injects HTML into research prompt', async () => {
    await researcher.research(fakeState, { fix: false });

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('board-header');
    expect(prompt).toContain('Create Task');
  });

  it('injects ARIA snapshot into prompt', async () => {
    await researcher.research(fakeState, { fix: false });

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('textbox "Search tasks"');
  });

  it('carries the pagination rule into the research prompt', async () => {
    await researcher.research(fakeState, { fix: false });

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('> Pagination: controls');
  });

  it('includes senior QA role in system message', async () => {
    await researcher.research(fakeState, { fix: false });

    const lastReq = mock.getLastRequest() as any;
    const systemMsg = lastReq?.body?.messages?.find((m: any) => m.role === 'system');
    expect(systemMsg?.content).toContain('senior QA');
  });

  it('includes URL in prompt context', async () => {
    await researcher.research(fakeState, { fix: false });

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('/tasks/board');
  });

  it('returns cached research verbatim and without an AI call', async () => {
    saveResearch({ hash: fakeStateBaseHash(), url: fakeState.url }, '## Cached Research\n\nPreviously analyzed page.');

    const result = await researcher.research(fakeState, { fix: false });

    expect(result).toBe('## Cached Research\n\nPreviously analyzed page.');
    expect(mock.getRequests().length).toBe(0);
  });

  it('force flag bypasses cache', async () => {
    saveResearch({ hash: fakeStateBaseHash(), url: fakeState.url }, '## Cached Research\n\nOld cached content.');

    const result = await researcher.research(fakeState, { fix: false, force: true });

    expect(result).toContain('## Navigation');
    expect(result).not.toContain('CACHED AND MAY NOT REPRESENT');
    expect(mock.getRequests().length).toBe(1);
  });

  it('light research stops after a single AI pass without locator validation', async () => {
    const deps = createMockDeps();
    const locatorCalls: string[] = [];
    const originalLocator = deps.explorer.page.locator;
    deps.explorer.page.locator = (selector: string) => {
      locatorCalls.push(selector);
      return originalLocator(selector);
    };
    const lightResearcher = new Researcher({ ...deps, ai: provider } as any);

    const result = await lightResearcher.research(fakeState, { force: true, light: true });

    expect(result).toContain('## Navigation');
    expect(mock.getRequests().length).toBe(1);
    expect(locatorCalls.filter((selector) => selector !== 'body')).toHaveLength(0);

    await lightResearcher.research(fakeState, { force: true, fix: false });
    expect(locatorCalls.filter((selector) => selector !== 'body').length).toBeGreaterThan(0);
  });

  it('runs deep analysis only when the oracle sees hidden content on the page', async () => {
    const isHiddenContentQuestion = (req: any) => JSON.stringify(req.messages || []).includes('collapsed or hidden content');
    const deps = createMockDeps();
    deps.explorer.capture = async () => new ActionResult({ ...fakeState, screenshot: Buffer.from('fake-png') });
    const researcher = new Researcher({ ...deps, ai: provider } as any);
    let deepRuns = 0;
    (researcher as any).performDeepAnalysis = async () => {
      deepRuns++;
    };

    for (const holds of [false, true]) {
      mock.clearFixtures();
      mock.on({ predicate: isHiddenContentQuestion }, { content: JSON.stringify({ holds }) });
      mock.on({}, { content: taskBoardResearch });
      await researcher.research(fakeState, { force: true, fix: false, deep: true });
    }

    const oracleRequests = mock.getRequests().filter((r: any) => isHiddenContentQuestion(r.body));
    expect(oracleRequests).toHaveLength(2);
    expect(JSON.stringify(oracleRequests[0].body)).toContain(Buffer.from('fake-png').toString('base64'));
    expect(deepRuns).toBe(1);
  });

  it('runs deep analysis when the oracle could not answer', async () => {
    const researcher = new Researcher({ ...createMockDeps(), ai: provider } as any);
    let deepRuns = 0;
    (researcher as any).performDeepAnalysis = async () => {
      deepRuns++;
    };
    const oracle = provider.oracle;
    provider.oracle = async () => null;
    mock.clearFixtures();
    mock.on({}, { content: taskBoardResearch });

    await researcher.research(fakeState, { force: true, fix: false, deep: true });
    provider.oracle = oracle;

    expect(deepRuns).toBe(1);
  });

  it('closes an overlay only when the oracle says it is a wall', async () => {
    const wallState = { ...fakeState, ariaSnapshot: `${fakeState.ariaSnapshot}\n- dialog "Cookie settings":\n  - button "Accept"` };
    const isWallQuestion = (req: any) => JSON.stringify(req.messages || []).includes('open overlay is unrelated');
    const researcher = new Researcher({ ...createMockDeps(wallState), ai: provider } as any);
    let closed = 0;
    (researcher as any).cancelInUi = async () => {
      closed++;
    };

    for (const holds of [false, true]) {
      mock.clearFixtures();
      mock.on({ predicate: isWallQuestion }, { content: JSON.stringify({ holds }) });
      mock.on({}, { content: taskBoardResearch });
      await researcher.research(wallState, { force: true, fix: false });
    }

    expect(mock.getRequests().filter((r: any) => isWallQuestion(r.body))).toHaveLength(2);
    expect(closed).toBe(1);
  });

  it('does not ask the oracle about a wall when no overlay is detected', async () => {
    await researcher.research(fakeState, { force: true, fix: false });

    expect(JSON.stringify(mock.getRequests().map((r: any) => r.body))).not.toContain('open overlay is unrelated');
  });

  it('light research accepts a page without locators instead of retrying', async () => {
    mock.clearFixtures();
    mock.on({}, { content: '# Informational page\n\nStatic text without interactive elements.' });

    const result = await researcher.research(fakeState, { force: true, light: true });

    expect(result).toContain('Static text without interactive elements');
    expect(mock.getRequests().length).toBe(1);
  });

  it('full research retries when the model returns no locators', async () => {
    mock.clearFixtures();
    mock.on({}, { content: '# Informational page\n\nStatic text without interactive elements.' });

    await researcher.research(fakeState, { force: true, fix: false });

    expect(mock.getRequests().length).toBe(3);
  });

  it('saves research result to cache after AI call', async () => {
    await researcher.research(fakeState, { fix: false });

    const cached = getCachedResearch(fakeStateBaseHash());
    expect(cached).toContain('## Navigation');
    expect(cached).toContain('Create Task');
  });

  it('light research does not write to the shared cache', async () => {
    await researcher.research(fakeState, { force: true, light: true });

    expect(getCachedResearch(fakeStateBaseHash())).toBe('');
  });

  it('caps the HTML diff of an expansion so a large overlay stays within context', async () => {
    const diff = await buildExpansionDiff(600);

    await (researcher as any)._analyzeExpandedAction('', 'Select folder', diff, []);

    const prompt = extractPromptText(mock.getLastRequest());
    const htmlChanges = prompt.slice(prompt.indexOf('HTML changes:'));
    expect(htmlChanges.length).toBeLessThan(25_000);
    expect(prompt).toContain('button "Select folder"');
    expect(prompt).toContain('[Container:');
  });

  it('strips utility classes from an expansion so the cap holds real elements', async () => {
    await (researcher as any)._analyzeExpandedAction('', 'Select folder', await buildExpansionDiff(2), []);

    const prompt = extractPromptText(mock.getLastRequest());
    const htmlChanges = prompt.slice(prompt.indexOf('HTML changes:'));
    expect(htmlChanges).not.toContain('flex');
    expect(htmlChanges).not.toContain('px-2');
    expect(htmlChanges).not.toContain('space-x-2');
    expect(htmlChanges).toContain('tree-node');
    expect(htmlChanges).toContain('Folder');
  });

  const EXPANSION_RESPONSE = "### Select tests for plan\n\nAn overlay appeared.\n\n| Element | ARIA | CSS |\n|---|---|---|\n| 'Cancel' | - | '.cancel' |\n";

  it('stamps the detected region root as the expansion section container', async () => {
    mock.clearFixtures();
    mock.on({}, { content: EXPANSION_RESPONSE });

    const section = await (researcher as any)._analyzeExpandedAction('', 'Select tests for plan', await buildExpansionDiff(2), [], '.panel');

    const [parsed] = parseResearchSections(`# Extended Research\n\n${section}`);
    expect(parsed.containerCss).toBe('.panel');
    expect(parsed.elements).toHaveLength(1);
  });

  it('leaves the expansion section without a container when the region has no root', async () => {
    mock.clearFixtures();
    mock.on({}, { content: EXPANSION_RESPONSE });

    const section = await (researcher as any)._analyzeExpandedAction('', 'Select tests for plan', await buildExpansionDiff(2), [], null);

    const [parsed] = parseResearchSections(`# Extended Research\n\n${section}`);
    expect(parsed.containerCss).toBeNull();
    expect(parsed.elements).toHaveLength(1);
  });
});
