import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScoutTools } from '../../src/ai/scout/tools.ts';

describe('scout tools', () => {
  let root: string;
  let wiki: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scout-tools-'));
    wiki = join(root, 'wiki');
    mkdirSync(join(wiki, 'pages'), { recursive: true });
    writeFileSync(join(wiki, 'invite.md'), 'User can invite teammates');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('searches the folder itself, whatever files it holds', async () => {
    writeFileSync(join(wiki, 'broken.md'), '---\ntitle: Invites: the rules\n---\nAn invite expires');
    writeFileSync(join(wiki, 'pages/versioned.md'), '---\nversion: 2.1\nurl: https://docs.example.com/a\n---\nAn invite expires');
    writeFileSync(join(wiki, 'pages/rules.txt'), 'An invite expires');
    for (let i = 0; i < 600; i++) writeFileSync(join(wiki, 'pages', `page${i}.md`), `invite rule ${i}`);

    const { tools } = await createScoutTools([wiki]);

    const all = await tools.bash.execute({ command: 'rg -l invite | wc -l' });
    expect(Number(all.stdout)).toBe(604);
    const added = join(wiki, 'later.md');
    writeFileSync(added, 'added after the tools were created');
    const later = await tools.bash.execute({ command: `rg -l "added after" ${wiki}` });
    expect(later.stdout.trim()).toBe(added);
  });

  it('searches several folders, also when one is inside another', async () => {
    const docs = join(root, 'docs');
    mkdirSync(docs);
    writeFileSync(join(docs, 'billing.md'), 'User can pay');

    const { tools } = await createScoutTools([join(wiki, 'pages'), wiki, docs]);

    const found = await tools.bash.execute({ command: `rg -l "User can" ${wiki} ${docs}` });
    expect(found.stdout.trim().split('\n').sort()).toEqual([join(docs, 'billing.md'), join(wiki, 'invite.md')]);
  });

  it('reads files by the paths a search returns', async () => {
    const { tools } = await createScoutTools([wiki]);

    for (const path of ['invite.md', './invite.md', join(wiki, 'invite.md')]) {
      const output = await tools.readFile.execute({ path });
      expect(output.success).toBe(true);
      expect(output.content).toContain('invite teammates');
    }
  });

  it('reaches nothing outside the folder and changes nothing in it', async () => {
    const secret = join(root, 'secret.md');
    writeFileSync(secret, 'top secret');
    symlinkSync(secret, join(wiki, 'link.md'));

    const { tools } = await createScoutTools([wiki]);

    for (const path of [secret, '../secret.md', 'link.md']) {
      expect((await tools.readFile.execute({ path })).success).toBe(false);
      expect((await tools.bash.execute({ command: `cat ${path}` })).stdout).not.toContain('top secret');
    }
    await tools.bash.execute({ command: 'echo changed > invite.md; rm -rf pages' });
    expect(readFileSync(join(wiki, 'invite.md'), 'utf8')).toBe('User can invite teammates');
  });

  it('accepts a text digest only after bash or readFile ran, and clamps it', async () => {
    const { tools, getResult, finishFromText } = await createScoutTools([wiki]);

    finishFromText('made up digest');
    expect(getResult()).toBe('');

    await tools.readFile.execute({ path: 'missing.md' });
    finishFromText('made up digest');
    expect(getResult()).toBe('');

    await tools.readFile.execute({ path: 'invite.md' });
    finishFromText('x'.repeat(10000));
    expect(getResult()).toHaveLength(6000);
  });
});
