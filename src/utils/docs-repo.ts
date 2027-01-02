import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { outputPath } from '../config.js';
import { type ReviewRepo, defaultBase, runGit } from './git-diff.ts';
import { tag } from './logger.js';

const REPO_TTL_MS = 24 * 60 * 60 * 1000;
const GIT_TIMEOUT_MS = 120_000;

export interface DocsRepoSource {
  cloneUrl: string;
  branch?: string;
  subpath?: string;
  name: string;
}

export function parseDocsRepoUrl(value: string): DocsRepoSource | null {
  const scpLike = value.match(/^git@([\w.-]+):(.+?)(?:\.git)?$/);
  if (scpLike) return repoSource(scpLike[1], scpLike[2], value);

  const url = URL.parse(value);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  return repoSource(url.host, url.pathname, '');
}

function repoSource(host: string, repoPath: string, scpUrl: string): DocsRepoSource | null {
  const segments = repoPath.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/, '');
  const treeIndex = segments.findIndex((segment, index) => index >= 2 && (segment === 'tree' || segment === 'blob'));
  return {
    cloneUrl: scpUrl || `https://${host}/${owner}/${repo}.git`,
    branch: treeIndex > 0 ? segments[treeIndex + 1] : undefined,
    subpath: treeIndex > 0 ? segments.slice(treeIndex + 2).join('/') || undefined : undefined,
    name: `${host}_${owner}_${repo}`.replace(/[^\w.-]+/g, '_'),
  };
}

export function resolveDocsRepo(value: string): string | null {
  const source = parseDocsRepoUrl(value);
  if (!source) return null;

  const dir = join(outputPath('scout', 'repos'), source.name);
  const marker = join(dir, '.fetched');
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(join(outputPath('scout', 'repos')), { recursive: true });
    if (!git(['clone', '--depth', '1', ...branchArgs(source), source.cloneUrl, dir])) return null;
  } else if (!existsSync(marker) || Date.now() - statSync(marker).mtimeMs > REPO_TTL_MS) {
    git(['-C', dir, 'pull', '--ff-only']);
  }
  writeFileSync(marker, String(Date.now()));

  const root = source.subpath ? join(dir, source.subpath) : dir;
  if (!existsSync(root)) {
    tag('warning').log(`Documentation repo ${value} has no path "${source.subpath}" — skipping it`);
    return null;
  }
  tag('info').log(`Documentation repo ${value} is at ${root}`);
  return root;
}

export function resolveReviewRepo(value: string, from?: string): ReviewRepo {
  const source = parseDocsRepoUrl(value);
  if (!source) return { dir: resolve(value), from };

  const dir = join(outputPath('odysseus', 'repos'), source.name);
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(outputPath('odysseus', 'repos'), { recursive: true });
    const cloned = runGit(['clone', '--no-checkout', source.cloneUrl, dir], undefined, GIT_TIMEOUT_MS);
    if (!cloned.ok) throw new Error(`Could not clone ${value}: ${cloned.error}`);
  }
  const fetched = runGit(['-C', dir, 'fetch', '--prune', '--update-head-ok', 'origin', '+refs/heads/*:refs/heads/*', '+refs/heads/*:refs/remotes/origin/*'], undefined, GIT_TIMEOUT_MS);
  if (!fetched.ok) throw new Error(`Could not fetch ${value}: ${fetched.error}`);
  runGit(['-C', dir, 'remote', 'set-head', 'origin', '--auto']);
  tag('info').log(`Repository ${value} is at ${dir}`);
  if (from) return { dir, from };

  const requested = [source.branch, source.subpath].filter(Boolean).join('/');
  if (!requested) return { dir, from: defaultBase(dir) };
  const branches = runGit(['-C', dir, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']).stdout.split('\n').filter(Boolean);
  const branch = branches.find((name) => `${requested}/`.startsWith(`${name}/`));
  if (!branch) throw new Error(`No branch "${requested}" in ${source.cloneUrl}`);
  return { dir, from: branch };
}

function branchArgs(source: DocsRepoSource): string[] {
  if (!source.branch) return [];
  return ['-b', source.branch];
}

function git(args: string[]): boolean {
  const result = runGit(args, undefined, GIT_TIMEOUT_MS);
  if (result.ok) return true;
  tag('warning').log(`git ${args[0]} failed for a documentation repo (${result.error}) — skipping it`);
  return false;
}
