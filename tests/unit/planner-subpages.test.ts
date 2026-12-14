import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Planner } from '../../src/ai/planner.ts';
import { plannedPagePatterns } from '../../src/ai/planner/subpages.ts';
import { Plan, Test } from '../../src/test-plan.ts';

function planFile(url: string): string {
  return ['<!-- suite -->', '# Plan', '', '<!-- test -->', '# Do something', '', '## Requirements', '', url, '', '## Steps', '* click', '', '## Expected', '* done', ''].join('\n');
}

describe('plannedPagePatterns', () => {
  it('turns pages with dynamic ids from the saved plans into patterns, one per family', () => {
    const dir = mkdtempSync(join(tmpdir(), 'plans-'));
    writeFileSync(join(dir, 'launch.md'), planFile('/projects/demo/launch/e9c595f1'));
    writeFileSync(join(dir, 'launch-other-id.md'), planFile('/projects/demo/launch/01ARZ3NDEKTSV4RRFFQ69G5FAV'));
    writeFileSync(join(dir, 'full-url.md'), planFile('https://app.test/projects/demo/runs/42'));
    writeFileSync(join(dir, 'static.md'), planFile('/projects/demo/runs'));
    writeFileSync(join(dir, 'notes.txt'), 'not a plan');

    expect(plannedPagePatterns(dir).sort()).toEqual(['/projects/demo/launch/*', '/projects/demo/runs/*']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads nothing when no plans were saved yet', () => {
    expect(plannedPagePatterns(join(tmpdir(), 'no-such-plans-dir'))).toEqual([]);
  });
});

function buildPlanner() {
  return Object.assign(Object.create(Planner.prototype), {
    stateManager: { getVisitCount: () => 1 },
    findSimilarPlan: () => null,
  }) as any;
}

function planVisiting(url: string, ...visited: string[]): Plan {
  const plan = new Plan('Plan');
  plan.url = url;
  const test = new Test('do something', 'normal', [], url);
  for (const page of visited) test.states.push({ url: page, title: `Title ${page}`, h1: `H1 ${page}` } as any);
  plan.addTest(test);
  return plan;
}

describe('Planner.collectSubPageCandidates', () => {
  it('adds links given for the plan page as candidates one level deeper', () => {
    const planner = buildPlanner();
    const plan = planVisiting('/runs', '/runs/8f2c1e/launch');

    const candidates = planner.collectSubPageCandidates(plan, '/runs', {
      depth: 1,
      links: [
        { url: '/runs/8f2c1e/launch', title: 'Launch', depth: 1 },
        { url: '/runs/8f2c1e/settings', title: 'Settings', depth: 1 },
        { url: '/other/page', title: 'Outside', depth: 1 },
      ],
    });

    expect(candidates).toEqual([
      { url: '/runs/8f2c1e/launch', title: 'Title /runs/8f2c1e/launch', h1: 'H1 /runs/8f2c1e/launch', visitCount: 1, depth: 2 },
      { url: '/runs/8f2c1e/settings', title: 'Settings', visitCount: 1, depth: 2 },
    ]);
  });

  it('lets a preferred pattern pull in a page outside the plan path', () => {
    const planner = buildPlanner();
    const launch = '/settings/launch';
    const plan = planVisiting('/projects/demo/runs', launch);

    expect(planner.collectSubPageCandidates(plan, '/projects/demo', { prefer: [] })).toEqual([]);
    expect(planner.collectSubPageCandidates(plan, '/projects/demo', { prefer: ['**/launch'] })[0].url).toBe(launch);
  });

  it('skips pages that already have a plan in their family', () => {
    const planner = buildPlanner();
    planner.findSimilarPlan = (url: string) => (url === '/runs/8f2c1e/settings' ? {} : null);
    const plan = planVisiting('/runs', '/runs/8f2c1e/launch', '/runs/8f2c1e/settings');

    expect(planner.collectSubPageCandidates(plan, '/runs').map((c: any) => c.url)).toEqual(['/runs/8f2c1e/launch']);
  });
});
