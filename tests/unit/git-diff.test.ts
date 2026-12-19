import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defaultBase, findRepoRoot, isChangeSetEmpty, readChangeSet, readRepoDiff, runGit } from '../../src/utils/git-diff.ts';

describe('git-diff', () => {
  let root: string;
  let origin: string;
  let clone: string;
  let other: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'git-diff-'));
    origin = path.join(root, 'origin');
    git(root, 'init', '-q', '-b', 'main', origin);
    writeFileSync(path.join(origin, 'title.ts'), 'export const MAX_TITLE = 255;\n');
    writeFileSync(path.join(origin, 'legacy.ts'), 'export const legacy = true;\n');
    writeFileSync(path.join(origin, 'old-name.ts'), 'export const named = "stable content that survives the rename";\n');
    writeFileSync(path.join(origin, 'long.ts'), Array.from({ length: 50 }, (_, i) => `export const line${i} = ${i};`).join('\n'));
    commit(origin, 'Initial import');

    clone = path.join(root, 'clone');
    git(root, 'clone', '-q', origin, clone);
    git(clone, 'checkout', '-q', '-b', 'feature/title-limit');
    writeFileSync(path.join(clone, 'title.ts'), 'export const MAX_TITLE = 120;\n');
    git(clone, 'rm', '-q', 'legacy.ts');
    git(clone, 'mv', 'old-name.ts', 'new-name.ts');
    writeFileSync(path.join(clone, 'long.ts'), Array.from({ length: 50 }, (_, i) => `export const line${i} = ${i * 2};`).join('\n'));
    writeFileSync(path.join(clone, 'logo.png'), Buffer.from([0, 1, 2, 3, 0, 255]));
    git(clone, 'add', '.');
    commit(clone, 'Limit project titles to 120 characters', 'Long titles broke the sidebar');

    writeFileSync(path.join(origin, 'landed.ts'), 'export const landed = true;\n');
    commit(origin, 'Change that landed on main after the fork');
    git(clone, 'fetch', '-q', 'origin');

    other = path.join(root, 'other');
    git(root, 'clone', '-q', origin, other);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('compares the branch with its merge base, not with the moved base', () => {
    const diff = readRepoDiff(clone, 'origin/main');
    const paths = diff.files.map((file) => file.path);
    expect(paths).toContain('title.ts');
    expect(paths).not.toContain('landed.ts');
    expect(diff.branch).toBe('feature/title-limit');
    expect(diff.commits).toEqual(['Limit project titles to 120 characters\nLong titles broke the sidebar']);
    expect(diff.head).toBe(git(clone, 'rev-parse', '--short', 'HEAD').trim());
  });

  it('reports renames, deletions with their base content and binary files without a patch', () => {
    const files = readRepoDiff(clone, 'origin/main').files;
    const renamed = files.find((file) => file.status === 'renamed');
    expect(renamed).toMatchObject({ path: 'new-name.ts', oldPath: 'old-name.ts' });

    const deleted = files.find((file) => file.path === 'legacy.ts');
    expect(deleted?.status).toBe('deleted');
    expect(deleted?.baseContent).toBe('export const legacy = true;\n');

    const binary = files.find((file) => file.path === 'logo.png');
    expect(binary?.binary).toBe(true);
    expect(binary?.patch).toBeUndefined();

    const title = files.find((file) => file.path === 'title.ts');
    expect(title).toMatchObject({ status: 'modified', additions: 1, deletions: 1 });
    expect(title?.patch).toContain('+export const MAX_TITLE = 120;');
  });

  it('caps long patches and says where it cut', () => {
    const long = readRepoDiff(clone, 'origin/main', 20).files.find((file) => file.path === 'long.ts');
    const lines = long?.patch?.split('\n') || [];
    expect(lines).toHaveLength(21);
    expect(lines[20]).toContain('patch cut at 20 of');
  });

  it('includes uncommitted changes and marks the tree dirty', () => {
    writeFileSync(path.join(clone, 'title.ts'), 'export const MAX_TITLE = 100;\n');
    try {
      const diff = readRepoDiff(clone, 'origin/main');
      expect(diff.dirty).toBe(true);
      expect(diff.files.find((file) => file.path === 'title.ts')?.patch).toContain('MAX_TITLE = 100');
    } finally {
      git(clone, 'checkout', '-q', '--', 'title.ts');
    }
    expect(readRepoDiff(clone, 'origin/main').dirty).toBe(false);
  });

  it('reads the default base from origin/HEAD', () => {
    expect(defaultBase(clone)).toBe('origin/main');
    expect(readChangeSet(undefined, [clone]).base).toBe('origin/main');
  });

  it('mounts a second repository even when it has no changes', () => {
    const changes = readChangeSet('origin/main', [clone, other]);
    expect(changes.repos).toHaveLength(2);
    expect(changes.repos[1].files).toHaveLength(0);
    expect(changes.head).toBe(changes.repos[0].head);
    expect(isChangeSetEmpty(changes)).toBe(false);
    expect(isChangeSetEmpty(readChangeSet('origin/main', [other]))).toBe(true);
  });

  it('fails loudly for a directory outside git and for an unknown ref', () => {
    const plain = mkdtempSync(path.join(tmpdir(), 'not-a-repo-'));
    try {
      expect(() => findRepoRoot(plain)).toThrow('is not a git repository');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
    expect(() => readRepoDiff(clone, 'origin/does-not-exist')).toThrow('Unknown ref');
  });

  it('explains how to fetch history when a shallow clone has no merge base', () => {
    const shallow = path.join(root, 'shallow');
    git(root, 'clone', '-q', '--depth', '1', `file://${origin}`, shallow);
    git(shallow, 'checkout', '-q', '-b', 'feature/shallow');
    writeFileSync(path.join(shallow, 'title.ts'), 'export const MAX_TITLE = 90;\n');
    commit(shallow, 'Shallow change');
    writeFileSync(path.join(origin, 'later.ts'), 'export const later = true;\n');
    commit(origin, 'Later change on main');
    git(shallow, 'fetch', '-q', '--depth', '1', 'origin', '+main:refs/remotes/origin/main');

    expect(() => readRepoDiff(shallow, 'origin/main')).toThrow('git fetch --deepen');
  });
});

function git(cwd: string, ...args: string[]): string {
  const result = runGit(args, cwd);
  if (!result.ok) throw new Error(`git ${args.join(' ')} failed: ${result.error}`);
  return result.stdout;
}

function commit(cwd: string, subject: string, body = ''): void {
  git(cwd, 'add', '-A');
  const args = ['-c', 'user.email=dev@example.com', '-c', 'user.name=Dev', 'commit', '-q', '-m', subject];
  if (body) args.push('-m', body);
  git(cwd, ...args);
}
