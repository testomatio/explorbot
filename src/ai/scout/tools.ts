import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dedent from 'dedent';
import { ConfigParser } from '../../config.ts';
import { tag } from '../../utils/logger.ts';
import { loadMarkdownFiles } from '../../utils/markdown-files.ts';
import { readCaptainFile } from '../captain/file-tools.ts';
import { createSandbox } from '../sandbox.ts';

const MAX_FILES = 500;
const MAX_FINDINGS = 6000;

export function loadScoutCorpus(dirs: string[]): ScoutCorpus {
  const files: ScoutCorpusFile[] = [];
  for (const dir of dirs) {
    if (files.length >= MAX_FILES) {
      tag('warning').log(`Scout corpus capped at ${MAX_FILES} files — remaining directories skipped`);
      break;
    }
    for (const file of loadMarkdownFiles(dir, { recursive: true })) {
      if (files.length >= MAX_FILES) break;
      const entry: ScoutCorpusFile = { path: file.filePath };
      if (typeof file.data.url === 'string') entry.url = file.data.url;
      files.push(entry);
    }
  }
  return { dirs, files, excludedPaths: [] };
}

export function excludeCorpusUrls(corpus: ScoutCorpus, urls: string[]): ScoutCorpus {
  if (urls.length === 0) return corpus;

  const excludedUrls = new Set(urls);
  const files: ScoutCorpusFile[] = [];
  const excludedPaths = [...corpus.excludedPaths];
  for (const file of corpus.files) {
    if (file.url && excludedUrls.has(file.url)) {
      excludedPaths.push(file.path);
      continue;
    }
    files.push(file);
  }
  return { dirs: corpus.dirs, files, excludedPaths };
}

export async function createScoutTools(corpus: ScoutCorpus) {
  const projectRoot = ConfigParser.getInstance().getProjectRoot();

  const files: Record<string, string> = {};
  const readableFiles = new Set<string>();
  for (const file of corpus.files) {
    files[toPosix(file.path)] = readFileSync(file.path, 'utf8');
    readableFiles.add(resolve(file.path));
  }

  return createSandbox({
    label: 'Scout',
    files,
    maxResult: MAX_FINDINGS,
    readFileDescription: dedent`
      Read one documentation file from the corpus.
      Pass the exact path returned by a search result.
    `,
    readFile: (input) => {
      const output = readCaptainFile(projectRoot, input, corpus.dirs);
      if (!output.success) return output;
      const resolvedPath = resolve(projectRoot || process.cwd(), output.path);
      if (!readableFiles.has(resolvedPath)) {
        return { success: false, message: 'File is outside the Scout corpus' };
      }
      return output;
    },
  });
}

export function toPosix(path: string): string {
  return path.split('\\').join('/');
}

export interface ScoutCorpus {
  dirs: string[];
  files: ScoutCorpusFile[];
  excludedPaths: string[];
}

export interface ScoutCorpusFile {
  path: string;
  url?: string;
}
