import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createOpenAI } from '@ai-sdk/openai';
import { LLMock } from '@copilotkit/aimock';
import matter from 'gray-matter';
import { Odysseus } from '../../src/ai/odysseus.ts';
import { Provider } from '../../src/ai/provider.ts';
import { loadScoutCorpus } from '../../src/ai/scout/tools.ts';
import { ConfigParser } from '../../src/config.ts';
import { readDigestSections } from '../../src/utils/change-digest.ts';
import { type ChangeSet, readChangeSet, runGit } from '../../src/utils/git-diff.ts';

const validDigest = `Card titles on the board now have a length limit.

## Card title length limit

<!-- target: web -->

### Routes

- /boards/*/cards/*

Card titles were accepted up to 255 characters; the limit is now 80 (src/limits.ts).`;

function toolCall(id: string, name: string, args: Record<string, any>) {
  return { id, name, arguments: JSON.stringify(args) };
}

function promptText(entry: any): string {
  if (!entry?.body?.messages) return '';
  return entry.body.messages
    .map((message: any) => {
      if (typeof message.content === 'string') return message.content;
      if (Array.isArray(message.content)) return message.content.map((part: any) => part.text || part.output?.value || JSON.stringify(part)).join('\n');
      return '';
    })
    .join('\n');
}

describe('Odysseus with aimock', () => {
  let mock: LLMock;
  let provider: Provider;
  let root: string;
  let changes: ChangeSet;
  let specDir: string;

  beforeAll(async () => {
    mock = new LLMock({ port: 0, logLevel: 'silent' });
    await mock.start();
    const openai = createOpenAI({ baseURL: `${mock.url}/v1`, apiKey: 'test-key', compatibility: 'compatible' });
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
    provider = new Provider({ model: openai.chat('test-model'), config: {} });

    root = mkdtempSync(path.join(tmpdir(), 'odysseus-repo-'));
    git(root, 'init', '-q', '-b', 'main');
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'package.json'), '{"name":"card-board"}\n');
    writeFileSync(path.join(root, 'src', 'limits.ts'), 'export const MAX_CARD_TITLE = 255;\n');
    writeFileSync(path.join(root, 'src', 'routes.ts'), "export const routes = ['/boards/:board/cards/:card'];\n");
    commit(root, 'Initial board app');
    git(root, 'checkout', '-q', '-b', 'feature/card-limit');
    writeFileSync(path.join(root, 'src', 'limits.ts'), 'export const MAX_CARD_TITLE = 80;\n');
    commit(root, 'Limit card titles to 80 characters');
    writeFileSync(path.join(root, '.env'), 'SECRET=untracked\n');
    changes = readChangeSet('main', [root]);

    specDir = mkdtempSync(path.join(tmpdir(), 'odysseus-spec-'));
    writeFileSync(path.join(specDir, 'cards.md'), matter.stringify('A card shows its title and description.', { url: '/boards/*/cards/*' }));
  });

  beforeEach(() => {
    ConfigParser.setupTestConfig();
    mock.clearRequests();
    mock.resetMatchCounts();
    mock.clearFixtures();
  });

  afterAll(async () => {
    await mock.stop();
    rmSync(root, { recursive: true, force: true });
    rmSync(specDir, { recursive: true, force: true });
    ConfigParser.cleanupAllTestDirectories();
  });

  it('prompts with changed files and commit subjects, exposes only the sandbox mounts and saves the digest', async () => {
    mock.on({ sequenceIndex: 0 }, { toolCalls: [toolCall('b1', 'bash', { command: 'ls / && find /repo /diff /spec -type f' })] });
    mock.on({}, { content: validDigest });

    const digest = await new Odysseus(provider, loadScoutCorpus([specDir])).chart(changes);

    expect(digest.markdown).toBe(validDigest);
    const systemPrompt = promptText(mock.getRequests()[0]);
    expect(systemPrompt).toContain('/repo/src/limits.ts');
    expect(systemPrompt).toContain('Limit card titles to 80 characters');
    expect(systemPrompt).toContain('/repo/package.json');
    expect(systemPrompt).toContain('/boards/*/cards/*');
    expect(systemPrompt).toContain('<cases>');
    expect(systemPrompt).toContain('<brevity>');

    const offeredTools = JSON.stringify(mock.getRequests()[0]?.body?.tools);
    expect(offeredTools).toContain('bash');
    expect(offeredTools).toContain('readFile');
    expect(offeredTools).not.toContain('writeFile');

    const listing = promptText(mock.getRequests()[1]);
    expect(listing).toContain('limits.ts.patch');
    expect(listing).toContain('routes.ts');
    expect(listing).toContain('cards.md');
    expect(listing).not.toContain('.env');
    expect(listing).not.toContain('home');

    expect(digest.path).toBeDefined();
    const saved = matter(readFileSync(digest.path!, 'utf8'));
    expect(saved.data).toMatchObject({ base: 'main', head: changes.head });
    expect(path.basename(digest.path!)).toBe(`main-${changes.head}.md`);
  });

  it('reuses the digest of a clean commit without calling the model', async () => {
    mock.on({ sequenceIndex: 0 }, { toolCalls: [toolCall('b1', 'bash', { command: 'ls /diff' })] });
    mock.on({}, { content: validDigest });
    const odysseus = new Odysseus(provider, loadScoutCorpus([]));
    await odysseus.chart(changes);
    mock.clearRequests();

    const digest = await odysseus.chart(changes);

    expect(mock.getRequests()).toHaveLength(0);
    expect(digest.markdown).toBe(validDigest);
  });

  it('sends format problems back once, then degrades the section to web without routes', async () => {
    const dirty = { ...changes, head: 'f00dbab', dirty: true };
    mock.on({ sequenceIndex: 0 }, { toolCalls: [toolCall('b1', 'bash', { command: 'ls /diff' })] });
    mock.on({ sequenceIndex: 1 }, { content: '## Card title length limit\n\nThe limit is now 80.' });
    mock.on({}, { content: '## Card title length limit\n\n<!-- target: visible -->\n\nThe limit is now 80.' });

    const digest = await new Odysseus(provider, loadScoutCorpus([])).chart(dirty);

    expect(mock.getRequests()).toHaveLength(3);
    expect(promptText(mock.getRequests()[2])).toContain('does not match the required format');
    expect(readDigestSections(digest.markdown)).toEqual([expect.objectContaining({ title: 'Card title length limit', target: 'web', routes: [] })]);
    expect(path.basename(digest.path!)).toBe('main-f00dbab-dirty.md');
    expect(existsSync(digest.path!)).toBe(true);
  });

  it('sends a reply without digest sections back to keep reading', async () => {
    const dirty = { ...changes, head: 'c0ffee1', dirty: true };
    mock.on({ sequenceIndex: 0 }, { toolCalls: [toolCall('b1', 'bash', { command: 'ls /diff' })] });
    mock.on({ sequenceIndex: 1 }, { content: 'I have not traced every change yet.' });
    mock.on({}, { content: validDigest });

    const digest = await new Odysseus(provider, loadScoutCorpus([])).chart(dirty);

    expect(mock.getRequests()).toHaveLength(3);
    expect(promptText(mock.getRequests()[2])).toContain('not the change digest');
    expect(digest.markdown).toBe(validDigest);
  });
});

function git(cwd: string, ...args: string[]): string {
  const result = runGit(args, cwd);
  if (!result.ok) throw new Error(`git ${args.join(' ')} failed: ${result.error}`);
  return result.stdout;
}

function commit(cwd: string, subject: string): void {
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=Dev', 'commit', '-q', '-m', subject);
}
