import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DiffPlanCommand } from '../../src/commands/diff-plan-command.ts';
import { ConfigParser } from '../../src/config.ts';
import { ExplorBot } from '../../src/explorbot.ts';
import { Plan, Test } from '../../src/test-plan.ts';

const digest = `---
base: origin/main
head: abc1234
---
Cards and boards changed on this branch.

## Card title length limit

<!-- target: web -->

### Routes

- /boards/*/cards/*

### Cases

- title of 81 characters → rejected with "Title is too long"

## New board form

<!-- target: web -->

### Routes

- /boards/new

### Cases

- board saved without a color → rejected

## Board export webhook

<!-- target: api -->

### Routes

- POST /api/boards/*/export

## Archive board

<!-- target: web -->

### Cases

- archive confirmed in the dialog → board leaves the list
`;

const apiOnlyDigest = `Only an endpoint changed.

## Board export webhook

<!-- target: api -->

### Routes

- POST /api/boards/*/export
`;

describe('DiffPlanCommand', () => {
  let dir: string;
  let digestPath: string;
  let apiOnlyPath: string;

  beforeAll(() => {
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
    dir = mkdtempSync(path.join(tmpdir(), 'diff-plan-'));
    digestPath = path.join(dir, 'origin-main-abc1234.md');
    writeFileSync(digestPath, digest);
    apiOnlyPath = path.join(dir, 'api-only.md');
    writeFileSync(apiOnlyPath, apiOnlyDigest);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    ConfigParser.cleanupAllTestDirectories();
  });

  it('plans reached routes on their page and the rest from the start page, with a route check', async () => {
    const bot = fakeExplorBot();

    await new DiffPlanCommand(bot as any).execute(`--diff ${digestPath}`);

    expect(bot.planCalls).toHaveLength(2);
    expect(bot.planCalls[0].url).toBe('/boards/7/cards/3');
    expect(bot.started).toBe(true);
    expect(bot.planCalls[0].opts.codeChanges).toContain('Title is too long');
    expect(bot.planCalls[0].opts.codeChanges).toContain('Cards and boards changed on this branch.');
    expect(bot.planCalls[0].opts.targetPages).toBeUndefined();
    expect(bot.planCalls[1].url).toBe('/');
    expect(bot.planCalls[1].opts.codeChanges).toContain('Archive board');
    expect(bot.planCalls[1].opts.targetPages).toContain('/boards/new');
    expect(bot.planCalls[1].opts.targetPages).toContain('board saved without a color');

    expect(bot.saved?.filename).toBe('diff-origin-main-abc1234.md');
    expect(bot.saved?.plans).toHaveLength(2);
    const description = bot.saved?.plans[0].description || '';
    expect(description).toContain('## Changes under review');
    expect(description).toContain('Cards and boards changed on this branch.');
    expect(description).toContain(`Change digest: ${digestPath}`);
    expect(description).not.toContain('Title is too long');
    expect(description).toContain('## Route check');
    expect(description).toContain('reached: /boards/7/cards/3 — 1 tests');
    expect(description).toContain('not reached: redirected to /login — 1 tests start from /');
    expect(description).toContain('no route found — 1 tests start from /');
    expect(description).toContain('not planned: API only');
  });

  it('stops before the browser when the digest has no web changes', async () => {
    const bot = fakeExplorBot();

    await new DiffPlanCommand(bot as any).execute(`--diff ${apiOnlyPath}`);

    expect(bot.started).toBe(false);
    expect(bot.planCalls).toHaveLength(0);
    expect(bot.saved).toBeNull();
  });

  it('stops after --max-pages and lists the rest', async () => {
    const bot = fakeExplorBot();

    await new DiffPlanCommand(bot as any).execute(`--diff ${digestPath} --max-pages 1`);

    const description = bot.saved?.plans[0].description || '';
    expect(description).toContain('not planned: over the limit of 1 pages');
    expect(bot.planCalls[1].opts.targetPages).toBeFalsy();
  });
});

function fakeExplorBot() {
  let current = pageState('/');
  const bot = {
    planCalls: [] as { url: string; opts: any }[],
    saved: null as { plans: Plan[]; filename: string } | null,
    lastSavedPlanPath: null as string | null,
    started: false,
    start: async () => {
      bot.started = true;
    },
    visitInitialState: async () => {},
    getCurrentState: () => current,
    getOptions: () => ({}),
    getConfig: () => ({}),
    getSuite: () => null,
    visit: async (url: string) => {
      current = pageState(url === '/boards/new' ? '/login' : url);
    },
    agentNavigator: () => ({
      reach: async () => {
        current = pageState('/boards/7/cards/3');
        return { reached: true, url: '/boards/7/cards/3' };
      },
    }),
    plan: async (_feature: string | undefined, opts: any) => {
      bot.planCalls.push({ url: current.url, opts });
      const plan = new Plan(current.url);
      plan.addTest(new Test(`Scenario on ${current.url}`, 'normal', ['It works'], current.url));
      return plan;
    },
    savePlans: (plans: Plan[], filename: string) => {
      bot.saved = { plans, filename };
      return null;
    },
    generatePlanFilename: (feature?: string, origin?: any) => ExplorBot.prototype.generatePlanFilename.call({}, feature, origin),
  };
  return bot;
}

function pageState(url: string) {
  return { url, title: 'Card Board', html: '<html><body><h1>Card Board</h1><main>content</main></body></html>', ariaSnapshot: '- heading "Card Board"' };
}
