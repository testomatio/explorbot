import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ApiBot } from '../../boat/api-tester/src/apibot.ts';

const BASE = 'https://api.example.com/v1';

function fakeBot(options: { requirements?: string; focus?: string }, ai: any = {}): any {
  const bot = { agents: {}, config: { ai, api: { baseEndpoint: BASE } }, options };
  return Object.setPrototypeOf(bot, ApiBot.prototype);
}

describe('ApiBot requirements', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'apibot-requirements-'));
    writeFileSync(path.join(dir, 'index.md'), '# Product');
    mkdirSync(path.join(dir, 'pages'));
    writeFileSync(path.join(dir, 'pages', 'shares.md'), 'A shared link expires after 7 days.');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads a folder, or the folder of an index file, once per run', () => {
    for (const requirements of [dir, path.join(dir, 'index.md')]) {
      const bot = fakeBot({ requirements });
      expect(bot.agentScout().corpus.files).toHaveLength(2);
      expect(bot.agentScout()).toBe(bot.agentScout());
    }
  });

  it('has no Scout without requirements or when Scout is disabled', () => {
    expect(fakeBot({}).agentScout()).toBeNull();
    expect(fakeBot({ requirements: dir }, { agents: { scout: { enabled: false } } }).agentScout()).toBeNull();
  });

  it('stops on a missing folder and plans without an empty one', async () => {
    await expect(fakeBot({ requirements: path.join(dir, 'nope') }).collectRequirements('/shares')).rejects.toThrow('Requirements not found');

    const empty = path.join(dir, 'empty');
    mkdirSync(empty);
    expect(await fakeBot({ requirements: empty }).collectRequirements('/shares')).toBe('');
  });

  it('asks Scout about the endpoint and the focus of the run', async () => {
    const queries: any[] = [];
    const scout = {
      collectDocs: async (query: any) => {
        queries.push(query);
        return 'Links expire after 7 days.';
      },
    };
    for (const focus of [undefined, 'link expiry']) {
      const bot = fakeBot({ requirements: dir, focus });
      bot.agents.scout = scout;
      expect(await bot.collectRequirements('/shares')).toBe('Links expire after 7 days.');
    }

    expect(queries[0].url).toBe(`${BASE}/shares`);
    expect(queries[0].feature).toContain('/shares');
    expect(queries[1].feature).toContain('/shares');
    expect(queries[1].feature).toContain('link expiry');
  });

  it('plans without requirements when Scout fails', async () => {
    const bot = fakeBot({ requirements: dir });
    bot.agents.scout = { collectDocs: async () => Promise.reject(new Error('no scanner')) };
    expect(await bot.collectRequirements('/shares')).toBe('');
  });
});
