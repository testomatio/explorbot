import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createOpenAI } from '@ai-sdk/openai';
import { LLMock } from '@copilotkit/aimock';
import { Planner } from '../../src/ai/planner.ts';
import { clearSessionDedup } from '../../src/ai/planner/session-dedup.ts';
import { clearStyleCache } from '../../src/ai/planner/styles.ts';
import { clearPlanRegistry, getRegisteredPlan, registerPlan } from '../../src/ai/planner/subpages.ts';
import { Provider } from '../../src/ai/provider.ts';
import { ConfigParser } from '../../src/config.ts';
import { Plan, Test, TestResult } from '../../src/test-plan.ts';
import { PlanningBlockedError } from '../../src/utils/error-page.ts';

const UI_MAPS_DIR = join(process.cwd(), 'test-data', 'ui-maps');

const taskBoardUiMap = readFileSync(join(UI_MAPS_DIR, 'task-board.md'), 'utf8');

const defaultScenarios = `<!-- suite -->
# Task Board Testing

<!-- test -->
# Create a new task via the Create Task modal

## Steps
* Click Create Task button
* Fill in Task title
* Select Assignee
* Click Save

## Expected
* New task card appears in To Do column
* Success notification is shown

<!-- test -->
# Filter tasks by assignee

## Steps
* Click Filter by assignee combobox
* Select a team member
* Observe task list

## Expected
* Only tasks assigned to selected member are displayed

<!-- test -->
# Search for a task by keyword

## Steps
* Click Search tasks field
* Type a task name
* Observe filtered results

## Expected
* Task list updates to show matching tasks

<!-- test -->
# Switch between Board and List views

## Steps
* Click List view button
* Observe the layout change
* Click Board view button

## Expected
* View switches to list layout
* View switches back to board layout

<!-- test -->
# Apply date range filter and verify results

## Steps
* Open Filter Dropdown
* Set Date range from
* Set Date range to
* Click Apply filters

## Expected
* Only tasks within the date range are displayed

`;

const emptyPlan = (comment: string) => `<!-- suite -->\n# Empty\n\n<!-- ${comment} -->\n`;

const fakeState = {
  url: '/tasks/board',
  title: 'Task Board - Task Tracker',
  hash: 'abc123fake',
  html: '<html><body>stub</body></html>',
};

function createMockDeps(state = fakeState) {
  const mockExperienceTracker = { getSuccessfulExperience: () => [] };
  const mockKnowledgeTracker = { getRelevantKnowledge: () => [], renderApplicationSpec: () => '', applicationSpecUrls: () => [] };
  const mockStateManager = {
    getCurrentState: () => state,
    getVisitCount: () => 0,
    getExperienceTracker: () => mockExperienceTracker,
  };
  return {
    explorer: {} as any,
    config: ConfigParser.getInstance().getConfig(),
    stateManager: mockStateManager,
    knowledgeTracker: mockKnowledgeTracker,
    requestStore: {},
    playwrightRecorder: {},
  };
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

describe('Planner with aimock', () => {
  let mock: LLMock;
  let provider: Provider;
  let planner: Planner;

  beforeAll(async () => {
    mock = new LLMock({ port: 0, logLevel: 'silent' });
    await mock.start();

    const openai = createOpenAI({
      baseURL: `${mock.url}/v1`,
      apiKey: 'test-key',
      compatibility: 'compatible',
    });

    ConfigParser.setupTestConfig();
    provider = new Provider({
      model: openai.chat('test-model'),
      config: {},
    });
  });

  beforeEach(() => {
    mock.clearRequests();
    mock.resetMatchCounts();
    mock.clearFixtures();
    clearPlanRegistry();
    clearSessionDedup();
    clearStyleCache();
    provider.setJudge({ assert: async () => false } as any);

    planner = new Planner({ ...createMockDeps(), ai: provider } as any, { research: async () => taskBoardUiMap } as any);

    mock.on({}, { content: defaultScenarios });
  });

  afterAll(async () => {
    await mock.stop();
  });

  it('generates a plan with correct test structure', async () => {
    const plan = await planner.plan();

    expect(plan).toBeDefined();
    expect(plan.tests.length).toBe(5);
    expect(plan.title).toBe('Task Board Testing');
    expect(plan.url).toBe('/tasks/board');

    const first = plan.tests[0];
    expect(first.scenario).toBe('Create a new task via the Create Task modal');
    expect(first.expected).toEqual(['New task card appears in To Do column', 'Success notification is shown']);
    expect(first.plannedSteps).toEqual(['Click Create Task button', 'Fill in Task title', 'Select Assignee', 'Click Save']);
    expect(first.startUrl).toBe('/tasks/board');
  });

  it('loads the existing test suite before building the conversation', async () => {
    const order: string[] = [];
    const origLoad = (planner as any).getExistingTestFileScenarios.bind(planner);
    const origBuild = (planner as any).buildConversation.bind(planner);
    (planner as any).getExistingTestFileScenarios = (...args: any[]) => {
      order.push('load');
      return origLoad(...args);
    };
    (planner as any).buildConversation = (...args: any[]) => {
      order.push('build');
      return origBuild(...args);
    };

    await planner.plan();

    expect(order.indexOf('load')).toBe(0);
    expect(order.indexOf('build')).toBeGreaterThan(order.indexOf('load'));
  });

  it('passes UI map elements in page_research prompt', async () => {
    await planner.plan();

    const lastReq = mock.getLastRequest();
    expect(lastReq).not.toBeNull();
    const prompt = extractPromptText(lastReq);

    expect(prompt).toContain('<page_research>');
    expect(prompt).toContain('Create Task');
    expect(prompt).toContain('Search tasks');
    expect(prompt).toContain('Filter by assignee');
    expect(prompt).toContain('Create Task Modal');
    expect(prompt).toContain('Filter Dropdown');
  });

  it('injects normal style by default (iteration 0)', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('<approach>');
    expect(prompt).toContain('business purpose');
  });

  it('injects psycho style when overridden', async () => {
    await planner.plan(undefined, 'psycho');

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('<approach>');
    expect(prompt).toContain('Stress-test');
    expect(prompt).toContain('invalid, empty, or extreme values');
  });

  it('injects feature focus directive in prompt', async () => {
    await planner.plan('search');

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('focus specifically on: "search"');
    expect(prompt).toContain('FOCUS FILTER: Only propose scenarios using elements relevant to "search"');
    expect(prompt).toContain('Every scenario must focus on: "search"');
  });

  it('includes focused section note when UI map has Focused marker', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('One section is marked as **Focused**');
  });

  it('names the active region in the planning context', async () => {
    const state = { ...fakeState, overlay: { type: 'region', name: 'Task details', root: '.task-detail' } };
    planner = new Planner({ ...createMockDeps(state), ai: provider } as any, { research: async () => taskBoardUiMap } as any);

    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('Active region: region "Task details" opened, scope: .task-detail');
  });

  it('leaves the active region out when none is open', async () => {
    await planner.plan();

    expect(extractPromptText(mock.getLastRequest())).not.toContain('Active region');
  });

  it('scopes one test to one verified operation', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('One test verifies ONE business operation');
    expect(prompt).not.toContain('merge them into one');
  });

  it('leaves record selection to Pilot unless the available list is limited', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('Do not put record IDs or unique record names in test plans');
    expect(prompt).toContain('let Pilot choose it during execution');
    expect(prompt).toContain('only when research shows a small, complete list');
  });

  it('does not label test data as disposable', async () => {
    await planner.plan();

    expect(extractPromptText(mock.getLastRequest())).not.toContain('disposable');
  });

  it('expands existing plan without duplicating tests', async () => {
    const existingPlan = new Plan('Task Board Testing');
    existingPlan.url = '/tasks/board';
    existingPlan.addTest(new Test('Create a new task via the Create Task modal', 'critical', ['Task appears'], '/tasks/board', ['Click Create']));
    existingPlan.addTest(new Test('Filter tasks by assignee', 'important', ['Filtered list'], '/tasks/board', ['Click filter']));
    existingPlan.addTest(new Test('Delete a task from the board', 'high', ['Task removed'], '/tasks/board', ['Click delete']));

    planner.currentPlan = existingPlan;

    const plan = await planner.plan();

    expect(plan.iteration).toBe(1);
    expect(plan.tests.length).toBe(6);

    const scenarios = plan.tests.map((t) => t.scenario);
    expect(scenarios).toContain('Create a new task via the Create Task modal');
    expect(scenarios).toContain('Search for a task by keyword');
    expect(scenarios).toContain('Switch between Board and List views');
    expect(scenarios).toContain('Apply date range filter and verify results');

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('CRITICAL: This plan already has tests');
    expect(prompt).toContain('Create a new task via the Create Task modal');
    expect(prompt).toContain('Find a feature area in the research that has NO or minimal test coverage');
  });

  it('keeps feature focus when expanding existing plan', async () => {
    const existingPlan = new Plan('Search Testing');
    existingPlan.url = '/tasks/board';
    existingPlan.addTest(new Test('Search for a task by exact keyword', 'important', ['Results'], '/tasks/board', ['Type keyword']));

    planner.currentPlan = existingPlan;

    await planner.plan('search');

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('CRITICAL: This plan already has tests');
    expect(prompt).toContain('Stay strictly inside the "search" feature area');
    expect(prompt).toContain('additional scenarios for "search"');
    expect(prompt).not.toContain('Find a feature area in the research that has NO or minimal test coverage');
    expect(prompt).not.toContain('Prioritize testing features from Extended Research that have no coverage yet');
  });

  it('returns cached plan without AI call', async () => {
    const cachedPlan = new Plan('Cached Task Board Plan');
    cachedPlan.url = '/tasks/board';
    cachedPlan.addTest(new Test('Cached test scenario', 'normal', ['Outcome'], '/tasks/board', ['Step']));
    registerPlan('/tasks/board', cachedPlan);

    const plan = await planner.plan();

    expect(plan.tests.length).toBe(1);
    expect(plan.tests[0].scenario).toBe('Cached test scenario');
    expect(mock.getRequests().length).toBe(0);
  });

  it('instructs to return no scenarios for a page with nothing to exercise', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('return an empty scenarios list');
  });

  it('treats authentication pages as not plannable only without a feature focus', async () => {
    await planner.plan();
    expect(extractPromptText(mock.getLastRequest())).toContain('<ignored_pages>');

    await planner.plan('login');
    expect(extractPromptText(mock.getLastRequest())).not.toContain('<ignored_pages>');
  });

  it('returns an empty plan when AI returns no scenarios', async () => {
    mock.clearFixtures();
    mock.on({}, { content: emptyPlan('blocked: nothing to test') });

    const plan = await planner.plan();

    expect(plan.tests.length).toBe(0);
  });

  it('reports the step the page is blocked by when AI names a prerequisite', async () => {
    mock.clearFixtures();
    mock.on({}, { content: emptyPlan('prerequisite: Sign in') });

    const error = await planner.plan('task filters').catch((e) => e);

    expect(error).toBeInstanceOf(PlanningBlockedError);
    expect(error.url).toBe('/tasks/board');
    expect(error.blocker).toBe('Sign in');
    expect(error.feature).toBe('task filters');
    expect(getRegisteredPlan('/tasks/board')).toBeFalsy();
  });

  it('reports a blocked page before researching it', async () => {
    let researched = 0;
    const researcher = {
      research: async () => {
        researched++;
        return taskBoardUiMap;
      },
    };
    provider.setJudge({ assert: async () => true } as any);
    planner = new Planner({ ...createMockDeps(), ai: provider } as any, researcher as any);

    const error = await planner.plan().catch((e) => e);

    expect(error).toBeInstanceOf(PlanningBlockedError);
    expect(error.url).toBe('/tasks/board');
    expect(researched).toBe(0);
    expect(mock.getRequests().length).toBe(0);

    await planner.plan('login');
    expect(researched).toBe(1);
  });

  it('asks again with the format problems when the plan markdown is malformed', async () => {
    const isRetry = (req: any) => extractPromptText({ body: req }).includes('does not match the required format');
    mock.clearFixtures();
    mock.on({ predicate: (req) => !isRetry(req) }, { content: '<!-- suite -->\n# Broken\n\n# Scenario without comment\n\n## Steps\n* Click Save\n' });
    mock.on({ predicate: isRetry }, { content: defaultScenarios });

    const plan = await planner.plan();

    expect(mock.getRequests().length).toBe(2);
    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('Found 1 scenario headings but 0 <!-- test --> comments');
    expect(prompt).toContain('Scenario "Scenario without comment" has no ## Expected items');
    expect(plan.tests.length).toBe(5);
    expect(plan.tests[0].plannedSteps).toContain('Click Save');
    expect(plan.tests[0].startUrl).toBe('/tasks/board');
  });

  it('fails planning after repeated malformed plan markdown', async () => {
    mock.clearFixtures();
    mock.on({}, { content: 'Here are some ideas for testing the board.' });

    const error = await planner.plan().catch((e) => e);

    expect(mock.getRequests().length).toBe(3);
    expect(error.message).toContain('Planner output does not match the plan format');
  });

  it('keeps an existing plan when a later style returns empty scenarios', async () => {
    const existingPlan = new Plan('Task Board Testing');
    existingPlan.url = '/tasks/board';
    existingPlan.addTest(new Test('Create a new task via the Create Task modal', 'critical', ['Task appears'], '/tasks/board', ['Click Create']));
    planner.currentPlan = existingPlan;

    mock.clearFixtures();
    mock.on({}, { content: emptyPlan('blocked: nothing to test') });

    const plan = await planner.plan();

    expect(plan.tests.length).toBe(1);
  });

  it('injects scout documentation with the docs weight guidance', async () => {
    planner.setScout({ collectDocs: async () => '- /invite: user can invite teammates' } as any);

    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('<docs_context>');
    expect(prompt).toContain('- /invite: user can invite teammates');
    expect(prompt).toContain('roughly 70%');
  });

  it('starts scout after browser research completes', async () => {
    const order: string[] = [];
    const localPlanner = new Planner(
      { ...createMockDeps(), ai: provider } as any,
      {
        research: async () => {
          order.push('research');
          return taskBoardUiMap;
        },
      } as any
    );
    localPlanner.setScout({
      collectDocs: async () => {
        order.push('scout');
        return '';
      },
    } as any);

    await localPlanner.plan();

    expect(order).toEqual(['research', 'scout']);
  });

  it('plans without documentation when scout fails', async () => {
    planner.setScout({
      collectDocs: async () => {
        throw new Error('scout crashed');
      },
    } as any);

    const plan = await planner.plan();

    expect(plan.tests.length).toBeGreaterThan(0);
    expect(extractPromptText(mock.getLastRequest())).not.toContain('<docs_context>');
  });

  it('passes the already injected spec URLs to the scout', async () => {
    const captured: any[] = [];
    const deps = createMockDeps();
    deps.knowledgeTracker = { ...deps.knowledgeTracker, applicationSpecUrls: () => ['/tasks/board'] };
    const localPlanner = new Planner({ ...deps, ai: provider } as any, { research: async () => taskBoardUiMap } as any);
    localPlanner.setScout({
      collectDocs: async (query: any) => {
        captured.push(query);
        return '';
      },
    } as any);

    await localPlanner.plan();

    expect(captured).toHaveLength(1);
    expect(captured[0].excludeUrls).toEqual(['/tasks/board']);
  });

  it('skips the docs block when the scout finds nothing', async () => {
    planner.setScout({ collectDocs: async () => '' } as any);

    await planner.plan();

    expect(extractPromptText(mock.getLastRequest())).not.toContain('<docs_context>');
  });

  it('never calls the scout when docsWeight is zero', async () => {
    const config = ConfigParser.getInstance().getConfig() as any;
    config.ai ||= {};
    config.ai.agents ||= {};
    config.ai.agents.planner ||= {};
    const originalWeight = config.ai.agents.planner.docsWeight;
    config.ai.agents.planner.docsWeight = 0;
    let called = false;
    planner.setScout({
      collectDocs: async () => {
        called = true;
        return '- /invite: user can invite teammates';
      },
    } as any);

    try {
      await planner.plan();
    } finally {
      config.ai.agents.planner.docsWeight = originalWeight;
    }

    expect(called).toBe(false);
    expect(extractPromptText(mock.getLastRequest())).not.toContain('<docs_context>');
  });

  it('clamps docsWeight into the 0-100 range', async () => {
    const config = ConfigParser.getInstance().getConfig() as any;
    config.ai ||= {};
    config.ai.agents ||= {};
    config.ai.agents.planner ||= {};
    const originalWeight = config.ai.agents.planner.docsWeight;
    config.ai.agents.planner.docsWeight = 150;
    planner.setScout({ collectDocs: async () => '- /invite: user can invite teammates' } as any);

    try {
      await planner.plan();
    } finally {
      config.ai.agents.planner.docsWeight = originalWeight;
    }

    expect(extractPromptText(mock.getLastRequest())).toContain('roughly 100%');
  });

  it('tells the planner how session tests ended', async () => {
    const finished = new Plan('Pin Testing');
    finished.url = '/tasks/board';
    const failed = new Test('Pin a visible task and verify the pinned state persists', 'normal', ['Pinned state shown'], '/tasks/board', ['Click Pin']);
    failed.addNote('Pin action failed, no pinned indicator');
    failed.finish(TestResult.FAILED);
    finished.addTest(failed);
    const aborted = new Test('Assign an assignee and verify the assignment persists', 'normal', ['Assignee shown'], '/tasks/board', ['Open assignee menu']);
    aborted.addNote('Could not find the record in the current list');
    finished.addTest(aborted);
    planner.registerPlanInSession(finished);

    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('with how each one ended');
    expect(prompt).toContain('failed | Pin a visible task and verify the pinned state persists — Pin action failed, no pinned indicator');
    expect(prompt).toContain('unfinished | Assign an assignee and verify the assignment persists — Could not find the record in the current list');
    expect(prompt).toContain('do not re-propose the same behavior');
    expect(prompt).toContain('read it before deciding');
  });

  it('requires UI-verifiable outcomes without inventing unseen page details', async () => {
    await planner.plan();

    const prompt = extractPromptText(mock.getLastRequest());
    expect(prompt).toContain('must be verifiable through the web interface');
    expect(prompt).toContain('page or subpage has not been observed');
    expect(prompt).toContain('describe the expected visible result generically');
  });

  it('arms explicit tools when the decision model says the scenario needs them', async () => {
    provider.setJudge({ assert: async (statement: string) => statement.includes('non-standard interaction') } as any);

    const plan = await planner.plan();

    expect(plan.tests[0].explicitTools).toEqual(['dragAndDrop', 'rightClick']);
  });

  it('keeps explicit tools off when the decision model declines', async () => {
    provider.setJudge({ assert: async () => false } as any);

    const plan = await planner.plan();

    expect(plan.tests.every((t) => t.explicitTools.length === 0)).toBe(true);
  });

  it('plans from code changes instead of page research when they are set', async () => {
    await planner.plan();
    const plain =
      mock
        .getRequests()
        .map(extractPromptText)
        .find((text) => text.includes('<page_research>')) || '';
    expect(plain).not.toContain('<code_changes>');
    expect(plain).not.toContain('<target_pages>');

    clearPlanRegistry();
    mock.clearRequests();
    planner = new Planner({ ...createMockDeps(), ai: provider } as any, { research: async () => taskBoardUiMap } as any);
    planner.setCodeChanges('Task titles are limited now.\n\n## Task title length limit\n\n<!-- target: web -->\n\n### Cases\n\n- title of 81 characters → rejected');
    planner.setTargetPages('### /tasks/*/edit\n\nThe edit form rejects titles longer than 80 characters.');
    await planner.plan();

    const prompt =
      mock
        .getRequests()
        .map(extractPromptText)
        .find((text) => text.includes('<code_changes>')) || '';
    expect(prompt).not.toContain('<page_research>');
    expect(prompt).toContain('The page was not researched');
    expect(prompt).toContain('title of 81 characters');
    expect(prompt).toContain('<target_pages>');
    expect(prompt).toContain('/tasks/*/edit');
  });
});
