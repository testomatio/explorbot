import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Adds the entries a repository's .gitignore lacks and returns the ones it added, written as given
 * (`output/` for a folder, `.env` for a file). Outside a repository nothing is written, so no
 * .gitignore appears where git would not read one.
 */
export function ensureGitignored(dir: string, entries: string[]): string[] {
  const gitignore = findGitignore(resolve(dir));
  if (!gitignore) return [];

  const content = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  const lines = new Set(content.split('\n').map((line) => withoutSlash(line.trim())));
  const missing = entries.filter((entry) => ![entry, `/${entry}`].some((form) => lines.has(withoutSlash(form))));
  if (!missing.length) return [];

  let kept = content;
  if (kept && !kept.endsWith('\n')) kept += '\n';
  writeFileSync(gitignore, `${kept}${missing.join('\n')}\n`, 'utf8');
  return missing;
}

function withoutSlash(entry: string): string {
  if (!entry.endsWith('/')) return entry;
  return entry.slice(0, -1);
}

function findGitignore(dir: string): string | null {
  if (existsSync(join(dir, '.git'))) return join(dir, '.gitignore');
  const parent = dirname(dir);
  if (parent === dir) return null;
  return findGitignore(parent);
}
