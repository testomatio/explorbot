import { existsSync, readFileSync } from 'node:fs';
import { ActionResult } from '../action-result.ts';
import { outputPath } from '../config.ts';
import type Explorer from '../explorer.ts';
import { type PropFailure, type PropOutcome, PropsChecker, eventTarget, propFailure } from '../props-checker.ts';
import type { PropRecord, PropsTracker } from '../props-tracker.ts';
import type { Reporter } from '../reporter.ts';
import type { ActionEvent, StateManager, WebPageState } from '../state-manager.ts';
import { Plan, Test, TestResult } from '../test-plan.ts';
import { ariaChanges, diffAriaSnapshots } from '../utils/aria.ts';
import { tag } from '../utils/logger.ts';
import { isDynamicSegment } from '../utils/url-matcher.ts';
import type { Agent } from './agent.ts';
import type { Historian } from './historian.ts';
import { JUDGE_PAGE_CAP, type Judge } from './judge.ts';

const MAX_CANDIDATES = 15;

export class Sentinel implements Agent {
  emoji = '🛡️';
  private checker: PropsChecker | null = null;
  private pending = new Set<Promise<void>>();
  private failed = new Set<string>();
  private claims = new Map<string, Promise<boolean | null>>();
  private conditions = new Map<string, Promise<boolean | null>>();
  private records = new Map<string, Record<string, PropRecord>>();
  private changed = new Set<string>();
  private suite = new Plan('Props');
  private warned = false;

  constructor(
    private explorer: Explorer,
    private stateManager: StateManager,
    private tracker: PropsTracker,
    private reporter: Reporter,
    private historian: Historian,
    private judge?: Judge
  ) {}

  async watch(): Promise<boolean> {
    const documents = await this.tracker.load();
    if (!documents.length) return false;
    this.checker = new PropsChecker(documents);
    this.stateManager.onAction((event) => this.observe(event));
    this.explorer.onTestFinish((test) => this.settle());
    tag('info').log(`Checking properties from ${documents.length} props file(s)`);
    return true;
  }

  async settle(): Promise<void> {
    await Promise.all(this.pending);
    for (const file of this.changed) {
      const records = this.records.get(file)!;
      this.tracker.writeRecords(file, records);
      this.historian.recordProps(file, records);
    }
    this.changed.clear();
  }

  private observe(event: ActionEvent): void {
    const test = this.explorer.activeTest;
    const result = this.checker!.check(event);
    count(test, result.checked);
    for (const failure of result.failures) this.fail(failure, test);
    for (const outcome of result.passes) this.pass(outcome);
    for (const outcome of result.pending) this.track(this.decide(outcome, test));
  }

  private track(work: Promise<void>): void {
    this.pending.add(work);
    work.finally(() => this.pending.delete(work));
  }

  private async decide(outcome: PropOutcome, test: Test | null): Promise<void> {
    if (!this.judge) {
      if (!this.warned) tag('warning').log('No decision model configured: properties with "when" or "then" sentences are skipped');
      this.warned = true;
      return;
    }
    const record = this.record(outcome);
    const { when, then } = outcome.property;
    if (typeof when === 'string' && !(await this.applies(outcome, record, when))) return;
    const problems = [...outcome.problems];
    if (typeof then === 'string') {
      const holds = await this.claim(outcome, then);
      if (holds === null) {
        tag('warning').log(`${outcome.title} — needs review: the decision model could not decide`);
        test?.addNote(`${outcome.title}: needs review, the decision model could not decide`);
        return;
      }
      if (!holds) problems.push(`"${then}" does not hold`);
    }
    count(test, 1);
    if (problems.length) {
      this.fail(propFailure(outcome, problems.join('; ')), test);
      return;
    }
    if (typeof then === 'string' && !record.assertion) record.assertion = await this.pickAssertion(outcome, then);
    this.pass(outcome);
  }

  private async applies(outcome: PropOutcome, record: PropRecord, when: string): Promise<boolean> {
    const target = eventTarget(outcome.event, outcome.action.after);
    if (record.yes.includes(target)) return true;
    if (record.no.includes(target)) return false;
    const key = `${outcome.key}:${target}`;
    if (!this.conditions.has(key)) this.conditions.set(key, this.judge!.assert(when, evidence(outcome, outcome.action.before)));
    const answer = await this.conditions.get(key)!;
    if (answer === null) return false;
    if (record.yes.includes(target) || record.no.includes(target)) return answer;
    if (answer) record.yes.push(target);
    if (!answer) record.no.push(target);
    this.changed.add(outcome.file);
    return answer;
  }

  private claim(outcome: PropOutcome, then: string): Promise<boolean | null> {
    const key = `${outcome.key}:${outcome.action.after?.hash}`;
    if (!this.claims.has(key)) {
      const before = ActionResult.fromState(outcome.action.before || ({} as WebPageState)).ariaSnapshot;
      const after = ActionResult.fromState(outcome.action.after || ({} as WebPageState)).ariaSnapshot;
      this.claims.set(key, this.judge!.assert(then, { ...evidence(outcome, outcome.action.after), changes: diffAriaSnapshots(before, after).text, ...screenshot(outcome.action.after) }));
    }
    return this.claims.get(key)!;
  }

  private async pickAssertion(outcome: PropOutcome, then: string): Promise<string | undefined> {
    const candidates = assertionCandidates(outcome.action);
    if (!candidates.length) return undefined;
    const state = evidence(outcome, outcome.action.after);
    if (candidates.length === 1) {
      const fits = await this.judge!.assert(`This CodeceptJS assertion verifies the claim "${then}": ${candidates[0]}`, state);
      if (fits) return candidates[0];
      return undefined;
    }
    const index = await this.judge!.pick(`Which CodeceptJS assertion verifies the claim "${then}"?`, candidates, state);
    if (!index) return undefined;
    return candidates[index - 1];
  }

  private record(outcome: PropOutcome): PropRecord {
    let records = this.records.get(outcome.file);
    if (!records) {
      records = this.tracker.readRecords(outcome.file);
      this.records.set(outcome.file, records);
    }
    records[outcome.key] ||= { title: outcome.title, passes: [], yes: [], no: [] };
    const record = records[outcome.key];
    record.title = outcome.title;
    record.scope = outcome.scope;
    record.property = outcome.property;
    return record;
  }

  private pass(outcome: PropOutcome): void {
    const record = this.record(outcome);
    const hash = outcome.action.after?.hash;
    this.changed.add(outcome.file);
    if (!hash || record.passes.includes(hash)) return;
    record.passes.push(hash);
  }

  private fail(failure: PropFailure, test: Test | null): void {
    tag('warning').log(`${failure.title} — ${failure.message}`);
    if (!test || this.failed.has(failure.title)) return;
    this.failed.add(failure.title);
    const prop = new Test(failure.title, test.priority, failure.message, test.startUrl);
    prop.plan = this.suite;
    prop.notes = { ...test.notes };
    prop.steps = { ...test.steps };
    prop.states = [...test.states];
    prop.startTime = test.startTime;
    prop.summary = failure.message;
    prop.addNote(failure.message, TestResult.FAILED, failure.state?.screenshotFile);
    prop.finish(TestResult.FAILED);
    this.reporter.reportTest(prop, { 'Origin test': test.scenario, screenshotFile: failure.state?.screenshotFile });
  }
}

function count(test: Test | null, checks: number): void {
  if (test) test.propChecks += checks;
}

function evidence(outcome: PropOutcome, state: WebPageState | null): Record<string, unknown> {
  if (!state) return { action: eventTarget(outcome.event, null) };
  return { action: eventTarget(outcome.event, state), url: state.url, title: state.title, page: ActionResult.fromState(state).getCompactARIA().slice(0, JUDGE_PAGE_CAP) };
}

function screenshot(state: WebPageState | null): Record<string, string> {
  if (!state?.screenshotFile) return {};
  const path = outputPath('states', state.screenshotFile);
  if (!existsSync(path)) return {};
  return { screenshot: `data:image/png;base64,${readFileSync(path).toString('base64')}` };
}

function assertionCandidates(action: ActionEvent): string[] {
  const before = ActionResult.fromState(action.before || ({} as WebPageState)).ariaSnapshot;
  const after = ActionResult.fromState(action.after || ({} as WebPageState)).ariaSnapshot;
  const { added, removed } = ariaChanges(before, after);
  const candidates = [...added.map((element) => `I.seeElement(${JSON.stringify(element)})`), ...removed.map((element) => `I.dontSeeElement(${JSON.stringify(element)})`)];
  const path = action.after?.url;
  if (path && path !== action.before?.url) {
    const segments = path.split('/');
    const dynamic = segments.findIndex((segment) => segment && isDynamicSegment(segment));
    let prefix = path;
    if (dynamic > 0) prefix = segments.slice(0, dynamic).join('/');
    if (prefix.length > 1) candidates.push(`I.seeInCurrentUrl(${JSON.stringify(prefix)})`);
  }
  return candidates.slice(0, MAX_CANDIDATES);
}
