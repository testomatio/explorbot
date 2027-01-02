import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { mdq } from './markdown-query.ts';
import { sanitizeFilename } from './strings.ts';
import { isUrlPattern } from './url-matcher.ts';

export const DIGEST_TARGETS = ['web', 'api'] as const;

export function findDigestProblems(markdown: string): string[] {
  const sections = mdq(markdown).query('section2').each();
  if (sections.length === 0) return ['The digest has no ## sections — write one ## section per changed capability'];
  const problems = sections.flatMap((section) => sectionProblems(section));
  if (!readDigestSummary(markdown)) problems.unshift('The digest has no summary — write its two to four paragraphs before the first ## heading, never inside a section');
  return problems;
}

export function readDigestSections(markdown: string): DigestSection[] {
  return mdq(markdown)
    .query('section2')
    .each()
    .map((section) => {
      const title = section.query('h2').plainText().trim();
      const text = section.text().trim();
      if (sectionProblems(section).length > 0) return { title, target: 'web', routes: [], markdown: text };
      return { title, target: readTarget(section) as DigestTarget, routes: readRoutes(section), markdown: text };
    });
}

export function readDigestSummary(markdown: string): string {
  return mdq(markdown).query('h2').first().preceding().text().trim();
}

export function isDigestFile(value: string): boolean {
  if (!value.endsWith('.md')) return false;
  return existsSync(value) && statSync(value).isFile();
}

export function readDigestFile(filePath: string): ChangeDigest {
  const parsed = matter(readFileSync(filePath, 'utf8'));
  const origin: DigestOrigin = { name: path.basename(filePath, '.md') };
  if (parsed.data.base) origin.base = String(parsed.data.base);
  if (parsed.data.head) origin.head = String(parsed.data.head);
  if (parsed.data.dirty === true) origin.dirty = true;
  return { markdown: parsed.content.trim(), path: filePath, origin };
}

export function digestSlug(origin: DigestOrigin): string {
  if (!origin.base || !origin.head) return origin.name || 'digest';
  const base = sanitizeFilename(origin.base).split('_').join('-');
  const slug = `${base}-${origin.head}`;
  if (origin.dirty) return `${slug}-dirty`;
  return slug;
}

function sectionProblems(section: ReturnType<typeof mdq>): string[] {
  const title = section.query('h2').plainText().trim();
  const target = readTarget(section);
  if (!target) return [`Section "${title}" has no <!-- target: ... --> comment under its heading`];
  if (!(DIGEST_TARGETS as readonly string[]).includes(target)) return [`Section "${title}" has target "${target}" — use one of: ${DIGEST_TARGETS.join(', ')}`];
  if (target !== 'web') return [];
  return readRoutes(section)
    .filter((route) => !isRoute(route))
    .map((route) => `Section "${title}" has route "${route}" under ### Routes — write only a URL path starting with /, with * for dynamic segments and no other words`);
}

function readTarget(section: ReturnType<typeof mdq>): string | undefined {
  const body = section.query('comment(/^target:/)').nodes()[0]?.text;
  if (!body) return undefined;
  return body.slice('target:'.length).trim().toLowerCase();
}

function readRoutes(section: ReturnType<typeof mdq>): string[] {
  return section
    .query('section3("Routes") item')
    .nodes()
    .map((node) => unquoteCode(node.text.split('\n')[0].trim()))
    .filter(Boolean);
}

function unquoteCode(cell: string): string {
  if (cell.length > 1 && cell.startsWith('`') && cell.endsWith('`')) return cell.slice(1, -1).trim();
  return cell;
}

function isRoute(route: string): boolean {
  if (route.includes(' ')) return false;
  return route.startsWith('/') || isUrlPattern(route);
}

export type DigestTarget = (typeof DIGEST_TARGETS)[number];

export interface DigestSection {
  title: string;
  target: DigestTarget;
  routes: string[];
  markdown: string;
}

export interface DigestOrigin {
  base?: string;
  head?: string;
  dirty?: boolean;
  name?: string;
}

export interface ChangeDigest {
  markdown: string;
  summary?: string;
  path?: string;
  origin: DigestOrigin;
}
