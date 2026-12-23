import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureGitignored } from '../../src/utils/gitignore.ts';

describe('ensureGitignored', () => {
  test('creates the .gitignore of the repository with the entries as given', () => {
    const repo = repoDir();
    mkdirSync(join(repo, 'project'));

    expect(ensureGitignored(join(repo, 'project'), ['output/', '.env'])).toEqual(['output/', '.env']);
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('output/\n.env\n');
  });

  test('appends what is missing and keeps the rest of the file', () => {
    const repo = repoDir();
    writeFileSync(join(repo, '.gitignore'), 'node_modules', 'utf8');

    expect(ensureGitignored(repo, ['output/', 'knowledge/'])).toEqual(['output/', 'knowledge/']);
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('node_modules\noutput/\nknowledge/\n');
    expect(ensureGitignored(repo, ['output/'])).toEqual([]);
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('node_modules\noutput/\nknowledge/\n');
  });

  test('accepts a folder however the file already writes it', () => {
    const repo = repoDir();
    writeFileSync(join(repo, '.gitignore'), '/output\n', 'utf8');

    expect(ensureGitignored(repo, ['output/'])).toEqual([]);
    expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toBe('/output\n');
  });

  test('writes nothing outside a repository', () => {
    const outside = mkdtempSync(join(tmpdir(), 'no-repo-'));

    expect(ensureGitignored(outside, ['output/'])).toEqual([]);
    expect(existsSync(join(outside, '.gitignore'))).toBe(false);
  });
});

function repoDir(): string {
  const repo = mkdtempSync(join(tmpdir(), 'repo-'));
  mkdirSync(join(repo, '.git'));
  return repo;
}
