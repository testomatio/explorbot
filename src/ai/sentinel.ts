import { existsSync, readFileSync } from 'node:fs';
import { ActionResult, type NetworkCall } from '../action-result.ts';
import { outputPath } from '../config.ts';
import type { PageSample, PropertyViolation } from '../explorer.ts';
import type Explorer from '../explorer.ts';
import { type PropFailure, type PropOutcome, type PropWindow, PropsChecker, checkLines, eventTarget, propFailure } from '../props-checker.ts';
import type { PropRecord, PropsTracker } from '../props-tracker.ts';
import type { Reporter } from '../reporter.ts';
import type { ActionEvent, StateManager, WebPageState } from '../state-manager.ts';
import { Plan, Test, TestResult } from '../test-plan.ts';
import { ariaChanges, ariaNamesByRole, diffAriaSnapshots } from '../utils/aria.ts';
import { tag } from '../utils/logger.ts';
import { isDynamicSegment, matchesUrl } from '../utils/url-matcher.ts';
import type { Agent } from './agent.ts';
import type { Historian } from './historian.ts';
import { JUDGE_PAGE_CAP, type Judge } from './judge.ts';

const MAX_CANDIDATES = 15;
const SAMPLE_INTERVAL = 250;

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
  private windows = new Set<OpenWindow>();
  private sampler: ReturnType<typeof setInterval> | null = null;
  private groups = new Map<string, OpenWindow[]>();
  private triggers = 0;
  private scriptChecks: (() => number) | null = null;
  private scriptChecksSeen = 0;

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
    const scripts = this.tracker.scripts;
    if (!documents.length && !scripts.length) return false;
    let replaced = new Set<string>();
    if (scripts.length) {
      this.scriptChecks = await this.explorer.loadProperties(scripts, (violation) => this.violated(violation));
      if (this.scriptChecks) replaced = this.tracker.recordedKeys();
      if (this.scriptChecks) tag('info').log(`Checking properties from ${scripts.length} JS props file(s)`);
      if (!this.scriptChecks) tag('warning').log(`JS props need CodeceptJS with the properties plugin: ${scripts.length} JS props file(s) skipped`);
    }
    this.checker = new PropsChecker(documents, replaced);
    this.stateManager.onAction((event) => this.observe(event));
    this.explorer.onTestFinish((test) => this.settle(test));
    if (documents.length) tag('info').log(`Checking properties from ${documents.length} props file(s)`);
    return true;
  }

  async settle(test?: Test): Promise<void> {
    for (const window of this.windows) this.interrupt(window);
    if (test && this.scriptChecks) {
      const total = this.scriptChecks();
      count(test, total - this.scriptChecksSeen);
      this.scriptChecksSeen = total;
    }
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
    for (const window of this.windows) {
      window.requests.push(...event.requests);
      if (event.after) this.observeSample(window, event.after);
    }
    const trigger = ++this.triggers;
    for (const window of result.windows) this.open(window, test, trigger);
  }

  private open(prop: PropWindow, test: Test | null, trigger: number): void {
    const first = prop.action.after;
    if (!first) return;
    const window: OpenWindow = { prop, test, startedAt: performance.now(), samples: [], requests: [...prop.action.requests], timer: null };
    const group = `${trigger}:${prop.ms}`;
    const members = this.groups.get(group);
    if (members) {
      members.push(window);
      window.timer = members[0].timer;
    }
    if (!members) {
      this.groups.set(group, [window]);
      window.timer = setTimeout(() => this.close(group), prop.ms);
    }
    this.windows.add(window);
    this.observeSample(window, first);
    this.sampler ||= setInterval(() => this.sampleAll(), SAMPLE_INTERVAL);
  }

  private async sampleAll(): Promise<void> {
    const sample = await this.explorer.sample();
    if (!sample) return;
    const state = sampleState(sample);
    for (const window of this.windows) this.observeSample(window, state);
  }

  private observeSample(window: OpenWindow, state: WebPageState): void {
    if (!this.windows.has(window)) return;
    if (window.prop.scope && !matchesUrl(window.prop.scope, state.url)) {
      this.interrupt(window);
      return;
    }
    const aria = ActionResult.fromState(state).ariaSnapshot || '';
    const last = window.samples.at(-1);
    if (last && last.url === state.url && last.aria === aria) return;
    const scripted = checkLines(window.prop.property.check);
    let checked: Promise<string[]> | null = null;
    if (scripted.length) checked = this.explorer.runChecks(scripted);
    window.samples.push({ at: performance.now() - window.startedAt, url: state.url, aria, problems: window.prop.check(state), checked });
  }

  private interrupt(window: OpenWindow): void {
    this.stop(window);
    for (const [group, members] of this.groups) {
      const rest = members.filter((member) => member !== window);
      if (rest.length === members.length) continue;
      if (!rest.length && window.timer) clearTimeout(window.timer);
      if (!rest.length) this.groups.delete(group);
      if (rest.length) this.groups.set(group, rest);
    }
    if (window.test) window.test.propsInterrupted++;
    tag('debug').log(`${window.prop.title} — interrupted`);
  }

  private stop(window: OpenWindow): void {
    this.windows.delete(window);
    if (this.windows.size || !this.sampler) return;
    clearInterval(this.sampler);
    this.sampler = null;
  }

  private close(group: string): void {
    const windows = this.groups.get(group) ?? [];
    this.groups.delete(group);
    this.track(this.verdicts(windows));
  }

  private async verdicts(windows: OpenWindow[]): Promise<void> {
    const last = await this.explorer.sample(windows.some((window) => typeof window.prop.property.then === 'string'));
    for (const window of windows) {
      if (last) this.observeSample(window, sampleState(last));
      this.stop(window);
    }
    for (const window of windows) {
      for (const sample of window.samples) {
        if (!sample.checked) continue;
        sample.problems = [...(sample.problems ?? []), ...(await sample.checked)];
      }
    }
    const ready: OpenWindow[] = [];
    for (const window of windows) {
      const problems = windowProblems(window);
      if (problems === undefined) continue;
      window.problems = problems;
      const { when, then } = window.prop.property;
      const sentences = typeof when === 'string' || typeof then === 'string';
      if (!sentences) {
        this.conclude(window, undefined);
        continue;
      }
      if (!this.judge) {
        this.warnNoJudge();
        continue;
      }
      if (typeof when === 'string' && !(await this.applies(window.prop, this.record(window.prop), when))) continue;
      if (typeof then !== 'string') {
        this.conclude(window, undefined);
        continue;
      }
      ready.push(window);
    }
    if (!ready.length) return;
    const questions = Object.fromEntries(ready.map((window, index) => [`q${index}`, windowQuestion(window)]));
    const answers = await this.judge!.assertAll(questions, windowEvidence(ready[0], last));
    for (const [index, window] of ready.entries()) this.conclude(window, answers[`q${index}`]);
  }

  private conclude(window: OpenWindow, holds: boolean | null | undefined): void {
    const { prop, test } = window;
    if (holds === null) {
      this.needsReview(prop, test);
      return;
    }
    const problems = [...window.problems!];
    if (holds === false) problems.push(`"${prop.property.then}" ${failedClaim(prop)}`);
    count(test, 1);
    if (problems.length) {
      this.fail(propFailure(prop, problems.join('; ')), test);
      return;
    }
    this.pass(prop);
  }

  private warnNoJudge(): void {
    if (!this.warned) tag('warning').log('No decision model configured: properties with "when" or "then" sentences are skipped');
    this.warned = true;
  }

  private violated(violation: PropertyViolation): void {
    this.fail({ title: `PROP: ${violation.property}`, message: violation.message, state: this.stateManager.getCurrentState() }, this.explorer.activeTest);
  }

  private track(work: Promise<void>): void {
    this.pending.add(work);
    work.finally(() => this.pending.delete(work));
  }

  private async decide(outcome: PropOutcome, test: Test | null): Promise<void> {
    const record = this.record(outcome);
    const { when, then } = outcome.property;
    if ((typeof when === 'string' || typeof then === 'string') && !this.judge) this.warnNoJudge();
    if (typeof when === 'string' && !this.judge) return;
    if (typeof when === 'string' && !(await this.applies(outcome, record, when))) return;
    const problems = [...outcome.problems];
    const scripted = checkLines(outcome.property.check);
    if (scripted.length) problems.push(...(await this.explorer.runChecks(scripted)));
    if (typeof then === 'string' && this.judge) {
      const holds = await this.claim(outcome, then);
      if (holds === null) {
        this.needsReview(outcome, test);
        return;
      }
      if (!holds) problems.push(`"${then}" does not hold`);
    }
    count(test, 1);
    if (problems.length) {
      this.fail(propFailure(outcome, problems.join('; ')), test);
      return;
    }
    if (typeof then === 'string' && this.judge && !record.assertion) record.assertion = await this.pickAssertion(outcome, then);
    this.pass(outcome);
  }

  private needsReview(outcome: PropOutcome, test: Test | null): void {
    tag('warning').log(`${outcome.title} — needs review: the decision model could not decide`);
    test?.addNote(`${outcome.title}: needs review, the decision model could not decide`);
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

function windowProblems(window: OpenWindow): string[] | undefined {
  const { prop, samples } = window;
  const problems: string[] = [];
  const after = prop.afterProblem(window.requests);
  if (after === undefined) return undefined;
  if (after) problems.push(after);
  const checked = samples.filter((sample) => sample.problems);
  if (!checked.length) return problems;
  if (prop.mode === 'within') {
    if (checked.some((sample) => !sample.problems!.length)) return problems;
    problems.push(`within ${prop.property.within}: ${checked.at(-1)!.problems!.join('; ')}`);
    return problems;
  }
  const broken = checked.find((sample) => sample.problems!.length);
  if (broken) problems.push(`at +${(broken.at / 1000).toFixed(1)}s of ${prop.property.during}: ${broken.problems!.join('; ')}`);
  return problems;
}

function windowQuestion(window: OpenWindow): string {
  const { prop } = window;
  if (prop.mode === 'within') return `Did this become true at some point during the ${prop.property.within} after the action: "${prop.property.then}"?`;
  return `Was this true the whole time during the ${prop.property.during} after the action: "${prop.property.then}"?`;
}

function failedClaim(prop: PropWindow): string {
  if (prop.mode === 'within') return `did not happen within ${prop.property.within}`;
  return `did not hold during ${prop.property.during}`;
}

function windowEvidence(window: OpenWindow, last: PageSample | null): Record<string, unknown> {
  const first = window.prop.action.after!;
  const evidenceState: Record<string, unknown> = { ...evidence(window.prop, first), changes: timeline(window.samples), ...screenshot(first) };
  if (last?.screenshot) evidenceState.lastScreenshot = `data:image/png;base64,${last.screenshot}`;
  return evidenceState;
}

function timeline(samples: WindowSample[]): string {
  const lines: string[] = [];
  for (let index = 1; index < samples.length; index++) {
    const previous = samples[index - 1];
    const sample = samples[index];
    const at = `+${(sample.at / 1000).toFixed(1)}s`;
    if (sample.url !== previous.url) lines.push(`${at} navigated to ${sample.url}`);
    const { added, removed } = ariaChanges(previous.aria, sample.aria);
    if (added.length) lines.push(`${at} appeared: ${added.map(describeElement).join(', ')}`);
    if (removed.length) lines.push(`${at} disappeared: ${removed.map(describeElement).join(', ')}`);
  }
  if (!lines.length) return 'no changes';
  const text = lines.join('\n');
  if (text.length <= JUDGE_PAGE_CAP) return text;
  const half = Math.floor(JUDGE_PAGE_CAP / 2);
  return `${text.slice(0, half)}\n…\n${text.slice(-half)}`;
}

function describeElement(element: { role: string; name: string }): string {
  return `${element.role} "${element.name}"`;
}

function sampleState(sample: PageSample): WebPageState {
  const url = new URL(sample.url);
  const dialogs = ariaNamesByRole(sample.ariaSnapshot);
  const dialog = [...(dialogs.dialog ?? []), ...(dialogs.alertdialog ?? [])][0];
  const state = { url: url.pathname + url.search + url.hash, fullUrl: sample.url, title: sample.title, ariaSnapshot: sample.ariaSnapshot } as WebPageState;
  if (dialog) state.overlay = { isOpen: true, name: dialog } as WebPageState['overlay'];
  return state;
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

interface WindowSample {
  at: number;
  url: string;
  aria: string;
  problems: string[] | null;
  checked: Promise<string[]> | null;
}

interface OpenWindow {
  prop: PropWindow;
  test: Test | null;
  startedAt: number;
  samples: WindowSample[];
  requests: NetworkCall[];
  timer: ReturnType<typeof setTimeout> | null;
  problems?: string[];
}
