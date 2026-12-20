import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plan, TEST_PRIORITIES, Test } from '../../src/test-plan.ts';
import { mdq } from '../../src/utils/markdown-query.ts';
import { parsePlansFromMarkdown, planToCompactAiContext, savePlansToMarkdown } from '../../src/utils/test-plan-markdown.ts';
import { url, fc, label, route, word } from './generators.ts';

test('saving and reloading suites preserves persisted fields and stabilizes Markdown', () => {
  const dir = mkdtempSync(join(tmpdir(), 'explorbot-pbt-'));
  const path = join(dir, 'plan.md');
  const steps = fc.array(label, { minLength: 1, maxLength: 3 });
  const scenario = fc.record({ name: label, priority: fc.constantFrom(...TEST_PRIORITIES), url, expected: steps, steps });
  const suite = fc.array(scenario, { minLength: 1, maxLength: 3 });
  try {
    fc.assert(
      fc.property(fc.array(suite, { minLength: 1, maxLength: 3 }), (suites) => {
        const plans = suites.map((cases, i) => {
          const plan = new Plan(`/suite/${i}`);
          cases.forEach((c, j) => plan.addTest(new Test(`Check ${j} ${c.name}`, c.priority, c.expected, c.url, c.steps)));
          return plan;
        });
        savePlansToMarkdown(plans, path);
        const saved = readFileSync(path, 'utf8');
        const loaded = parsePlansFromMarkdown(path);
        const fields = ({ title, tests }: Plan) => ({ title, tests: tests.map(({ scenario, priority, expected, startUrl, plannedSteps }) => ({ scenario, priority, expected, startUrl, plannedSteps })) });
        expect(loaded.map(fields)).toEqual(plans.map(fields));
        savePlansToMarkdown(loaded, path);
        expect(readFileSync(path, 'utf8')).toBe(saved);
      })
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mdq table replacement preserves adjacent sections and plain text', () => {
  fc.assert(
    fc.property(fc.array(route, { minLength: 1, maxLength: 8 }), label, (paths, name) => {
      const rows = paths.map((path) => `| GET | ${path} |`).join('\n');
      const doc = mdq(`## Routes\n\n| Method | Path |\n|---|---|\n${rows}\n\n## Notes\n\n**${name}**\n`);
      expect(doc.section('Routes').table().rows()).toEqual(paths.map((Path) => ({ Method: 'GET', Path })));
      const notes = doc.section('Notes').text();
      const changed = doc.table().replace('Removed\n\n');
      expect(changed.section('Notes').text()).toBe(notes);
      expect(changed.section('Notes').plainText()).toContain(name);
      expect(changed.table().count()).toBe(0);
    })
  );
});

test('completed scenarios retain priority and style in compact plan context', () => {
  fc.assert(
    fc.property(word, label, fc.constantFrom(...TEST_PRIORITIES), fc.constantFrom('passed', 'failed'), (style, name, priority, result) => {
      const plan = new Plan('/');
      const scenario = new Test(name, priority, [], '/');
      scenario.result = result;
      scenario.style = style;
      plan.addTest(scenario);
      expect(planToCompactAiContext(plan)).toContain(`[${priority}] [${style}] "${name}"`);
    })
  );
});
