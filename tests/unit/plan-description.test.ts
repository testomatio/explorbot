import { describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Plan, Test } from '../../src/test-plan.ts';
import { findPlanMarkdownProblems, parsePlansFromMarkdownText, savePlansToMarkdown } from '../../src/utils/test-plan-markdown.ts';

const description = `## Changes under review

origin/main...feature/card-limit (2 commits, 3 files)

| Change | Route | Result |
|---|---|---|
| Card title limit | /boards/*/cards/* | reached: /boards/7/cards/3 — 1 tests |`;

describe('plan description', () => {
  it('survives a save and load round trip', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'plan-description-'));
    try {
      const first = new Plan('/boards/7/cards/3');
      first.description = description;
      first.addTest(new Test('Reject a card title longer than 80 characters', 'high', ['An error is shown'], '/boards/7/cards/3'));
      const second = new Plan('/');
      second.addTest(new Test('Archive a board from the boards list', 'normal', ['The board disappears'], '/'));
      const filePath = path.join(dir, 'diff-origin-main-abc1234.md');

      savePlansToMarkdown([first, second], filePath);
      const loaded = Plan.loadFromFile(filePath);

      expect(loaded?.description).toBe(description);
      expect(loaded?.tests).toHaveLength(2);
      expect(Plan.fromMarkdown(filePath).description).toBe(description);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads a plan without a description as before', () => {
    const plans = parsePlansFromMarkdownText('<!-- suite -->\n# /boards\n\n<!-- test\npriority: high\n-->\n# Create a board\n\n## Requirements\n/boards\n\n## Steps\n* Click New board\n\n## Expected\n* Board appears\n');
    expect(plans).toHaveLength(1);
    expect(plans[0].description).toBeUndefined();
  });

  it('rejects a # heading or a test comment inside the description', () => {
    const plan = '<!-- suite -->\n# Boards\n\n<!-- test priority: high -->\n# Create a board\n\n## Steps\n* Click New board\n\n## Expected\n* Board appears\n';
    expect(findPlanMarkdownProblems(`## Notes\n\nfine\n\n${plan}`)).toEqual([]);
    expect(findPlanMarkdownProblems(`# Notes\n\n${plan}`)).toContain('The plan description before the first <!-- suite --> must not contain # headings');
    expect(findPlanMarkdownProblems(`<!-- test priority: low -->\n\n${plan}`)).toContain('The plan description before the first <!-- suite --> must not contain <!-- test --> comments');
  });
});
