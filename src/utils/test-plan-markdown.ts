import { readFileSync, writeFileSync } from 'node:fs';
import { type Note, Plan, Test, type TestPriority, parsePriority } from '../test-plan.ts';
import { mdq } from './markdown-query.ts';

const NOISE_PREFIXES = ['Test started', 'Finish requested:', 'Session name:'];
const CURRENT_PAGE = 'Current page';

function isNoiseNote(message: string): boolean {
  return NOISE_PREFIXES.some((prefix) => message.startsWith(prefix));
}

function getPilotVerdict(notes: Record<string, Note>): string | null {
  for (const note of Object.values(notes)) {
    if (note.status === 'passed' && note.message.startsWith('Pilot:')) {
      return note.message.replace(/^Pilot:\s*/, '');
    }
  }
  return null;
}

function formatBulletItem(text: string): string {
  const lines = text.split('\n');
  let result = `* ${lines[0]}\n`;
  for (let i = 1; i < lines.length; i++) {
    result += `${lines[i]}\n`;
  }
  return result;
}

function parseMultiLineBullet(lines: string[], i: number): { text: string; nextIndex: number } {
  let text = lines[i].replace(/^\*\s+/, '');
  let j = i + 1;
  while (j < lines.length) {
    const nextLine = lines[j];
    const trimmedNext = nextLine.trim();
    if (nextLine.match(/^\*\s+/)) break;
    if (trimmedNext.startsWith('##') || trimmedNext.startsWith('<!--')) break;
    if (nextLine.startsWith('  ')) {
      text += `\n${nextLine}`;
      j++;
    } else {
      break;
    }
  }
  return { text, nextIndex: j - 1 };
}

function formatFailedNotes(notes: Record<string, Note>): string[] {
  const lines: string[] = [];
  for (const note of Object.values(notes)) {
    if (!note.status) continue;
    if (isNoiseNote(note.message)) continue;
    if (note.message.startsWith('Pilot:')) continue;
    if (note.status === 'passed') {
      lines.push(`  ${note.message}`);
    } else if (note.status === 'failed') {
      lines.push(`  FAILED ${note.message}`);
    }
  }
  return lines;
}

export function planToCompactAiContext(plan: Plan): string {
  const allTests = plan.getAllTests();
  const passed = allTests.filter((t) => t.result === 'passed');
  const failed = allTests.filter((t) => t.result === 'failed');
  const pending = allTests.filter((t) => !t.result);

  const summaryParts: string[] = [];
  if (passed.length > 0) summaryParts.push(`${passed.length} passed`);
  if (failed.length > 0) summaryParts.push(`${failed.length} failed`);
  if (pending.length > 0) summaryParts.push(`${pending.length} pending`);

  let content = `${allTests.length} tests (${summaryParts.join(', ')})\n`;

  if (passed.length > 0) {
    content += '\n## Passed\n';
    for (const test of passed) {
      content += `- [${test.priority}]${test.style ? ` [${test.style}]` : ''} "${test.scenario}"\n`;
      if (test.startUrl) content += `  url: ${test.startUrl}\n`;
      const verdict = getPilotVerdict(test.notes);
      if (verdict) content += `  Verdict: ${verdict}\n`;
    }
  }

  if (failed.length > 0) {
    content += '\n## Failed\n';
    for (const test of failed) {
      content += `- [${test.priority}]${test.style ? ` [${test.style}]` : ''} "${test.scenario}"\n`;
      if (test.startUrl) content += `  url: ${test.startUrl}\n`;
      const noteLines = formatFailedNotes(test.notes);
      content += noteLines.join('\n');
      if (noteLines.length > 0) content += '\n';
    }
  }

  if (pending.length > 0) {
    content += '\n## Pending\n';
    for (const test of pending) {
      content += `- [${test.priority}] "${test.scenario}"\n`;
    }
  }

  return content;
}

export function parsePlanFromMarkdown(filePath: string): Plan {
  const plans = parsePlansFromMarkdown(filePath);
  if (plans.length === 0) return new Plan('');
  if (plans.length === 1) return plans[0];

  const main = plans[0];
  for (let i = 1; i < plans.length; i++) {
    for (const test of plans[i].tests) {
      main.addTest(test);
    }
  }
  return main;
}

export function parsePlansFromMarkdown(filePath: string): Plan[] {
  return parsePlansFromMarkdownText(readFileSync(filePath, 'utf-8'));
}

export function parsePlansFromMarkdownText(content: string): Plan[] {
  const lines = content.split('\n');

  const plans: Plan[] = [];
  let currentPlan: Plan | null = null;
  let currentTest: Test | null = null;
  let inRequirements = false;
  let inSteps = false;
  let inExpected = false;
  let priority: TestPriority = 'normal';
  let explicitTools: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (line.startsWith('<!-- suite -->')) {
      currentTest = null;
      inRequirements = false;
      inSteps = false;
      inExpected = false;
      priority = 'normal';
      explicitTools = [];
      const title = lines[i + 1]?.replace(/^#\s+/, '') || '';
      currentPlan = new Plan(title);
      plans.push(currentPlan);
      i++;
      continue;
    }

    if (!currentPlan) continue;

    if (line.startsWith('<!-- test')) {
      currentTest = null;
      let block = line;
      let j = i;
      while (!block.includes('-->') && j + 1 < lines.length) {
        j++;
        block += `\n${lines[j].trim()}`;
      }
      const priorityMatch = block.match(/priority:\s*(\w+)/);
      priority = parsePriority(priorityMatch?.[1]);
      const toolsMatch = block.match(/tools:\s*(.+)/);
      explicitTools = (toolsMatch?.[1] || '')
        .split(',')
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean);
      i = j;
      continue;
    }

    if (line.startsWith('# ') && currentTest === null) {
      const scenario = line.replace(/^#\s+/, '');
      currentTest = new Test(scenario, priority, [], '');
      currentTest.explicitTools = explicitTools;
      currentPlan.addTest(currentTest);
      inRequirements = false;
      inSteps = false;
      inExpected = false;
      continue;
    }

    if (currentTest && line === '## Requirements') {
      inRequirements = true;
      inSteps = false;
      inExpected = false;
      continue;
    }

    if (currentTest && line === '## Steps') {
      inRequirements = false;
      inSteps = true;
      inExpected = false;
      continue;
    }

    if (currentTest && line === '## Expected') {
      inRequirements = false;
      inSteps = false;
      inExpected = true;
      continue;
    }

    if (currentTest && inRequirements && line && !line.startsWith('##')) {
      if (line !== CURRENT_PAGE) currentTest.startUrl = line;
      continue;
    }

    if (currentTest && inSteps && line.startsWith('* ')) {
      const { text, nextIndex } = parseMultiLineBullet(lines, i);
      currentTest.plannedSteps.push(text);
      i = nextIndex;
      continue;
    }

    if (currentTest && inExpected && line.startsWith('* ')) {
      const { text, nextIndex } = parseMultiLineBullet(lines, i);
      currentTest.expected.push(text);
      i = nextIndex;
    }
  }

  const description = readPlanDescription(content);
  if (description && plans[0]) plans[0].description = description;

  for (const plan of plans) {
    if (plan.url) continue;
    const suiteStart = content.indexOf(`# ${plan.title}`);
    if (suiteStart === -1) continue;
    const nextSuite = content.indexOf('<!-- suite -->', suiteStart + 1);
    const suiteContent = nextSuite === -1 ? content.slice(suiteStart) : content.slice(suiteStart, nextSuite);
    const url = mdq(suiteContent).query('section[0] item[0]').entry('url');
    if (!url) continue;
    plan.url = url;
    for (const test of plan.tests) {
      if (!test.startUrl) test.startUrl = plan.url;
    }
  }

  return plans;
}

export function findPlanMarkdownProblems(markdown: string): string[] {
  const doc = mdq(markdown);
  const problems: string[] = [];
  const description = doc.query('comment(/^suite/)').first().preceding();
  if (description.query('h1').exists()) problems.push('The plan description before the first <!-- suite --> must not contain # headings');
  if (description.query('comment(/^test/)').exists()) problems.push('The plan description before the first <!-- suite --> must not contain <!-- test --> comments');
  const headings = doc.query('h1').nodes();
  if (!doc.query('comment(/^suite/)').exists() || headings.length === 0) {
    problems.push('Missing <!-- suite --> comment followed by the plan name heading');
  }

  const scenarioCount = Math.max(headings.length - 1, 0);
  const testComments = doc.query('comment(/^test/)').count();
  if (testComments !== scenarioCount) {
    problems.push(`Found ${scenarioCount} scenario headings but ${testComments} <!-- test --> comments`);
  }

  for (const section of doc.query('section1').each().slice(1)) {
    const title = section.query('heading').nodes()[0]?.text;
    if (!section.query('section2("Steps") item').exists()) problems.push(`Scenario "${title}" has no ## Steps items`);
    if (!section.query('section2("Expected") item').exists()) problems.push(`Scenario "${title}" has no ## Expected items`);
  }
  return problems;
}

export function readPlanMarkdownComment(markdown: string, key: string): string | null {
  const body = mdq(markdown).query(`comment(/^${key}:/)`).nodes()[0]?.text;
  if (!body) return null;
  return body.slice(key.length + 1).trim() || null;
}

function formatPlanSuite(plan: Plan): string {
  let content = `<!-- suite -->\n# ${plan.title}\n\n`;

  if (plan.url) {
    content += `### Prerequisite\n\n* URL: ${plan.url}\n\n`;
  }

  if (plan.iteration > 0) {
    content += `<!-- plan updated on ${new Date().toISOString()} -->\n\n`;
  }

  for (const test of plan.tests) {
    let testHeader = `<!-- test\npriority: ${test.priority}`;
    if (test.explicitTools.length > 0) testHeader += `\ntools: ${test.explicitTools.join(', ')}`;
    content += `${testHeader}\n-->\n`;
    content += `# ${test.scenario}\n\n`;
    content += '## Requirements\n';
    content += `${test.startUrl || CURRENT_PAGE}\n\n`;

    if (test.plannedSteps.length > 0) {
      content += '## Steps\n';
      for (const step of test.plannedSteps) {
        content += formatBulletItem(step);
      }
      content += '\n';
    }

    content += '## Expected\n';

    for (const expectation of test.expected) {
      content += formatBulletItem(expectation);
    }

    content += '\n';
  }

  return content;
}

export function savePlanToMarkdown(plan: Plan, filePath: string): void {
  savePlansToMarkdown([plan], filePath);
}

export function savePlansToMarkdown(plans: Plan[], filePath: string): void {
  let content = plans.map((plan) => formatPlanSuite(plan)).join('\n');
  const description = plans.find((plan) => plan.description?.trim())?.description?.trim();
  if (description) content = `${description}\n\n${content}`;
  writeFileSync(filePath, content, 'utf-8');
}

export function readPlanDescription(markdown: string): string | undefined {
  return mdq(markdown).query('comment(/^suite/)').first().preceding().text().trim() || undefined;
}

export function planToAiContext(plan: Plan, options?: { skipSteps?: boolean }): string {
  let content = `# Test Plan: ${plan.title}\n\n`;

  if (plan.url) {
    content += `**URL:** ${plan.url}\n\n`;
  }

  content += `**Total Tests:** ${plan.tests.length}\n`;
  content += `**Status:** ${plan.isComplete ? 'Complete' : 'In Progress'}\n\n`;

  for (let i = 0; i < plan.tests.length; i++) {
    const test = plan.tests[i];
    content += `## Test ${i + 1}: ${test.scenario}\n\n`;
    content += `**Priority:** ${test.priority}\n`;
    content += `**Status:** ${test.status}\n`;
    if (test.result) {
      content += `**Result:** ${test.result}\n`;
    }
    content += '\n';

    if (test.startUrl) {
      content += `**Start URL:** ${test.startUrl}\n\n`;
    }

    if (test.plannedSteps.length > 0) {
      content += '**Planned Steps:**\n';
      for (const step of test.plannedSteps) {
        content += `- ${step}\n`;
      }
      content += '\n';
    }

    if (test.expected.length > 0) {
      content += '**Expected Outcomes:**\n';
      for (const expectation of test.expected) {
        content += `- ${expectation}\n`;
      }
      content += '\n';
    }

    if (!options?.skipSteps && Object.keys(test.steps).length > 0) {
      content += '**Steps:**\n';
      for (const step of Object.values(test.steps)) {
        content += `- ${step.text}\n`;
      }
      content += '\n';
    }

    if (Object.keys(test.notes).length > 0) {
      content += '**Notes:**\n';
      for (const note of test.getPrintableNotes()) {
        content += `${note}\n`;
      }
      content += '\n';
    }

    content += '---\n\n';
  }

  return content;
}
