import { Stats } from '../stats.js';
import { Plan, Test } from '../test-plan.js';
import { BlockedError } from '../utils/error-page.ts';
import { diffRequest } from '../utils/git-diff.ts';
import { tag } from '../utils/logger.js';
import { type ArgumentCompletion, BaseCommand, type Suggestion } from './base-command.js';

export class TestCommand extends BaseCommand {
  name = 'test';
  description = 'Launch tester agent to execute test scenarios';
  options = [
    { flags: '--from-plan <file>', description: 'Load plan file before selecting tests' },
    { flags: '--diff [base]', description: "Plan the code changes of the current branch, then run every test of that plan: a git ref (default: origin's default branch) or a change digest file" },
    { flags: '--from <branch>', description: 'With --diff: branch with the changes (default: what is checked out)' },
    { flags: '--max-pages <count>', description: 'With --diff: maximum number of changed pages to plan (default 8)' },
  ];
  suggestions: Suggestion[] = [
    { command: 'test', hint: 'run next test' },
    { command: 'plan', hint: 'create new plan' },
  ];

  async execute(args: string): Promise<void> {
    const { opts, args: remaining } = this.parseArgs(args);
    if (opts.diff || typeof diffRequest.source === 'string') {
      if (opts.fromPlan || remaining.length > 0) {
        throw new Error('Pass either a plan file or --diff, not both: a plan is either given or made from the diff');
      }
      this.explorBot.lastSavedPlanPath = null;
      const { DiffPlanCommand } = await import('./diff-plan-command.js');
      await new DiffPlanCommand(this.explorBot).execute(args);
      if (!this.explorBot.lastSavedPlanPath) return;
      const diffPlan = this.explorBot.loadPlan(this.explorBot.lastSavedPlanPath);
      if (diffPlan.tests.length === 0) {
        tag('info').log('No tests to run: nothing in these changes could be planned in the browser');
        return;
      }
      remaining.splice(0, remaining.length, '*');
    }

    if (opts.fromPlan) {
      this.explorBot.loadPlan(String(opts.fromPlan));
    }

    if (!opts.fromPlan && remaining[0] && Plan.resolveFile(remaining[0], this.explorBot.getPlansDir())) {
      this.explorBot.loadPlan(remaining.shift()!);
      if (remaining.length === 0) remaining.push('*');
    }

    const plan = this.explorBot.getCurrentPlan();
    const selector = remaining.join(' ');
    Stats.mode = 'test';
    Stats.focus = plan?.title;
    const toExecute: Test[] = [];

    const requirePlan = () => {
      if (!plan) throw new Error('No plan found. Please run /plan first to create test scenarios.');
      return plan;
    };

    if (!selector) {
      const pending = requirePlan().getPendingTests();
      if (pending.length === 0) {
        throw new Error('All tests are already complete. Please run /plan to create new test scenarios.');
      }
      toExecute.push(pending[0]);
    } else if (selector === '*' || selector === 'all') {
      toExecute.push(...requirePlan().getPendingTests());
    } else if (selector.match(/^[\d,\-\s]+$/)) {
      const visible = requirePlan().tests.filter((t) => t.enabled);
      const indices = parseTestIndices(selector, visible.length);
      for (const idx of indices) {
        toExecute.push(visible[idx]);
      }
    } else {
      const matching = plan?.getPendingTests().filter((test) => test.scenario.toLowerCase().includes(selector.toLowerCase())) || [];
      if (matching.length > 0) {
        toExecute.push(...matching);
      } else {
        const state = this.explorBot.stateManager().getCurrentState();
        if (!state) {
          throw new Error('No page loaded. Please navigate to a page first.');
        }
        const newTest = new Test(selector, 'normal', [], state.url);
        if (plan) {
          plan.addTest(newTest);
          tag('info').log(`Created new test: "${selector}" and added to current plan.`);
        } else {
          tag('info').log(`Created ad-hoc test: "${selector}"`);
        }
        toExecute.push(newTest);
      }
    }

    if (toExecute.length === 0) {
      throw new Error('No tests to execute.');
    }

    tag('info').log(`Launching ${toExecute.length} test scenario(s).`);
    const tester = this.explorBot.agentTester();
    for (const [index, test] of toExecute.entries()) {
      tag('info').log(`Starting test ${index + 1}/${toExecute.length}: ${test.scenario}`);
      await tester.test(test).catch((err) => {
        if (!(err instanceof BlockedError)) throw err;
        tag('warning').log(`Skipping test: ${err.message}`);
      });
    }
    tag('success').log('Test execution finished');
  }

  completeArguments(): ArgumentCompletion[] {
    return Plan.listFiles(this.explorBot.getPlansDir()).map((file) => ({ value: file.name, display: file.label }));
  }
}

function parseTestIndices(input: string, total: number): number[] {
  const indices = new Set<number>();

  const addIndex = (n: number) => {
    if (n < 1 || n > total) throw new Error(`Test #${n} not found. Available: 1-${total}`);
    indices.add(n - 1);
  };

  for (const part of input.split(',')) {
    const trimmed = part.trim();
    const range = trimmed.match(/^(\d+)-(\d+)$/);
    if (range) {
      for (let i = Number.parseInt(range[1]); i <= Number.parseInt(range[2]); i++) addIndex(i);
    } else {
      addIndex(Number.parseInt(trimmed));
    }
  }
  return [...indices].sort((a, b) => a - b);
}
