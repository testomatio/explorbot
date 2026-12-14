import { describe, expect, it } from 'bun:test';
import { Navigator } from '../../src/ai/navigator.ts';

function buildNavigator(state: any, overrides: Record<string, any> = {}) {
  return Object.assign(Object.create(Navigator.prototype), {
    stateManager: { getCurrentState: () => state },
    config: { playwright: { url: 'https://app.test' } },
    lastFailureReason: null,
    ...overrides,
  });
}

describe('Navigator.reach', () => {
  it('reports the current page when it already matches the pattern', async () => {
    const visits: string[] = [];
    const navigator = buildNavigator({ url: '/runs/8f2c1e/launch', fullUrl: 'https://app.test/runs/8f2c1e/launch' }, { visit: async (url: string) => visits.push(url) });

    const result = await navigator.reach('**/launch');

    expect(result).toEqual({ reached: true, url: 'https://app.test/runs/8f2c1e/launch' });
    expect(visits).toEqual([]);
  });

  it('follows a link on the page that matches the pattern before asking the model', async () => {
    const visits: string[] = [];
    let current: any = { url: '/runs', links: [{ title: 'Launch', url: '/runs/8f2c1e/launch' }] };
    const navigator = buildNavigator(current, {
      stateManager: { getCurrentState: () => current },
      visit: async (url: string) => {
        visits.push(url);
        current = { url, fullUrl: `https://app.test${url}` };
        return true;
      },
      resolveState: async () => {
        throw new Error('resolveState must not be called');
      },
    });

    const result = await navigator.reach('/runs/*/launch');

    expect(result).toEqual({ reached: true, url: 'https://app.test/runs/8f2c1e/launch' });
    expect(visits).toEqual(['/runs/8f2c1e/launch']);
  });

  it('ignores links to another host and tries at most three direct links', async () => {
    const visits: string[] = [];
    const links = [
      { title: 'A', url: '/launch/1' },
      { title: 'B', url: 'https://other.test/launch/2' },
      { title: 'C', url: '/launch/3' },
      { title: 'D', url: '/launch/4' },
      { title: 'E', url: '/launch/5' },
    ];
    const navigator = buildNavigator(
      { url: '/', links },
      {
        visit: async (url: string) => {
          visits.push(url);
          return false;
        },
        explorer: { action: () => ({ actionResult: { url: '/' } }) },
        resolveState: async () => false,
      }
    );

    const result = await navigator.reach('/launch/*');

    expect(result.reached).toBe(false);
    expect(visits).toEqual(['/launch/1', '/launch/3', '/launch/4']);
  });

  it('hands the pattern to the model navigation when no link leads there', async () => {
    const calls: any[] = [];
    let current: any = { url: '/runs', links: [] };
    const navigator = buildNavigator(current, {
      stateManager: { getCurrentState: () => current },
      visit: async () => {
        throw new Error('visit must not be called');
      },
      explorer: { action: () => ({ actionResult: { url: '/runs' } }) },
      resolveState: async (_message: string, _actionResult: any, opts: any) => {
        calls.push(opts);
        current = { url: '/runs/8f2c1e/launch', fullUrl: 'https://app.test/runs/8f2c1e/launch' };
        return true;
      },
    });

    const result = await navigator.reach('**/launch');

    expect(calls[0]?.expectedUrl).toBe('**/launch');
    expect(result).toEqual({ reached: true, url: 'https://app.test/runs/8f2c1e/launch' });
  });

  it('returns the failure reason when the model navigation does not arrive', async () => {
    const navigator = buildNavigator(
      { url: '/runs', links: [] },
      {
        explorer: { action: () => ({ actionResult: { url: '/runs' } }) },
        resolveState: async () => false,
      }
    );
    navigator.lastFailureReason = 'no knowledge is set for /runs';

    const result = await navigator.reach('**/launch');

    expect(result).toEqual({ reached: false, reason: 'no knowledge is set for /runs' });
  });
});
