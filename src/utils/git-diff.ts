import { spawnSync } from 'node:child_process';
import path from 'node:path';

const DEFAULT_PATCH_LINES = 400;
const MAX_BASE_FILE_BYTES = 256 * 1024;
const GIT_TIMEOUT_MS = 120_000;
const MAX_GIT_OUTPUT = 512 * 1024 * 1024;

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

export function readChangeSet(base: string | undefined, repoDirs: string[], patchLines = DEFAULT_PATCH_LINES): ChangeSet {
  const dirs = repoDirs.length > 0 ? repoDirs : [process.cwd()];
  const roots = dirs.map((dir) => findRepoRoot(dir));
  const resolvedBase = base || defaultBase(roots[0]);
  const repos = roots.map((root) => readRepoDiff(root, resolvedBase, patchLines));
  return { base: resolvedBase, head: repos[0].head, dirty: repos[0].dirty, repos };
}

export function readRepoDiff(root: string, base: string, patchLines = DEFAULT_PATCH_LINES): RepoDiff {
  if (!runGit(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], root).ok) {
    throw new Error(`Unknown ref "${base}" in ${root} — fetch it first (git fetch origin) or pass an existing branch, tag or commit`);
  }
  const mergeBaseResult = runGit(['merge-base', base, 'HEAD'], root);
  if (!mergeBaseResult.ok) {
    throw new Error(`No merge base between ${base} and HEAD in ${root} — the clone is probably shallow. Fetch more history with "git fetch --deepen=200 origin", or set fetch-depth: 0 in CI`);
  }
  const mergeBase = mergeBaseResult.stdout.trim();

  const files = readChangedFiles(root, mergeBase);
  for (const file of files) {
    if (!file.binary) file.patch = readPatch(root, mergeBase, file, patchLines);
    if (file.status === 'deleted' && !file.binary) file.baseContent = readBaseContent(root, mergeBase, file.path);
  }

  return {
    name: path.basename(root),
    root,
    base,
    mergeBase,
    head: gitText(root, ['rev-parse', '--short', 'HEAD']),
    branch: gitText(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: gitText(root, ['status', '--porcelain', '--untracked-files=no']) !== '',
    files,
    commits: gitText(root, ['log', '-z', '--format=%s%n%b', `${mergeBase}..HEAD`])
      .split('\0')
      .map((message) => message.trim())
      .filter(Boolean),
  };
}

export function isChangeSetEmpty(changes: ChangeSet): boolean {
  return changes.repos.every((repo) => repo.files.length === 0);
}

function readChangedFiles(root: string, mergeBase: string): ChangedFile[] {
  const tokens = gitText(root, ['diff', '--name-status', '-M', '-z', mergeBase], false).split('\0');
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
  const numstat = gitText(root, ['diff', '--numstat', '-M', '-z', mergeBase], false).split('\0');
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

function readPatch(root: string, mergeBase: string, file: ChangedFile, patchLines: number): string {
  const paths = [file.path];
  if (file.oldPath) paths.unshift(file.oldPath);
  const lines = gitText(root, ['diff', '-U10', '-M', mergeBase, '--', ...paths], false).split('\n');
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
  repos: string[];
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
