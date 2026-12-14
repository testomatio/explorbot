import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outputPath } from '../config.js';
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
    if (!git(['clone', '--depth', '1', ...(source.branch ? ['-b', source.branch] : []), source.cloneUrl, dir])) return null;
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

function git(args: string[]): boolean {
  const result = spawnSync('git', args, { stdio: 'ignore', timeout: GIT_TIMEOUT_MS });
  if (result.status === 0) return true;
  const reason = result.error?.message || `exit code ${result.status}`;
  tag('warning').log(`git ${args[0]} failed for a documentation repo (${reason}) — skipping it`);
  return false;
}
