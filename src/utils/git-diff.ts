import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { tag } from './logger.ts';

const DEFAULT_PATCH_LINES = 400;
const MAX_BASE_FILE_BYTES = 256 * 1024;
const GIT_TIMEOUT_MS = 120_000;
const MAX_GIT_OUTPUT = 512 * 1024 * 1024;
const SYMLINK_MODE = '120000';

export const diffRequest: DiffRequest = { repos: [] };

export function runGit(args: string[], cwd?: string, timeout = GIT_TIMEOUT_MS): GitResult {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout, maxBuffer: MAX_GIT_OUTPUT });
  const error = result.stderr?.trim() || result.error?.message || `exit code ${result.status}`;
  return { ok: result.status === 0, stdout: result.stdout || '', error };
}

export function findRepoRoot(dir: string): string {
  const result = runGit(['rev-parse', '--show-toplevel'], dir);
  if (!result.ok) throw new Error(`${dir} is not a git repository`);
  return result.stdout.trim();
}

export function defaultBase(root: string): string {
  const result = runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], root);
  if (!result.ok) throw new Error(`Cannot find the default branch of origin in ${root} — pass a base ref (for example --diff origin/main) or run "git remote set-head origin --auto"`);
  return result.stdout.trim();
}

export function listTrackedFiles(root: string): string[] {
  const result = runGit(['ls-files', '-z'], root);
  if (!result.ok) throw new Error(`git ls-files failed in ${root}: ${result.error}`);
  return result.stdout.split('\0').filter(Boolean);
}

export function readTree(root: string, ref: string): Map<string, { oid: string; size: number }> {
  const files = new Map<string, { oid: string; size: number }>();
  for (const entry of gitText(root, ['ls-tree', '-r', '-l', '-z', ref], false).split('\0')) {
    const tab = entry.indexOf('\t');
    const [mode, type, oid, size] = entry.slice(0, tab).split(' ').filter(Boolean);
    if (type !== 'blob' || mode === SYMLINK_MODE) continue;
    files.set(entry.slice(tab + 1), { oid, size: Number.parseInt(size, 10) });
  }
  return files;
}

export function readBlobs(root: string, oids: string[]): string[] {
  const result = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: oids.join('\n'), timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_GIT_OUTPUT });
  if (result.status !== 0) throw new Error(`git cat-file failed in ${root}: ${result.stderr?.toString().trim() || result.error?.message}`);

  const contents: string[] = [];
  let offset = 0;
  while (offset < result.stdout.length) {
    const start = result.stdout.indexOf('\n', offset) + 1;
    const header = result.stdout.toString('utf8', offset, start - 1);
    const size = Number.parseInt(header.split(' ')[2], 10);
    if (Number.isNaN(size)) throw new Error(`git cat-file failed in ${root}: ${header}`);
    contents.push(result.stdout.toString('utf8', start, start + size));
    offset = start + size + 1;
  }
  return contents;
}

export function readChangeSet(base: string | undefined, sources: ReviewRepo[], patchLines = DEFAULT_PATCH_LINES): ChangeSet {
  const roots = sources.map((source) => findRepoRoot(source.dir));
  const resolvedBase = base || defaultBase(roots[0]);
  const repos = sources.map((source, index) => {
    let from = source.from;
    if (from && index > 0 && !findSourceRef(roots[index], from)) {
      tag('warning').log(`No branch "${from}" in ${roots[index]}: the repository is read at ${resolvedBase}, without changes`);
      from = resolvedBase;
    }
    return readRepoDiff(roots[index], resolvedBase, patchLines, from);
  });
  return { base: resolvedBase, head: repos[0].head, dirty: repos[0].dirty, repos };
}

export function readRepoDiff(root: string, base: string, patchLines = DEFAULT_PATCH_LINES, from?: string): RepoDiff {
  if (!hasCommit(root, base)) throw unknownRefError(root, base);
  let source: string | undefined;
  if (from) {
    source = findSourceRef(root, from);
    if (!source) throw unknownRefError(root, from);
  }
  const head = source || 'HEAD';

  const mergeBaseResult = runGit(['merge-base', base, head], root);
  if (!mergeBaseResult.ok) {
    throw new Error(`No merge base between ${base} and ${head} in ${root} — the clone is probably shallow. Fetch more history with "git fetch --deepen=200 origin", or set fetch-depth: 0 in CI`);
  }
  const mergeBase = mergeBaseResult.stdout.trim();
  const range = [mergeBase];
  if (source) range.push(source);

  const files = readChangedFiles(root, range);
  for (const file of files) {
    if (!file.binary) file.patch = readPatch(root, range, file, patchLines);
    if (file.status === 'deleted' && !file.binary) file.baseContent = readBaseContent(root, mergeBase, file.path);
  }

  return {
    name: path.basename(root),
    root,
    base,
    mergeBase,
    head: gitText(root, ['rev-parse', '--short', head]),
    branch: source || gitText(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    source,
    dirty: !source && gitText(root, ['status', '--porcelain', '--untracked-files=no']) !== '',
    files,
    commits: gitText(root, ['log', '-z', '--format=%s%n%b', `${mergeBase}..${head}`])
      .split('\0')
      .map((message) => message.trim())
      .filter(Boolean),
  };
}

export function isChangeSetEmpty(changes: ChangeSet): boolean {
  return changes.repos.every((repo) => repo.files.length === 0);
}

function hasCommit(root: string, ref: string): boolean {
  return runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root).ok;
}

function findSourceRef(root: string, from: string): string | undefined {
  return [from, `origin/${from}`].find((ref) => hasCommit(root, ref));
}

function unknownRefError(root: string, ref: string): Error {
  return new Error(`Unknown ref "${ref}" in ${root} — fetch it first (git fetch origin) or pass an existing branch, tag or commit`);
}

function readChangedFiles(root: string, range: string[]): ChangedFile[] {
  const tokens = gitText(root, ['diff', '--name-status', '-M', '-z', ...range, '--'], false).split('\0');
  const files: ChangedFile[] = [];
  let i = 0;
  while (i < tokens.length && tokens[i]) {
    const code = tokens[i];
    if (code.startsWith('R') || code.startsWith('C')) {
      files.push({ path: tokens[i + 2], oldPath: tokens[i + 1], status: STATUS_NAMES[code[0]], additions: 0, deletions: 0, binary: false });
      i += 3;
      continue;
    }
    files.push({ path: tokens[i + 1], status: STATUS_NAMES[code[0]] || 'modified', additions: 0, deletions: 0, binary: false });
    i += 2;
  }

  const byPath = new Map(files.map((file) => [file.path, file]));
  const numstat = gitText(root, ['diff', '--numstat', '-M', '-z', ...range, '--'], false).split('\0');
  let j = 0;
  while (j < numstat.length && numstat[j]) {
    const [added, deleted, filePath] = numstat[j].split('\t');
    let target = filePath;
    j++;
    if (!filePath) {
      target = numstat[j + 1];
      j += 2;
    }
    const file = byPath.get(target);
    if (!file) continue;
    file.binary = added === '-';
    file.additions = Number.parseInt(added, 10) || 0;
    file.deletions = Number.parseInt(deleted, 10) || 0;
  }
  return files;
}

function readPatch(root: string, range: string[], file: ChangedFile, patchLines: number): string {
  const paths = [file.path];
  if (file.oldPath) paths.unshift(file.oldPath);
  const lines = gitText(root, ['diff', '-U10', '-M', ...range, '--', ...paths], false).split('\n');
  if (lines.length <= patchLines) return lines.join('\n');
  return [...lines.slice(0, patchLines), `… patch cut at ${patchLines} of ${lines.length} lines`].join('\n');
}

function readBaseContent(root: string, mergeBase: string, filePath: string): string | undefined {
  const content = gitText(root, ['show', `${mergeBase}:${filePath}`], false);
  if (Buffer.byteLength(content, 'utf8') > MAX_BASE_FILE_BYTES) return undefined;
  if (content.includes('\0')) return undefined;
  return content;
}

function gitText(root: string, args: string[], trim = true): string {
  const result = runGit(args, root);
  if (!result.ok) throw new Error(`git ${args[0]} failed in ${root}: ${result.error}`);
  if (!trim) return result.stdout;
  return result.stdout.trim();
}

const STATUS_NAMES: Record<string, ChangedFileStatus> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'modified',
};

export interface GitResult {
  ok: boolean;
  stdout: string;
  error: string;
}

export interface DiffRequest {
  source?: string;
  from?: string;
  repos: string[];
}

export interface ReviewRepo {
  dir: string;
  from?: string;
}

export type ChangedFileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied';

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: ChangedFileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  patch?: string;
  baseContent?: string;
}

export interface RepoDiff {
  name: string;
  root: string;
  base: string;
  mergeBase: string;
  head: string;
  branch: string;
  source?: string;
  dirty: boolean;
  files: ChangedFile[];
  commits: string[];
}

export interface ChangeSet {
  base: string;
  head: string;
  dirty: boolean;
  repos: RepoDiff[];
}
