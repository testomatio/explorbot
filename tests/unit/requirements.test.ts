import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigParser } from '../../src/config.ts';
import { ExplorBot } from '../../src/explorbot.ts';

describe('requirements folder', () => {
  let projectDir: string;

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), 'explorbot-requirements-'));
    const configParser = ConfigParser.getInstance();
    (configParser as any).config = { playwright: { browser: 'chromium', url: 'https://example.test' }, ai: { model: 'test' }, dirs: { knowledge: 'knowledge' } };
    (configParser as any).configPath = join(projectDir, 'explorbot.config.js');
  });

  afterEach(() => {
    ConfigParser.resetForTesting();
    rmSync(projectDir, { recursive: true, force: true });
  });

  it('goes to Scout whole and is never parsed as an application spec', () => {
    const sources = join(projectDir, 'wiki/.sources/docs');
    mkdirSync(sources, { recursive: true });
    writeFileSync(join(projectDir, 'wiki/plain.md'), 'Invites expire');
    writeFileSync(join(projectDir, 'wiki/broken.md'), '---\ntitle: Invites: the rules\n---\nInvites expire');
    writeFileSync(join(sources, 'linked.md'), '---\nurl: https://docs.example.com/invites\nversion: 2.1\n---\nInvites expire');
    writeFileSync(join(sources, 'docbot.md'), '---\nformat: explorbot-application-spec\nversion: 99\n---\nInvites expire');

    const bot = createBot(['wiki']);

    expect((bot.agentScout() as any).dirs).toEqual([join(projectDir, 'wiki')]);
    expect((bot.knowledgeTracker() as any).applicationSpecs).toEqual([]);
  });

  it('stops the start when the folder does not exist', async () => {
    const bot = createBot(['missing']);
    const configParser = ConfigParser.getInstance();
    const loadConfig = spyOn(configParser, 'loadConfig').mockResolvedValue(configParser.getConfig());

    await expect(bot.startProviderOnly()).rejects.toThrow('Requirements not found: missing');
    loadConfig.mockRestore();
  });

  function createBot(requirements: string[]): ExplorBot {
    const bot = new ExplorBot({ requirements });
    (bot as any).config = ConfigParser.getInstance().getConfig();
    (bot as any).createAgent = (factory: (deps: any) => unknown) => factory({ ai: {} });
    return bot;
  }
});
