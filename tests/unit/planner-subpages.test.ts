import { describe, expect, it } from 'bun:test';
import { Planner } from '../../src/ai/planner.ts';
import { Plan, Test } from '../../src/test-plan.ts';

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
