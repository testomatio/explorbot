import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Adds the folders a repository's .gitignore lacks, as `folder/` lines, and returns the ones it added.
 * Outside a repository nothing is written, so no .gitignore appears where git would not read one.
 */
export function ensureGitignored(dir: string, folders: string[]): string[] {
  const gitignore = findGitignore(resolve(dir));
  if (!gitignore) return [];

  const content = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  const lines = new Set(content.split('\n').map((line) => line.trim()));
  const missing = folders.filter((folder) => ![folder, `${folder}/`, `/${folder}`, `/${folder}/`].some((form) => lines.has(form)));
  if (!missing.length) return [];

  let kept = content;
  if (kept && !kept.endsWith('\n')) kept += '\n';
  writeFileSync(gitignore, `${kept}${missing.map((folder) => `${folder}/`).join('\n')}\n`, 'utf8');
  return missing;
}

function findGitignore(dir: string): string | null {
  if (existsSync(join(dir, '.git'))) return join(dir, '.gitignore');
  const parent = dirname(dir);
  if (parent === dir) return null;
  return findGitignore(parent);
}
