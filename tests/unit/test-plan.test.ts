import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerSite } from '../../src/global-config.ts';
import { Plan, Test, parsePriority } from '../../src/test-plan.ts';

describe('Plan', () => {
  const testFilePath = join('/tmp', 'test-plan.md');

  afterEach(() => {
    try {
      unlinkSync(testFilePath);
    } catch {
      // ignore if file doesn't exist
    }
  });

  describe('fromMarkdown', () => {
    test('should parse multiline expectations with indented content', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: high
-->
# Test Scenario

## Requirements
/test-page

## Expected
* Step title
  Step multiline content
  Additional line
* Another expectation

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.title).toBe('Test Suite');
      expect(plan.tests.length).toBe(1);
      expect(plan.tests[0].scenario).toBe('Test Scenario');
      expect(plan.tests[0].expected.length).toBe(2);
      expect(plan.tests[0].expected[0]).toBe('Step title\n  Step multiline content\n  Additional line');
      expect(plan.tests[0].expected[1]).toBe('Another expectation');
    });

    test('should parse expectations with formatted content like tables', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: medium
-->
# Table Test

## Requirements
/test-page

## Expected
* Verify table structure
  | Column 1 | Column 2 |
  | -------- | -------- |
  | Data 1   | Data 2   |
  *Expected*: Table should display correctly

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].expected.length).toBe(1);
      expect(plan.tests[0].expected[0]).toContain('Verify table structure');
      expect(plan.tests[0].expected[0]).toContain('| Column 1 | Column 2 |');
      expect(plan.tests[0].expected[0]).toContain('*Expected*: Table should display correctly');
    });

    test('should handle single-line expectations', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: low
-->
# Simple Test

## Requirements
/test-page

## Expected
* Simple expectation
* Another simple expectation

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].expected.length).toBe(2);
      expect(plan.tests[0].expected[0]).toBe('Simple expectation');
      expect(plan.tests[0].expected[1]).toBe('Another simple expectation');
    });

    test('should handle mixed single-line and multiline expectations', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: high
-->
# Mixed Test

## Requirements
/test-page

## Expected
* Single line
* Multiline step
  With additional content
  And more content
* Another single line

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].expected.length).toBe(3);
      expect(plan.tests[0].expected[0]).toBe('Single line');
      expect(plan.tests[0].expected[1]).toBe('Multiline step\n  With additional content\n  And more content');
      expect(plan.tests[0].expected[2]).toBe('Another single line');
    });
  });

  describe('saveToMarkdown', () => {
    test('should save multiline expectations with proper indentation', () => {
      const plan = new Plan('Test Suite');
      const test = new Test('Test Scenario', 'high', [], '/test-page');

      test.expected = ['Step title\n  Step multiline content\n  Additional line', 'Another expectation'];

      plan.addTest(test);
      plan.saveToMarkdown(testFilePath);

      const savedPlan = Plan.fromMarkdown(testFilePath);
      expect(savedPlan.tests[0].expected[0]).toBe('Step title\n  Step multiline content\n  Additional line');
      expect(savedPlan.tests[0].expected[1]).toBe('Another expectation');
    });

    test('should preserve table formatting in expectations', () => {
      const plan = new Plan('Test Suite');
      const test = new Test('Table Test', 'medium', [], '/test-page');

      test.expected = ['Verify table structure\n  | Column 1 | Column 2 |\n  | -------- | -------- |\n  | Data 1   | Data 2   |\n  *Expected*: Table should display correctly'];

      plan.addTest(test);
      plan.saveToMarkdown(testFilePath);

      const savedPlan = Plan.fromMarkdown(testFilePath);
      expect(savedPlan.tests[0].expected[0]).toContain('| Column 1 | Column 2 |');
      expect(savedPlan.tests[0].expected[0]).toContain('*Expected*: Table should display correctly');
    });

    test('should handle single-line expectations correctly', () => {
      const plan = new Plan('Test Suite');
      const test = new Test('Simple Test', 'low', ['Simple expectation', 'Another simple expectation'], '/test-page');

      plan.addTest(test);
      plan.saveToMarkdown(testFilePath);

      const savedPlan = Plan.fromMarkdown(testFilePath);
      expect(savedPlan.tests[0].expected[0]).toBe('Simple expectation');
      expect(savedPlan.tests[0].expected[1]).toBe('Another simple expectation');
    });
  });

  describe('roundtrip conversion', () => {
    test('should preserve multiline content through save and load', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: high
-->
# Roundtrip Test

## Requirements
/test-page

## Expected
* Step with image
  ![Alt text](image.png)
  *Expected*: Image loads
* Step with table
  | Col1 | Col2 |
  | ---- | ---- |
  | A    | B    |

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      const outputPath = join('/tmp', 'test-plan-output.md');
      plan.saveToMarkdown(outputPath);

      const reloadedPlan = Plan.fromMarkdown(outputPath);

      expect(reloadedPlan.tests[0].expected[0]).toContain('![Alt text](image.png)');
      expect(reloadedPlan.tests[0].expected[0]).toContain('*Expected*: Image loads');
      expect(reloadedPlan.tests[0].expected[1]).toContain('| Col1 | Col2 |');

      unlinkSync(outputPath);
    });
  });

  describe('planned steps', () => {
    test('should parse planned steps from markdown', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: high
-->
# Test with Steps

## Requirements
/test-page

## Steps
* Click on Login button
* Enter username in email field
* Submit the form

## Expected
* Success message is displayed
* URL changes to /dashboard

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].plannedSteps.length).toBe(3);
      expect(plan.tests[0].plannedSteps[0]).toBe('Click on Login button');
      expect(plan.tests[0].plannedSteps[1]).toBe('Enter username in email field');
      expect(plan.tests[0].plannedSteps[2]).toBe('Submit the form');
    });

    test('should save planned steps to markdown', () => {
      const plan = new Plan('Test Suite');
      const test = new Test('Test with Steps', 'high', ['Success message is displayed', 'URL changes to /dashboard'], '/test-page', ['Click on Login button', 'Enter username in email field', 'Submit the form']);

      plan.addTest(test);
      plan.saveToMarkdown(testFilePath);

      const savedPlan = Plan.fromMarkdown(testFilePath);
      expect(savedPlan.tests[0].plannedSteps.length).toBe(3);
      expect(savedPlan.tests[0].plannedSteps[0]).toBe('Click on Login button');
      expect(savedPlan.tests[0].plannedSteps[1]).toBe('Enter username in email field');
      expect(savedPlan.tests[0].plannedSteps[2]).toBe('Submit the form');
    });

    test('should handle multiline steps', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: medium
-->
# Test with Multiline Steps

## Requirements
/test-page

## Steps
* Click on Login button
  Located in the top right corner
* Enter username
  Use test@example.com
* Submit the form

## Expected
* Success message appears

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].plannedSteps.length).toBe(3);
      expect(plan.tests[0].plannedSteps[0]).toBe('Click on Login button\n  Located in the top right corner');
      expect(plan.tests[0].plannedSteps[1]).toBe('Enter username\n  Use test@example.com');
      expect(plan.tests[0].plannedSteps[2]).toBe('Submit the form');
    });

    test('should handle tests without steps', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: low
-->
# Test without Steps

## Requirements
/test-page

## Expected
* Page loads successfully

<!-- test -->
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.tests[0].plannedSteps.length).toBe(0);
      expect(plan.tests[0].expected.length).toBe(1);
    });

    test('should include planned steps in AI context', () => {
      const plan = new Plan('Test Suite');
      const test = new Test('Test Scenario', 'high', ['Success message is displayed'], '/test-page', ['Click button', 'Enter text']);

      plan.addTest(test);

      const context = plan.toAiContext();

      expect(context).toContain('**Planned Steps:**');
      expect(context).toContain('- Click button');
      expect(context).toContain('- Enter text');
    });
  });

  describe('startUrl', () => {
    test('should take the prerequisite URL of the suite', () => {
      const markdown = `<!-- suite -->
# Test Suite

### Prerequisite

* URL: https://app.example.com/projects/demo/runs

<!-- test
priority: critical
-->
# Test Scenario

## Requirements
https://app.example.com/projects/demo/runs

## Expected
* Page is rendered
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.startUrl).toBe('https://app.example.com/projects/demo/runs');
    });

    test('should keep underscores inside the prerequisite URL and backfill it into tests', () => {
      const markdown = `<!-- suite -->
# Test Suite

### Prerequisite

* URL: **https://app.example.com/projects/demo_app/?assets_host=preview_1**

<!-- test
priority: critical
-->
# Test Scenario

## Expected
* Page is rendered
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.url).toBe('https://app.example.com/projects/demo_app/?assets_host=preview_1');
      expect(plan.tests[0].startUrl).toBe('https://app.example.com/projects/demo_app/?assets_host=preview_1');
    });

    test('should fall back to the first test URL when suite has no prerequisite', () => {
      const markdown = `<!-- suite -->
# Test Suite

<!-- test
priority: normal
-->
# Test Scenario

## Requirements
/login

## Expected
* Login form is shown
`;

      writeFileSync(testFilePath, markdown, 'utf-8');
      const plan = Plan.fromMarkdown(testFilePath);

      expect(plan.url).toBeUndefined();
      expect(plan.startUrl).toBe('/login');
    });

    test('should be undefined when neither suite nor tests carry a URL', () => {
      expect(new Plan('Test Suite').startUrl).toBeUndefined();
    });
  });

  describe('loadFromFile', () => {
    let home: string;
    let workDir: string;
    let plansDir: string;
    let originalCwd: string;
    let homedirSpy: ReturnType<typeof spyOn>;

    const writePlan = (dir: string, name: string): string => {
      mkdirSync(dir, { recursive: true });
      const file = join(dir, name);
      writeFileSync(file, '# Plan\n', 'utf-8');
      return file;
    };

    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'explorbot-home-'));
      workDir = mkdtempSync(join(tmpdir(), 'explorbot-work-'));
      plansDir = join(workDir, 'output', 'plans');
      homedirSpy = spyOn(os, 'homedir').mockReturnValue(home);
      originalCwd = process.cwd();
      process.chdir(workDir);
    });

    afterEach(() => {
      process.chdir(originalCwd);
      homedirSpy.mockRestore();
      rmSync(home, { recursive: true, force: true });
      rmSync(workDir, { recursive: true, force: true });
    });

    test('loads an absolute path', () => {
      const file = writePlan(plansDir, 'saved.md');
      expect(Plan.loadFromFile(file)?.filePath).toBe(file);
    });

    test('appends .md to an absolute path', () => {
      const file = writePlan(plansDir, 'saved.md');
      expect(Plan.loadFromFile(join(plansDir, 'saved'))?.filePath).toBe(file);
    });

    test('loads a plan named in the working directory', () => {
      writePlan(workDir, 'saved.md');
      expect(Plan.loadFromFile('saved')?.filePath).toBe(join(workDir, 'saved.md'));
      expect(Plan.loadFromFile('saved.md')?.filePath).toBe(join(workDir, 'saved.md'));
    });

    test('loads a plan named in the plans directory', () => {
      const file = writePlan(plansDir, 'saved.md');
      expect(Plan.loadFromFile('saved', plansDir)?.filePath).toBe(file);
    });

    test('prefers the working directory over the plans directory', () => {
      writePlan(plansDir, 'saved.md');
      writePlan(workDir, 'saved.md');
      expect(Plan.loadFromFile('saved', plansDir)?.filePath).toBe(join(workDir, 'saved.md'));
    });

    test('loads a plan saved for a registered site when no plans directory is known', () => {
      const site = registerSite('https://app.example.com');
      const file = writePlan(join(site.dir, 'output', 'plans'), 'saved.md');
      expect(Plan.loadFromFile('saved')?.filePath).toBe(file);
    });

    test('ignores registered sites once a plans directory is known', () => {
      const site = registerSite('https://app.example.com');
      writePlan(join(site.dir, 'output', 'plans'), 'saved.md');
      expect(Plan.loadFromFile('saved', plansDir)).toBeNull();
    });

    test('returns null when the plan is nowhere to be found', () => {
      expect(Plan.loadFromFile('missing', plansDir)).toBeNull();
      expect(Plan.loadFromFile('missing')).toBeNull();
    });
  });

  describe('resolveFile', () => {
    let home: string;
    let workDir: string;
    let originalCwd: string;
    let homedirSpy: ReturnType<typeof spyOn>;

    const writePlan = (dir: string, name: string): string => {
      mkdirSync(dir, { recursive: true });
      const file = join(dir, name);
      writeFileSync(file, '# Plan\n', 'utf-8');
      return file;
    };

    beforeEach(() => {
      home = mkdtempSync(join(tmpdir(), 'explorbot-home-'));
      workDir = mkdtempSync(join(tmpdir(), 'explorbot-work-'));
      homedirSpy = spyOn(os, 'homedir').mockReturnValue(home);
      originalCwd = process.cwd();
      process.chdir(workDir);
    });

    afterEach(() => {
      process.chdir(originalCwd);
      homedirSpy.mockRestore();
      rmSync(home, { recursive: true, force: true });
      rmSync(workDir, { recursive: true, force: true });
    });

    test('returns the path for a name without .md', () => {
      const file = writePlan(workDir, 'saved.md');
      expect(Plan.resolveFile('saved')).toBe(file);
    });

    test('returns null for a missing name', () => {
      expect(Plan.resolveFile('missing')).toBeNull();
    });
  });

  describe('listFiles', () => {
    test('labels each plan with its page path and test count, keeping both ends of long names', () => {
      const dir = mkdtempSync(join(tmpdir(), 'plan-list-'));
      const url = 'https://beta.example.io/projects/zyntra/don_t_touch_cloned_1/runs';
      const plan = new Plan(url);
      plan.addTest(new Test('Open a run', 'normal', ['The run opens'], url));
      plan.saveToMarkdown(join(dir, 'projects_zyntra_don_t_touch_cloned_1_runs.md'));
      const short = new Plan('/users/sign_in');
      short.saveToMarkdown(join(dir, 'users_sign_in.md'));

      const [longFile, shortFile] = Plan.listFiles(dir).sort((left, right) => left.name.localeCompare(right.name));

      expect(longFile.url).toBe('/projects/zyntra/don_t_touch_cloned_1/runs');
      expect(longFile.testCount).toBe(1);
      expect(longFile.label).toContain('projects_zyntra_do');
      expect(longFile.label).toContain('_cloned_1_runs.md');
      expect(longFile.label).toContain('1 test');
      expect(shortFile.label).toContain('/users/sign_in');
      expect(shortFile.label).toContain('0 tests');

      rmSync(dir, { recursive: true, force: true });
    });
  });
});

describe('Test priority', () => {
  test('pending tests run critical first, keeping the plan order within a priority', () => {
    const plan = new Plan('Order');
    for (const [scenario, priority] of [
      ['a', 'normal'],
      ['b', 'low'],
      ['c', 'critical'],
      ['d', 'normal'],
      ['e', 'important'],
    ] as const) {
      plan.addTest(new Test(scenario, priority, [], '/'));
    }
    plan.tests[4].enabled = false;

    expect(plan.getPendingTests().map((t) => t.scenario)).toEqual(['c', 'a', 'd', 'b']);
  });

  test('parsePriority keeps the five known values and falls back to normal', () => {
    expect(parsePriority('high')).toBe('high');
    expect(parsePriority('medium')).toBe('normal');
    expect(parsePriority(undefined)).toBe('normal');
  });

  test('a plan comment with an unknown priority parses as normal', () => {
    const file = join(tmpdir(), `priority-${Date.now()}.md`);
    writeFileSync(file, '<!-- suite -->\n# P\n\n<!-- test\npriority: urgent\n-->\n# Do it\n\n## Requirements\n\n/\n\n## Steps\n* click\n\n## Expected\n* done\n', 'utf-8');

    expect(Plan.fromMarkdown(file).tests[0].priority).toBe('normal');
    unlinkSync(file);
  });
});
