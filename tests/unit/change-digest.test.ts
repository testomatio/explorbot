import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { digestSlug, findDigestProblems, isDigestFile, readDigestFile, readDigestSections, readDigestSummary } from '../../src/utils/change-digest.ts';

const digest = `Card titles get a length limit and boards can be exported.

The reminder emails got a new layout, which is not planned.

## Card title length limit

<!-- target: web -->

### Routes

- \`/boards/*/cards/*\`
- /boards/new

### Cases

- title of 81 characters → rejected

## Board export webhook

<!-- target: api -->

### Routes

- POST /api/boards/*/export

## Archive board

<!-- target: web -->

### Cases

- archive confirmed → board leaves the list
`;

describe('change digest', () => {
  it('reads the summary, the target and the routes of each section', () => {
    expect(findDigestProblems(digest)).toEqual([]);
    expect(readDigestSummary(digest)).toContain('Card titles get a length limit');
    expect(readDigestSummary(digest)).not.toContain('## Card title');

    const sections = readDigestSections(digest);
    expect(sections.map((section) => [section.title, section.target, section.routes])).toEqual([
      ['Card title length limit', 'web', ['/boards/*/cards/*', '/boards/new']],
      ['Board export webhook', 'api', ['POST /api/boards/*/export']],
      ['Archive board', 'web', []],
    ]);
    expect(sections[0].markdown).toContain('title of 81 characters');
  });

  it('reports a missing summary, a missing or unknown target and a route that is not a path or pattern', () => {
    const problems = findDigestProblems('## A\n\n<!-- target: sometimes -->\n\n## B\n\nprose only\n\n## C\n\n<!-- target: web -->\n\n### Routes\n\n- the settings page\n');
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain('no summary');
    expect(problems[1]).toContain('target "sometimes"');
    expect(problems[2]).toContain('no <!-- target:');
    expect(problems[3]).toContain('route "the settings page"');
    expect(findDigestProblems('Nothing changed.')).toHaveLength(1);
  });

  it('keeps an invalid section as prose planned as web without routes', () => {
    const sections = readDigestSections('Settings moved.\n\n## Settings tab\n\n<!-- target: web -->\n\n### Routes\n\n- settings\n\n### Cases\n\n- The settings tab moved.\n');
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({ target: 'web', routes: [] });
    expect(sections[0].markdown).toContain('The settings tab moved.');
  });

  it('reads the origin from frontmatter and names files after base and commit', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'digest-'));
    try {
      const filePath = path.join(dir, 'origin-main-3f9c2ab.md');
      writeFileSync(filePath, `---\nbase: origin/main\nhead: 3f9c2ab\ndirty: true\n---\n${digest}`);
      expect(isDigestFile(filePath)).toBe(true);
      expect(isDigestFile('origin/main')).toBe(false);

      const loaded = readDigestFile(filePath);
      expect(loaded.origin).toMatchObject({ base: 'origin/main', head: '3f9c2ab', dirty: true });
      expect(loaded.markdown.startsWith('Card titles get a length limit')).toBe(true);
      expect(digestSlug(loaded.origin)).toBe('origin-main-3f9c2ab-dirty');
      expect(digestSlug({ name: 'hand-written' })).toBe('hand-written');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
