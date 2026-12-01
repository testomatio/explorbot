import { beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExploreCommand, splitPatterns } from '../../src/commands/explore-command.ts';
import { ConfigParser } from '../../src/config.ts';
import type { ExplorBot } from '../../src/explorbot.ts';
import { Plan, Test, TestResult } from '../../src/test-plan.ts';
import { PlanningBlockedError, TestStartBlockedError } from '../../src/utils/error-page.ts';

beforeEach(() => {
  ConfigParser.resetForTesting();
  ConfigParser.setupTestConfig();
});

function makeCommand(): ExploreCommand {
  const explorBot = {} as unknown as ExplorBot;
  return new ExploreCommand(explorBot);
}

function parse(raw: string | undefined) {
  return (makeCommand() as any).parseConfigure(raw);
}

describe('ExploreCommand.parseConfigure', () => {
  test('undefined → reuse off, ratio 1.0', () => {
    expect(parse(undefined)).toEqual({ enabled: false, newRatio: 1.0 });
  });

  test('empty string → reuse off', () => {
    expect(parse('')).toEqual({ enabled: false, newRatio: 1.0 });
  });

  test('new:25% → reuse on, ratio 0.25', () => {
    const cfg = parse('new:25%');
    expect(cfg.enabled).toBe(true);
    expect(cfg.newRatio).toBe(0.25);
  });

  test('new=0.5 (decimal, equals separator) → ratio 0.5', () => {
    const cfg = parse('new=0.5');
    expect(cfg.enabled).toBe(true);
    expect(cfg.newRatio).toBe(0.5);
  });

  test('new:200% → invalid, ignored, reuse stays off', () => {
    const cfg = parse('new:200%');
    expect(cfg.enabled).toBe(false);
    expect(cfg.newRatio).toBe(1.0);
  });

  test('from=path.md → reuse on, fromPath set', () => {
    const cfg = parse('from=path/to/plan.md');
    expect(cfg.enabled).toBe(true);
    expect(cfg.fromPath).toBe('path/to/plan.md');
  });

  test('style=normal,curious → styles set, reuse stays off', () => {
    const cfg = parse('style=normal,curious');
    expect(cfg.enabled).toBe(false);
    expect(cfg.styles).toEqual(['normal', 'curious']);
  });

  test('style=normal,bogus → only valid kept', () => {
    const cfg = parse('style=normal,bogus');
    expect(cfg.styles).toEqual(['normal']);
  });

  test('subpages=both', () => {
    const cfg = parse('subpages=both');
    expect(cfg.subpages).toBe('both');
  });

  test('subpages=invalid → ignored', () => {
    const cfg = parse('subpages=garbage');
    expect(cfg.subpages).toBeUndefined();
  });

  test.each([
    ['pick_by=priority', 'priority'],
    ['pick_by=random', 'random'],
    ['pick_by=index', 'index'],
    ['pickby=random', 'random'],
    ['pick-by=index', 'index'],
  ])('%s → pickBy=%s', (raw, expected) => {
    const cfg = parse(raw);
    expect(cfg.pickBy).toBe(expected);
  });

  test('pick_by=garbage → ignored', () => {
    const cfg = parse('pick_by=garbage');
    expect(cfg.pickBy).toBeUndefined();
  });

  test('priority=critical,high → priorities set', () => {
    const cfg = parse('priority=critical,high');
    expect(cfg.priorities).toEqual(['critical', 'high']);
  });

  test('priority=critical,bogus → only valid kept', () => {
    const cfg = parse('priority=critical,bogus,high');
    expect(cfg.priorities).toEqual(['critical', 'high']);
  });

  test('priority is case-insensitive', () => {
    const cfg = parse('priority=CRITICAL,High');
    expect(cfg.priorities).toEqual(['critical', 'high']);
  });

  test('priority alone does NOT enable reuse', () => {
    const cfg = parse('priority=high');
    expect(cfg.enabled).toBe(false);
    expect(cfg.priorities).toEqual(['high']);
  });

  test('combined spec parses every key', () => {
    const cfg = parse('new:25%;style=normal;pick_by=random;subpages=none;from=foo.md');
    expect(cfg).toEqual({
      enabled: true,
      newRatio: 0.25,
      styles: ['normal'],
      pickBy: 'random',
      subpages: 'none',
      fromPath: 'foo.md',
    });
  });

  test('trailing semicolon and whitespace tolerated', () => {
    const cfg = parse(' new : 25% ; pick_by = random ; ');
    expect(cfg.enabled).toBe(true);
    expect(cfg.newRatio).toBe(0.25);
    expect(cfg.pickBy).toBe('random');
  });
});

describe('ExploreCommand picking algorithm (via dry-run execute)', () => {
  function buildPlan(): Plan {
    const plan = new Plan('Demo');
    plan.url = '/demo';
    const tests = [
      new Test('A normal task', 'normal', 'ok', '/demo'),
      new Test('B critical task', 'critical', 'ok', '/demo'),
      new Test('C important task', 'important', 'ok', '/demo'),
      new Test('D high task', 'high', 'ok', '/demo'),
      new Test('E low task', 'low', 'ok', '/demo'),
      new Test('F important task', 'important', 'ok', '/demo'),
      new Test('G critical task', 'critical', 'ok', '/demo'),
    ];
    for (const t of tests) plan.addTest(t);
    return plan;
  }

  function setupCommand(plan: Plan, _configure: string, maxTests: number) {
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/demo' }) }),
      generatePlanFilename: () => 'demo.md',
      loadPlans: () => [plan],
      agentPlanner: () => ({ registerPlanInSession: () => {}, collectSubPageCandidates: () => [], pickNextSubPage: async () => null }),
      setCurrentPlan: () => {},
      visit: async () => {},
      savePlans: () => null,
      printSessionAnalysis: async () => {},
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      plan: async () => undefined,
      getCurrentPlan: () => undefined,
      lastPlanError: null,
    } as unknown as ExplorBot;

    const cmd = new ExploreCommand(explorBot);
    cmd.maxTests = maxTests;
    cmd.dryRun = true;
    return cmd;
  }

  function executedTests(plan: Plan): Test[] {
    return plan.tests.filter((t) => t.startTime != null).sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0));
  }

  test('pick_by=priority — criticals first, then important', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;pick_by=priority', 4);
    await cmd.execute('--configure "new:0%;pick_by=priority" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(4);
    expect(ran.map((t) => t.priority)).toEqual(['critical', 'critical', 'important', 'important']);
  });

  test('pick_by=index — file order preserved', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;pick_by=index', 4);
    await cmd.execute('--configure "new:0%;pick_by=index" --dry-run');
    const ran = executedTests(plan);
    expect(ran.map((t) => t.scenario)).toEqual(['A normal task', 'B critical task', 'C important task', 'D high task']);
  });

  test('pick_by=random — picks 4 distinct, may include any priority', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;pick_by=random', 4);
    await cmd.execute('--configure "new:0%;pick_by=random" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(4);
    expect(new Set(ran).size).toBe(4);
  });

  test('budget split — new:50% with max-tests 4 picks 2 old', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:50%;pick_by=priority', 4);
    await cmd.execute('--configure "new:50%;pick_by=priority" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(2);
    expect(ran.map((t) => t.priority)).toEqual(['critical', 'critical']);
  });

  test('style filter narrows pool — only normal-style tests considered', async () => {
    const plan = buildPlan();
    for (const t of plan.tests) {
      if (t.priority === 'critical') t.style = 'curious';
      else t.style = 'normal';
    }
    const cmd = setupCommand(plan, 'new:0%;style=normal;pick_by=priority', 5);
    await cmd.execute('--configure "new:0%;style=normal;pick_by=priority" --dry-run');
    const ran = executedTests(plan);
    expect(ran.every((t) => t.style === 'normal')).toBe(true);
    expect(ran.some((t) => t.priority === 'critical')).toBe(false);
  });

  test('disabled tests do not run (un-picked stay enabled=false)', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;pick_by=priority', 2);
    await cmd.execute('--configure "new:0%;pick_by=priority" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(2);
    const notRun = plan.tests.filter((t) => t.startTime == null);
    expect(notRun.every((t) => t.enabled === false)).toBe(true);
  });

  test('priority filter restricts old picks to allowed priorities', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;priority=critical,high', 5);
    await cmd.execute('--configure "new:0%;priority=critical,high" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(3); // 2 critical + 1 high in pool
    expect(ran.every((t) => ['critical', 'high'].includes(t.priority))).toBe(true);
  });

  test('priority filter + pick_by=random — only matching priorities run', async () => {
    const plan = buildPlan();
    const cmd = setupCommand(plan, 'new:0%;priority=high,critical;pick_by=random', 3);
    await cmd.execute('--configure "new:0%;priority=high,critical;pick_by=random" --dry-run');
    const ran = executedTests(plan);
    expect(ran.length).toBe(3);
    expect(ran.every((t) => ['critical', 'high'].includes(t.priority))).toBe(true);
  });
});

describe('ExploreCommand error page guard', () => {
  test('does not plan or run tests when current page is an error page', async () => {
    let planCalled = 0;
    let testerCalled = 0;
    let saveCalled = 0;
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({
        isPageBlocked: () => false,
        getBlockedPages: () => [],
        getCurrentState: () => ({
          url: '/missing',
          fullUrl: 'https://example.com/missing',
          title: 'Application',
          httpStatus: 404,
          html: '<html><body>Short response</body></html>',
        }),
      }),
      plan: async () => {
        planCalled++;
      },
      agentTester: () => ({
        test: async () => {
          testerCalled++;
        },
      }),
      getCurrentPlan: () => undefined,
      savePlans: () => {
        saveCalled++;
        return null;
      },
      printSessionAnalysis: async () => {},
      agentHistorian: () => ({ getSavedFiles: () => [] }),
    } as unknown as ExplorBot;

    const cmd = new ExploreCommand(explorBot);
    await cmd.execute('--max-tests 1');

    expect(planCalled).toBe(0);
    expect(testerCalled).toBe(0);
    expect(saveCalled).toBe(0);
  });
});

describe('ExploreCommand URL argument', () => {
  test.each([
    ['/login checkout', ['/login']],
    ['https://example.com/login', ['https://example.com/login']],
    ['checkout flow', []],
  ])('%p visits %p before exploring', async (args, expected) => {
    const visited: string[] = [];
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      visit: async (url: string) => {
        visited.push(url);
      },
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/login', title: 'Application', httpStatus: 404 }) }),
      printSessionAnalysis: async () => {},
    } as unknown as ExplorBot;

    await new ExploreCommand(explorBot).execute(args);

    expect(visited).toEqual(expected);
  });
});

describe('ExploreCommand reporting survives a failed return to the main page', () => {
  test('final visit failure does not suppress savePlans or session analysis', async () => {
    const fakePlan = new Plan('Live');
    fakePlan.url = '/live/plan';
    fakePlan.addTest(new Test('seed loaded', 'critical', 'ok', '/live/plan'));

    let savePlansCalled = false;
    let analysisCalled = false;
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/live' }) }),
      generatePlanFilename: () => 'live.md',
      loadPlans: () => [fakePlan],
      agentPlanner: () => ({ registerPlanInSession: () => {}, collectSubPageCandidates: () => [], pickNextSubPage: async () => null }),
      setCurrentPlan: () => {},
      agentTester: () => ({ test: async () => {} }),
      visit: async (url: string) => {
        if (url === '/live') throw new Error('Navigation to /live failed: redirected to /live/new and could not resolve');
      },
      savePlans: () => {
        savePlansCalled = true;
        return null;
      },
      printSessionAnalysis: async () => {
        analysisCalled = true;
      },
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      plan: async () => undefined,
      getCurrentPlan: () => fakePlan,
      lastPlanError: null,
    } as unknown as ExplorBot;

    const cmd = new ExploreCommand(explorBot);
    cmd.maxTests = 1;
    await cmd.execute('--configure "new:0%"');

    expect(savePlansCalled).toBe(true);
    expect(analysisCalled).toBe(true);
  });
});

describe('ExploreCommand priority filter applies to NEW tests too', () => {
  test('new tests with disallowed priorities get disabled and do not run', async () => {
    const fakePlan = new Plan('Live');
    fakePlan.url = '/live';
    fakePlan.addTest(new Test('seed loaded', 'normal', 'ok', '/live'));

    let planCalled = 0;
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/live' }) }),
      generatePlanFilename: () => 'live.md',
      loadPlans: () => [fakePlan],
      agentPlanner: () => ({ registerPlanInSession: () => {}, collectSubPageCandidates: () => [], pickNextSubPage: async () => null }),
      setCurrentPlan: () => {},
      visit: async () => {},
      savePlans: () => null,
      printSessionAnalysis: async () => {},
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      // Simulated planner: appends 4 mixed-priority new tests on first call
      plan: async () => {
        planCalled++;
        if (planCalled === 1) {
          fakePlan.addTest(new Test('new low scenario', 'low', 'ok', '/live'));
          fakePlan.addTest(new Test('new critical scenario', 'critical', 'ok', '/live'));
          fakePlan.addTest(new Test('new normal scenario', 'normal', 'ok', '/live'));
          fakePlan.addTest(new Test('new high scenario', 'high', 'ok', '/live'));
        }
      },
      getCurrentPlan: () => fakePlan,
      lastPlanError: null,
    } as unknown as ExplorBot;

    const cmd = new ExploreCommand(explorBot);
    cmd.maxTests = 5;
    cmd.dryRun = true;
    await cmd.execute('--configure "new:80%;priority=critical,high" --dry-run');

    const ran = fakePlan.tests.filter((t) => t.startTime != null);
    expect(ran.every((t) => ['critical', 'high'].includes(t.priority))).toBe(true);
    expect(ran.some((t) => t.scenario === 'new critical scenario')).toBe(true);
    expect(ran.some((t) => t.scenario === 'new high scenario')).toBe(true);
    const skippedNew = fakePlan.tests.filter((t) => t.scenario.startsWith('new ') && t.startTime == null);
    expect(skippedNew.every((t) => t.enabled === false)).toBe(true);
    expect(skippedNew.map((t) => t.priority).sort()).toEqual(['low', 'normal']);
  });
});

describe('ExploreCommand max duration', () => {
  function setupCountingBot() {
    const counters = { plan: 0, test: 0, savePlans: 0, analysis: 0 };
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/live' }) }),
      generatePlanFilename: () => 'live.md',
      loadPlans: () => [],
      agentPlanner: () => ({ registerPlanInSession: () => {}, collectSubPageCandidates: () => [], pickNextSubPage: async () => null }),
      setCurrentPlan: () => {},
      plan: async () => {
        counters.plan++;
      },
      agentTester: () => ({
        test: async () => {
          counters.test++;
        },
      }),
      visit: async () => {},
      savePlans: () => {
        counters.savePlans++;
        return null;
      },
      printSessionAnalysis: async () => {
        counters.analysis++;
      },
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      getCurrentPlan: () => undefined,
      lastPlanError: null,
    } as unknown as ExplorBot;
    return { explorBot, counters };
  }

  test('--max-duration 0 closes every gate but still runs the normal end path', async () => {
    const { explorBot, counters } = setupCountingBot();
    const cmd = new ExploreCommand(explorBot);
    await cmd.execute('--max-duration 0');

    expect(counters.plan).toBe(0);
    expect(counters.test).toBe(0);
    expect(counters.savePlans).toBe(1);
    expect(counters.analysis).toBe(1);
  });

  test('a pre-injected past deadline prevents test execution', async () => {
    const { explorBot, counters } = setupCountingBot();
    const cmd = new ExploreCommand(explorBot);
    cmd.hardDeadlineAt = Date.now() - 1;
    await cmd.execute('');

    expect(counters.test).toBe(0);
    expect(counters.analysis).toBe(1);
  });

  test('a far-future deadline does not interfere with the tests cap', async () => {
    const fakePlan = new Plan('Live');
    fakePlan.url = '/live';
    fakePlan.addTest(new Test('seed loaded', 'critical', 'ok', '/live'));

    let testerCalled = 0;
    const explorBot = {
      getConfig: () => ({}),
      getPlansDir: () => '__no_plans__',
      stateManager: () => ({ isPageBlocked: () => false, getBlockedPages: () => [], getCurrentState: () => ({ url: '/live' }) }),
      generatePlanFilename: () => 'live.md',
      loadPlans: () => [fakePlan],
      agentPlanner: () => ({ registerPlanInSession: () => {}, collectSubPageCandidates: () => [], pickNextSubPage: async () => null }),
      setCurrentPlan: () => {},
      agentTester: () => ({
        test: async () => {
          testerCalled++;
        },
      }),
      visit: async () => {},
      savePlans: () => null,
      printSessionAnalysis: async () => {},
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      plan: async () => undefined,
      getCurrentPlan: () => fakePlan,
      lastPlanError: null,
    } as unknown as ExplorBot;

    const cmd = new ExploreCommand(explorBot);
    cmd.maxTests = 1;
    cmd.hardDeadlineAt = Date.now() + 60 * 60_000;
    await cmd.execute('--configure "new:0%"');

    expect(testerCalled).toBe(1);
  });
});

describe('ExploreCommand on a page that stays blocked', () => {
  test('skips the page without a generic retry', async () => {
    const calls: string[] = [];
    const explorBot: any = {
      lastPlanError: null,
      plan: async () => {
        calls.push('plan');
        explorBot.lastPlanError = new PlanningBlockedError('/workspace', 'Sign in', undefined, 'normal');
      },
      visit: async (url: string) => {
        calls.push(`visit ${url}`);
      },
      getCurrentPlan: () => new Plan('Workspace'),
    };
    const cmd = new ExploreCommand(explorBot as ExplorBot);
    await (cmd as any).planWithRetry(undefined, { fresh: true, style: 'normal' }, '/workspace');
    expect(calls).toEqual(['plan']);
  });
});

describe('ExploreCommand on a test that cannot start', () => {
  function setupBot(captainFixes: boolean) {
    const calls: string[] = [];
    let fixed = false;
    const explorBot: any = {
      agentCaptain: () => ({
        resolveBlocker: async (err: unknown, resolved: () => boolean) => {
          calls.push(`captain ${(err as Error).name}`);
          fixed = captainFixes;
          return resolved();
        },
      }),
      agentNavigator: () => ({ isOn: () => fixed }),
      agentTester: () => ({
        test: async (test: Test) => {
          calls.push('test');
          if (!fixed) throw new TestStartBlockedError(test.scenario, '/workspace', '/login');
          test.start();
          test.finish(TestResult.PASSED);
        },
      }),
    };
    return { cmd: new ExploreCommand(explorBot as ExplorBot), calls };
  }

  test('runs the test again after Captain resolves what kept it from starting', async () => {
    const { cmd, calls } = setupBot(true);
    const test = new Test('Open a workspace project', 'high', [], '/workspace');
    await (cmd as any).runOneTest(test);
    expect(calls).toEqual(['test', 'captain TestStartBlockedError', 'test']);
    expect(test.isSuccessful).toBe(true);
  });

  test('skips the test when Captain cannot get it started', async () => {
    const { cmd, calls } = setupBot(false);
    const test = new Test('Open a workspace project', 'high', [], '/workspace');
    await (cmd as any).runOneTest(test);
    expect(calls).toEqual(['test', 'captain TestStartBlockedError']);
    expect(test.isSkipped).toBe(true);
  });
});

describe('ExploreCommand preferred pages', () => {
  test('splitPatterns trims, drops empties and dedupes', () => {
    expect(splitPatterns(' **/launch, /settings/* ,,**/launch')).toEqual(['**/launch', '/settings/*']);
    expect(splitPatterns(undefined)).toEqual([]);
  });

  function setup(opts: { reached: boolean; covered?: boolean; pick?: boolean; plansDir?: string; candidates?: { url: string; visitCount: number; depth: number }[] }) {
    const visits: string[] = [];
    const reachedPatterns: string[] = [];
    const picks: unknown[] = [];
    const plan = new Plan('Demo');
    plan.url = '/';
    plan.addTest(new Test('Open something', 'normal', 'ok', '/'));
    const explorBot = {
      stateManager: () => ({
        isPageBlocked: () => false,
        getBlockedPages: () => [],
        getCurrentState: () => ({ url: '/' }),
        getAllVisitedUrls: () => new Set(opts.covered ? ['runs/8f2c1e/launch'] : []),
      }),
      getConfig: () => ({}),
      getPlansDir: () => opts.plansDir || '__no_plans__',
      generatePlanFilename: () => 'demo.md',
      agentPlanner: () => ({
        collectSubPageCandidates: () => opts.candidates || [],
        pickNextSubPage: async (candidates: { url: string }[]) => {
          picks.push(candidates);
          return opts.pick ? { url: candidates[0].url, reason: 'picked' } : null;
        },
        findSimilarPlan: () => (opts.covered ? {} : null),
        registerPlanInSession: () => {},
      }),
      agentNavigator: () => ({
        reach: async (pattern: string) => {
          reachedPatterns.push(pattern);
          return { reached: opts.reached, url: '/runs/8f2c1e/launch' };
        },
      }),
      setCurrentPlan: () => {},
      visit: async (url: string) => {
        visits.push(url);
      },
      savePlans: () => null,
      printSessionAnalysis: async () => {},
      agentHistorian: () => ({ getSavedFiles: () => [] }),
      plan: async () => undefined,
      getCurrentPlan: () => plan,
      lastPlanError: null,
    } as unknown as ExplorBot;
    const cmd = new ExploreCommand(explorBot);
    cmd.dryRun = true;
    cmd.prefer = ['**/launch'];
    return { cmd, visits, reachedPatterns, picks };
  }

  test('navigates to a preferred page and explores it before sub-page discovery', async () => {
    const { cmd, visits, reachedPatterns, picks } = setup({ reached: true });

    await cmd.execute('');

    expect(reachedPatterns).toEqual(['**/launch']);
    expect(visits).toContain('/runs/8f2c1e/launch');
    expect(picks).toEqual([]);
  });

  test('does not navigate to a preferred page that already has a plan', async () => {
    const { cmd, visits, reachedPatterns } = setup({ reached: true, covered: true });

    await cmd.execute('');

    expect(reachedPatterns).toEqual([]);
    expect(visits).toEqual([]);
  });

  test('explores a visited page matching a preferred pattern without asking the planner to pick', async () => {
    const { cmd, visits, picks } = setup({
      reached: false,
      candidates: [
        { url: '/other', visitCount: 5, depth: 1 },
        { url: '/runs/8f2c1e/launch', visitCount: 1, depth: 1 },
      ],
    });

    await cmd.execute('');

    expect(visits).toContain('/runs/8f2c1e/launch');
    expect(visits).not.toContain('/other');
    expect(picks).toHaveLength(1);
    expect(picks[0]).toEqual([{ url: '/other', visitCount: 5, depth: 1 }]);
  });

  test('leaves candidates deeper than --max-depth alone', async () => {
    const candidates = [{ url: '/a/b/c/d', visitCount: 9, depth: 4 }];
    const shallow = setup({ reached: false, pick: true, candidates });
    await shallow.cmd.execute('');
    expect(shallow.visits).toEqual([]);

    const deeper = setup({ reached: false, pick: true, candidates });
    await deeper.cmd.execute('--max-depth 4');
    expect(deeper.visits).toContain('/a/b/c/d');
  });

  test('collects candidates from every explored plan, with the depth of the plan page', () => {
    const mainPlan = new Plan('Main');
    mainPlan.url = '/';
    const subPlan = new Plan('Sub');
    subPlan.url = '/sub';
    const { cmd } = setup({ reached: false });
    (cmd as any).completedPlans.push(mainPlan, subPlan);
    (cmd as any).pageDepths.set('sub', 2);
    (cmd as any).pageLinks.push({ url: '/sub/launch', title: 'Launch', depth: 2 });
    const calls: unknown[] = [];
    const planner = {
      collectSubPageCandidates: (plan: Plan, url: string, opts: unknown) => {
        calls.push({ plan: plan.url, url, opts });
        return plan === subPlan ? [{ url: '/sub/deep', visitCount: 1, depth: 3 }] : [];
      },
    };

    const candidates = (cmd as any).collectSubPageCandidates(planner, mainPlan, '/');

    expect(candidates).toEqual([{ url: '/sub/deep', visitCount: 1, depth: 3 }]);
    expect(calls[1]).toEqual({
      plan: '/sub',
      url: '/',
      opts: { prefer: ['**/launch'], links: [{ url: '/sub/launch', title: 'Launch', depth: 2 }], depth: 2 },
    });
  });

  test('remembers same-site links of a page with the depth of that page', () => {
    const explorBot = {
      getConfig: () => ({ playwright: { url: 'https://app.test' } }),
      stateManager: () => ({
        getCurrentState: () => ({
          url: '/sub',
          links: [
            { title: 'Launch', url: '/sub/launch' },
            { title: 'Off-site', url: 'https://other.test/x' },
            { title: 'Query', url: 'https://app.test/sub?tab=2' },
            { title: 'Duplicate', url: '/sub/launch' },
          ],
        }),
      }),
    } as unknown as ExplorBot;
    const cmd = new ExploreCommand(explorBot);
    (cmd as any).pageDepths.set('sub', 2);

    (cmd as any).rememberLinks('/sub');

    expect((cmd as any).pageLinks).toEqual([
      { url: '/sub/launch', title: 'Launch', depth: 2 },
      { url: '/sub?tab=2', title: 'Query', depth: 2 },
    ]);
  });

  test('reads --prefer from the command line', async () => {
    const { cmd } = setup({ reached: false });

    await cmd.execute('--prefer "**/launch,/settings/*"');

    expect(cmd.prefer).toEqual(['**/launch', '/settings/*']);
  });

  test('adds deep pages from the saved plans after the explicit ones, except a pattern the start page matches', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'plans-'));
    const file = (url: string) => ['<!-- suite -->', '# P', '', '<!-- test -->', '# t', '', '## Requirements', '', url, '', '## Steps', '* click', '', '## Expected', '* ok', ''].join('\n');
    writeFileSync(join(dir, 'launch.md'), file('/projects/demo/launch/e9c595f1'));
    writeFileSync(join(dir, 'root.md'), file('/'));
    const { cmd, reachedPatterns } = setup({ reached: false, plansDir: dir });

    await cmd.execute('--prefer "**/launch"');

    expect(cmd.prefer).toEqual(['**/launch', '/projects/demo/launch/*']);
    expect(reachedPatterns).toEqual(['**/launch', '/projects/demo/launch/*']);
    rmSync(dir, { recursive: true, force: true });
  });
});
