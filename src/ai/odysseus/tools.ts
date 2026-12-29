import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import dedent from 'dedent';
import type { ChangeSet, RepoDiff } from '../../utils/git-diff.ts';
import { listTrackedFiles, readBlobs, readTree } from '../../utils/git-diff.ts';
import { tag } from '../../utils/logger.ts';
import { loadMarkdownFiles } from '../../utils/markdown-files.ts';
import { sliceFileContent } from '../captain/file-tools.ts';
import { createSandbox } from '../sandbox.ts';

const MAX_REPO_FILES = 5000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_DIGEST = 20000;
const BLOB_BATCH = 500;
const MAX_SPEC_FILES = 500;

export function loadSpecCorpus(dirs: string[]): SpecCorpus {
  const files = dirs.flatMap((dir) =>
    loadMarkdownFiles(dir, { recursive: true }).map((file) => {
      const entry: SpecCorpus['files'][number] = { path: file.filePath };
      if (typeof file.data.url === 'string') entry.url = file.data.url;
      return entry;
    })
  );
  if (files.length > MAX_SPEC_FILES) tag('warning').log(`Odysseus reads ${MAX_SPEC_FILES} of ${files.length} documentation files`);
  return { dirs, files: files.slice(0, MAX_SPEC_FILES) };
}

export function buildChartMount(changes: ChangeSet, spec: SpecCorpus): ChartMount {
  const files: Record<string, string> = {};
  let partial = false;
  const several = changes.repos.length > 1;

  for (const repo of changes.repos) {
    const repoDir = mountDir('/repo', repo, several);
    const diffDir = mountDir('/diff', repo, several);
    for (const file of repo.files) {
      if (file.patch) files[`${diffDir}/${file.path}.patch`] = file.patch;
      if (file.baseContent !== undefined) files[`${diffDir}/deleted/${file.path}`] = file.baseContent;
    }

    let mounted = 0;
    for (const [relativePath, content] of readRepoFiles(repo)) {
      if (mounted >= MAX_REPO_FILES) {
        partial = true;
        break;
      }
      files[`${repoDir}/${relativePath}`] = content;
      mounted++;
    }
  }

  for (const file of spec.files) {
    const dir = spec.dirs.find((candidate) => !path.relative(candidate, file.path).startsWith('..')) || path.dirname(file.path);
    files[`/spec/${path.relative(dir, file.path).split(path.sep).join('/')}`] = readFileSync(file.path, 'utf8');
  }

  return { files, partial };
}

export async function createOdysseusTools(files: Record<string, string>) {
  return createSandbox({
    label: 'Odysseus',
    files,
    maxResult: MAX_DIGEST,
    readFileDescription: dedent`
      Read one file from the sandbox: /repo for the repository, /diff for the patches, /spec for the application documentation.
      Pass the exact absolute path returned by a search or a listing.
    `,
    readFile: (input) => {
      let filePath = input.path;
      if (!filePath.startsWith('/')) filePath = `/${filePath}`;
      filePath = path.posix.normalize(filePath);
      const content = files[filePath];
      if (content === undefined) return { success: false, message: `File not found in the sandbox: ${input.path}` };
      return { success: true, path: filePath, ...sliceFileContent(content, input) };
    },
  });
}

export function mountDir(root: string, repo: RepoDiff, several: boolean): string {
  if (!several) return root;
  return `${root}/${repo.name}`;
}

function* readRepoFiles(repo: RepoDiff): Generator<[string, string]> {
  if (!repo.source) {
    for (const relativePath of changedFirst(listTrackedFiles(repo.root), repo)) {
      const content = readTextFile(path.join(repo.root, relativePath));
      if (content !== null) yield [relativePath, content];
    }
    return;
  }

  const tree = readTree(repo.root, repo.source);
  const paths = changedFirst([...tree.keys()], repo).filter((relativePath) => tree.get(relativePath)!.size <= MAX_FILE_BYTES);
  for (let i = 0; i < paths.length; i += BLOB_BATCH) {
    const batch = paths.slice(i, i + BLOB_BATCH);
    const contents = readBlobs(
      repo.root,
      batch.map((relativePath) => tree.get(relativePath)!.oid)
    );
    for (const [index, content] of contents.entries()) {
      if (!content.includes('\0')) yield [batch[index], content];
    }
  }
}

function changedFirst(tracked: string[], repo: RepoDiff): string[] {
  const changedDirs = new Set(repo.files.map((file) => path.posix.dirname(file.path)));
  const first = tracked.filter((file) => changedDirs.has(path.posix.dirname(file)));
  const rest = tracked.filter((file) => !changedDirs.has(path.posix.dirname(file)));
  return [...first, ...rest];
}

function readTextFile(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  const stats = statSync(filePath);
  if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return null;
  const content = readFileSync(filePath, 'utf8');
  if (content.includes('\0')) return null;
  return content;
}

export interface SpecCorpus {
  dirs: string[];
  files: { path: string; url?: string }[];
}

export interface ChartMount {
  files: Record<string, string>;
  partial: boolean;
}
