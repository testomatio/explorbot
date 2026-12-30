import { describe, expect, it } from 'bun:test';
import { WithPagination } from '../../src/ai/researcher/pagination.ts';
import { ResearchResult } from '../../src/ai/researcher/research-result.ts';
import { restoreScroll, scrollToFarEnd } from '../../src/utils/pagination.ts';

const RESEARCH = `## Menu

> Container: '.toolbar'

| Element | ARIA | CSS | eidx |
| Filter | button "Filter" | .filter-btn | 3 |

## Data: Suites List

> Container: '.suites-list-content'

Suite items, 13 items.
`;

class Base {
  explorer: any;
}

const agentWith = (measures: Record<string, any>, afterScrollRows: number) => {
  const Agent = WithPagination(Base as any);
  const agent = new Agent() as any;
  const scrolled: string[] = [];
  const restores: any[] = [];
  let captures = 0;

  agent.explorer = {
    withPage: async (fn: any) =>
      fn({
        url: () => 'http://localhost/suites',
        evaluate: async (fn: any, arg: any) => {
          if (fn === restoreScroll) return restores.push(arg);
          if (fn === scrollToFarEnd) return scrolled.push(arg);
          const measure = measures[arg];
          if (!measure) return null;
          if (scrolled.includes(arg)) return { ...measure, css: arg, list: arg, items: afterScrollRows };
          return { ...measure, css: arg, list: arg };
        },
      }),
    capture: async () => captures++,
  };

  return { agent, scrolled, restores, captures: () => captures };
};

const scrollable = { hasPagingControls: false, isFeed: false, scrolls: true, items: 20, offsets: [{ left: 0, top: 0 }] };

describe('detectPagination', () => {
  it('records infinite when scrolling adds rows', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent } = agentWith({ '.suites-list-content': scrollable }, 40);

    await agent.detectPagination(result);

    expect(result.text).toContain('Pagination: infinite');
  });

  it('keeps the container readable after recording', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent } = agentWith({ '.suites-list-content': scrollable }, 40);

    await agent.detectPagination(result);

    expect(result.text).toContain("> Container: '.suites-list-content'");
  });

  it('records nothing when scrolling adds no rows', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent } = agentWith({ '.suites-list-content': scrollable }, 20);

    await agent.detectPagination(result);

    expect(result.text).not.toContain('Pagination:');
  });

  it('does not probe a section that cannot scroll', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent, scrolled } = agentWith({ '.suites-list-content': { ...scrollable, scrolls: false, items: 5 } }, 99);

    await agent.detectPagination(result);

    expect(scrolled).toEqual([]);
    expect(result.text).not.toContain('Pagination:');
  });

  it('restores every scroll offset after probing', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const offsets = [
      { left: 0, top: 120 },
      { left: 0, top: 300 },
    ];
    const { agent, restores } = agentWith({ '.suites-list-content': { ...scrollable, offsets } }, 40);

    await agent.detectPagination(result);

    expect(restores).toHaveLength(1);
    expect(restores[0]).toMatchObject({ list: '.suites-list-content', offsets });
  });

  it('refreshes the page state only when rows were added', async () => {
    const grown = agentWith({ '.suites-list-content': scrollable }, 40);
    const same = agentWith({ '.suites-list-content': scrollable }, 20);

    await Promise.all([grown, same].map(({ agent }) => agent.detectPagination(new ResearchResult(RESEARCH, '/suites'))));

    expect(grown.captures()).toBe(1);
    expect(same.captures()).toBe(0);
  });

  it('records nothing when the page cannot be measured', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent } = agentWith({ '.suites-list-content': scrollable }, 40);
    agent.explorer.withPage = async () => {
      throw new Error('page.evaluate is not a function');
    };

    await agent.detectPagination(result);

    expect(result.text).not.toContain('Pagination:');
  });

  it('records controls from paging markers without scrolling', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent, scrolled } = agentWith({ '.suites-list-content': { ...scrollable, hasPagingControls: true } }, 99);

    await agent.detectPagination(result);

    expect(result.text).toContain('Pagination: controls');
    expect(scrolled).toEqual([]);
  });

  it('records infinite for a feed without scrolling', async () => {
    const result = new ResearchResult(RESEARCH, '/suites');
    const { agent, scrolled } = agentWith({ '.suites-list-content': { ...scrollable, isFeed: true } }, 99);

    await agent.detectPagination(result);

    expect(result.text).toContain('Pagination: infinite');
    expect(scrolled).toEqual([]);
  });

  it('leaves an already recorded strategy alone', async () => {
    const recorded = RESEARCH.replace("> Container: '.suites-list-content'", "> Container: '.suites-list-content'\n> Pagination: controls");
    const result = new ResearchResult(recorded, '/suites');
    const { agent, scrolled } = agentWith({ '.suites-list-content': scrollable }, 40);

    await agent.detectPagination(result);

    expect(result.text).toContain('Pagination: controls');
    expect(result.text).not.toContain('Pagination: infinite');
    expect(scrolled).toEqual([]);
  });
});
