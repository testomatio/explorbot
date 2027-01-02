import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigParser } from '../../src/config.ts';
import { parseDocsRepoUrl, resolveReviewRepo } from '../../src/utils/docs-repo.ts';
import { readChangeSet, runGit } from '../../src/utils/git-diff.ts';

describe('parseDocsRepoUrl', () => {
  it('reads owner, repo, branch and subpath from a GitHub tree URL', () => {
    expect(parseDocsRepoUrl('https://github.com/testomatio/doc-map/tree/main/wiki')).toEqual({
      cloneUrl: 'https://github.com/testomatio/doc-map.git',
      branch: 'main',
      subpath: 'wiki',
      name: 'github.com_testomatio_doc-map',
    });
  });

  it('clones the whole default branch when only the repository is given', () => {
    expect(parseDocsRepoUrl('https://github.com/testomatio/doc-map')).toEqual({
      cloneUrl: 'https://github.com/testomatio/doc-map.git',
      branch: undefined,
      subpath: undefined,
      name: 'github.com_testomatio_doc-map',
    });
    expect(parseDocsRepoUrl('https://gitlab.com/team/handbook.git')?.cloneUrl).toBe('https://gitlab.com/team/handbook.git');
  });

  it('accepts an scp-style URL and a GitLab sub-path', () => {
    expect(parseDocsRepoUrl('git@github.com:testomatio/doc-map.git')).toEqual({
      cloneUrl: 'git@github.com:testomatio/doc-map.git',
      branch: undefined,
      subpath: undefined,
      name: 'github.com_testomatio_doc-map',
    });
    expect(parseDocsRepoUrl('https://gitlab.com/team/handbook/-/tree/master/product')).toMatchObject({ branch: 'master', subpath: 'product' });
  });

  it('returns null for local directories and anything that is not a repository URL', () => {
    expect(parseDocsRepoUrl('docs')).toBeNull();
    expect(parseDocsRepoUrl('C:\\Work\\docs')).toBeNull();
    expect(parseDocsRepoUrl('/home/me/docs')).toBeNull();
    expect(parseDocsRepoUrl('https://github.com/onlyowner')).toBeNull();
    expect(parseDocsRepoUrl('ftp://example.com/a/b')).toBeNull();
  });
});

describe('resolveReviewRepo', () => {
  const url = 'https://git.example.com/org/app';
  const gitEnv = ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0'];
  const savedEnv = gitEnv.map((name) => process.env[name]);
  let root: string;
  let origin: string;

  beforeAll(() => {
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
    root = mkdtempSync(path.join(tmpdir(), 'review-repo-'));
    origin = path.join(root, 'origin');
    git(root, 'init', '-q', '-b', 'main', origin);
    commitFile('main', 'app.ts');
    for (const branch of ['feature-a', 'feature-b', 'feat/login']) {
      git(origin, 'branch', branch, 'main');
      commitFile(branch, `${path.basename(branch)}.ts`);
    }
    git(origin, 'checkout', '-q', 'main');
    process.env.GIT_CONFIG_COUNT = '1';
    process.env.GIT_CONFIG_KEY_0 = `url.file://${origin}.insteadOf`;
    process.env.GIT_CONFIG_VALUE_0 = `${url}.git`;
  });

  afterAll(() => {
    for (const [index, name] of gitEnv.entries()) {
      delete process.env[name];
      if (savedEnv[index]) process.env[name] = savedEnv[index];
    }
    rmSync(root, { recursive: true, force: true });
    ConfigParser.cleanupAllTestDirectories();
  });

  it('reads the branch of each URL when the clone is reused', () => {
    expect(changedFiles(`${url}/tree/feature-a`)).toEqual(['feature-a.ts']);
    expect(changedFiles(`${url}/tree/feature-b`)).toEqual(['feature-b.ts']);
    expect(changedFiles(url)).toEqual([]);
    expect(changedFiles(url, 'feature-a')).toEqual(['feature-a.ts']);
  });

  it('prefers from over the branch of the URL', () => {
    expect(changedFiles(`${url}/tree/feature-a`, 'feature-b')).toEqual(['feature-b.ts']);
  });

  it('accepts a branch with a slash and a path after the branch', () => {
    expect(changedFiles(`${url}/tree/feat/login`)).toEqual(['login.ts']);
    expect(changedFiles(`${url}/tree/feat/login/packages/web`)).toEqual(['login.ts']);
  });

  it('follows the remote: new commits are read, deleted and unknown branches fail', () => {
    expect(changedFiles(`${url}/tree/feature-a`)).toEqual(['feature-a.ts']);
    commitFile('feature-a', 'more.ts');
    git(origin, 'checkout', '-q', 'main');
    expect(changedFiles(`${url}/tree/feature-a`)).toEqual(['feature-a.ts', 'more.ts']);

    git(origin, 'branch', '-q', '-D', 'feature-a');
    expect(() => changedFiles(`${url}/tree/feature-a`)).toThrow('No branch "feature-a"');
    expect(() => changedFiles(url, 'feature-a')).toThrow('Unknown ref "feature-a"');
  });

  it('returns a checkout path as it is, with the branch to read', () => {
    expect(resolveReviewRepo(root)).toEqual({ dir: root, from: undefined });
    expect(resolveReviewRepo(root, 'feature-a')).toEqual({ dir: root, from: 'feature-a' });
  });

  function changedFiles(value: string, from?: string): string[] {
    const changes = readChangeSet('main', [resolveReviewRepo(value, from)]);
    return changes.repos[0].files.map((file) => file.path).sort();
  }

  function commitFile(branch: string, name: string): void {
    if (branch !== 'main') git(origin, 'checkout', '-q', branch);
    writeFileSync(path.join(origin, name), `export const name = '${name}';\n`);
    git(origin, 'add', '-A');
    git(origin, '-c', 'user.email=dev@example.com', '-c', 'user.name=Dev', 'commit', '-q', '-m', `Add ${name}`);
  }
});

function git(cwd: string, ...args: string[]): string {
  const result = runGit(args, cwd);
  if (!result.ok) throw new Error(`git ${args.join(' ')} failed: ${result.error}`);
  return result.stdout;
}
