import figureSet from 'figures';
import { tag } from '../../../../src/utils/logger.ts';
import type { TimeBudget } from '../../../../src/utils/time-budget.ts';
import { getStyles } from '../ai/chief/styles.ts';
import { ApiCommand } from './api-command.ts';

export class ExploreCommand extends ApiCommand {
  name = 'explore';
  description = 'Full cycle: plan, execute tests, re-plan. Use * to cover many endpoints, or the base endpoint for all of them';
  result: ExploreResult = { tests: 0, passed: 0, failed: 0 };
  maxTests?: number;
  budget?: TimeBudget;
  private stopLogged = false;

  async execute(endpoint: string): Promise<void> {
    const styles = this.runStyles();
    const endpoints = this.bot.expandEndpoints(endpoint);
    const specEndpoints = this.bot.describeEndpoints(endpoints);
    if (specEndpoints) tag('info').log(`Endpoints from spec (${endpoints.length}):\n${specEndpoints}`);

    for (const [index, target] of endpoints.entries()) {
      if (this.isDone()) break;
      let runStyles = [styles[index % styles.length]];
      if (endpoints.length === 1) runStyles = styles;
      if (endpoints.length > 1) tag('info').log(`Endpoint ${index + 1}/${endpoints.length}: ${target}`);

      for (const style of runStyles) {
        if (this.isDone()) break;
        await this.runStyle(target, style);
      }
      if (this.isDone()) break;
    }

    tag('info').log(`${figureSet.tick} ${this.result.tests} tests completed: ${this.result.passed} passed, ${this.result.failed} failed`);
  }

  private runStyles(): string[] {
    const available = Object.keys(getStyles());
    const wanted = this.bot.getOptions().styles;
    if (!wanted) return available;

    const unknown = wanted.filter((style) => !available.includes(style));
    if (unknown.length) {
      throw new Error(`Unknown planning style(s): ${unknown.join(', ')}. Available: ${available.join(', ')}`);
    }
    return wanted;
  }

  private async runStyle(endpoint: string, style: string): Promise<void> {
    tag('info').log(`Planning style: ${style}`);

    const plan = await this.bot.plan(endpoint, { style, fresh: true });
    if (!plan?.tests.length) {
      tag('warning').log(`No tests generated for style: ${style}`);
      return;
    }

    for (const test of plan.getPendingTests()) {
      if (this.isDone()) break;
      const outcome = await this.bot.runTest(test);
      this.result.tests++;
      if (outcome.success) this.result.passed++;
      else this.result.failed++;
    }

    this.bot.savePlan(style);
  }

  private isDone(): boolean {
    let reason = '';
    if (this.maxTests && this.result.tests >= this.maxTests) reason = `Reached ${this.maxTests} test(s)`;
    if (!reason && this.budget?.spent()) reason = `Time budget reached after ${this.result.tests} test(s)`;
    if (!reason) return false;
    if (!this.stopLogged) tag('info').log(`${reason}: stopping new work and finishing the session`);
    this.stopLogged = true;
    return true;
  }
}

export interface ExploreResult {
  tests: number;
  passed: number;
  failed: number;
}
