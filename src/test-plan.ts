import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { ActionResult } from './action-result.ts';
import { listSitePlanDirs } from './global-config.ts';
import { WebPageState } from './state-manager.ts';
import { createDebug, pluralize, tag } from './utils/logger.ts';
import { truncateMiddle } from './utils/strings.ts';
import { parsePlanFromMarkdown, planToAiContext, savePlanToMarkdown, savePlansToMarkdown } from './utils/test-plan-markdown.ts';
import { uniqSessionName } from './utils/unique-names.ts';
import { extractStatePath } from './utils/url-matcher.ts';

export const TestResult = {
  PASSED: 'passed',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

export type TestResultType = (typeof TestResult)[keyof typeof TestResult] | null;

export const TestStatus = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  DONE: 'done',
} as const;

export type TestStatusType = (typeof TestStatus)[keyof typeof TestStatus];

export interface Note {
  message: string;
  status?: TestResultType;
  startTime: number;
  endTime: number;
  screenshot?: string;
  log?: string;
  observation?: boolean;
}

export class ActiveNote {
  private task: Task;
  startTime: number;
  message: string;
  status?: TestResultType;
  screenshot?: string;
  log?: string;

  constructor(task: Task, message: string, status?: TestResultType) {
    this.task = task;
    this.startTime = performance.now();
    this.message = message;
    this.status = status;
  }

  commit(finalStatus?: TestResultType): void {
    const endTime = performance.now();
    this.task.finishNote(this, endTime, finalStatus);
  }

  getMessage(): string {
    return this.message;
  }

  getStartTime(): number {
    return this.startTime;
  }
}

export type SettledStatus = 'passed' | 'failed' | 'unverified' | 'contradiction';

export class SettledExpectation {
  constructor(
    readonly text: string,
    readonly status: SettledStatus,
    readonly evidence?: string,
    readonly resolution?: string
  ) {}

  get failed(): boolean {
    return this.status === 'failed';
  }

  get contradicted(): boolean {
    return this.status === 'contradiction';
  }

  resolve(status: SettledStatus, resolution: string): SettledExpectation {
    return new SettledExpectation(this.text, status, this.evidence, resolution);
  }
}

export interface StepData {
  text: string;
  duration?: number;
  status?: string;
  error?: string;
  log?: string;
  artifacts?: string[];
  noteStartTime?: number;
}

export class Task {
  id: string;
  description: string;
  notes: Record<string, Note>;
  steps: Record<string, StepData>;
  states: WebPageState[];
  startUrl: string;
  verification?: Verification;
  protected timestampCounter = 0;
  private activeNote?: ActiveNote;

  constructor(description: string, startUrl = '') {
    this.id = `${createHash('md5').update(description).digest('hex').slice(0, 8)}_${Date.now().toString(36)}`;
    this.description = description;
    this.notes = {};
    this.steps = {};
    this.states = [];
    this.startUrl = startUrl;
  }

  startNote(message: string, status?: TestResultType): ActiveNote {
    if (this.activeNote) {
      this.activeNote.commit();
    }
    const note = new ActiveNote(this, message, status);
    this.activeNote = note;
    return note;
  }

  finishNote(activeNote: ActiveNote, endTime: number, finalStatus?: TestResultType): void {
    const timestamp = `${activeNote.getStartTime()}_${this.timestampCounter++}`;
    this.notes[timestamp] = {
      message: activeNote.getMessage(),
      status: finalStatus || activeNote.status,
      startTime: activeNote.getStartTime(),
      endTime,
      screenshot: activeNote.screenshot,
      log: activeNote.log,
    };
    this.activeNote = undefined;
  }

  getPrintableNotes(): string[] {
    return Object.values(this.notes).map((n) => {
      return `${n.status?.toUpperCase() || ''} ${n.message}`.trim();
    });
  }

  notesToString(): string {
    return this.getPrintableNotes()
      .map((n) => `- ${n}`)
      .join('\n');
  }

  addNote(message: string, status: TestResultType = null, screenshot?: string, log?: string): void {
    const isDuplicate = Object.values(this.notes).some((note) => note.message === message && note.status === status && note.log === log);
    if (isDuplicate) return;

    const now = performance.now();
    const timestamp = `${now}_${this.timestampCounter++}`;
    this.notes[timestamp] = { message, status, startTime: now, endTime: now, screenshot, log };
  }

  addObservation(message: string): void {
    const isDuplicate = Object.values(this.notes).some((note) => note.message === message);
    if (isDuplicate) return;

    const now = performance.now();
    this.notes[`${now}_${this.timestampCounter++}`] = { message, status: TestResult.FAILED, startTime: now, endTime: now, observation: true };
  }

  addUrlNote(state: UrlNoteState, prevState?: { title?: string; h1?: string; h2?: string }): void {
    const fullUrl = state.fullUrl || state.url;
    if (!fullUrl) return;

    let label: string | undefined;
    if (state.title && state.title !== prevState?.title) label = state.title;
    else if (state.h1 && state.h1 !== prevState?.h1) label = state.h1;
    else if (state.h2 && state.h2 !== prevState?.h2) label = state.h2;
    else label = state.title || state.h1 || state.h2;

    if (!label) return;

    this.addNote(`Navigated to ${label}`, TestResult.PASSED, state.screenshotFile, fullUrl);
  }

  addState(state: WebPageState): void {
    this.states.push(state);
  }

  addStep(text: string, duration?: number, status?: string, error?: string, log?: string, artifacts?: string[]): void {
    const timestamp = `${performance.now()}_${this.timestampCounter++}`;
    this.steps[timestamp] = { text, duration, status, error, log, artifacts, noteStartTime: this.activeNote?.getStartTime() };
  }

  setActiveNoteScreenshot(screenshotFile?: string): void {
    if (!this.activeNote || !screenshotFile) return;
    this.activeNote.screenshot = screenshotFile;
  }

  setVerification(message: string, status: TestResultType, state?: UrlNoteState): void {
    this.verification ||= { message: '', status: null, details: [] };
    this.verification.message = message;
    this.verification.status = status;
    if (!state) return;
    if (state.screenshotFile) this.verification.screenshot = state.screenshotFile;
    const fullUrl = state.fullUrl || state.url;
    if (fullUrl) this.verification.url = fullUrl;
    this.verification.pageLabel = state.title || state.h1 || state.h2 || undefined;
  }

  addVerificationDetail(detail: string): void {
    if (!detail) return;
    this.verification ||= { message: '', status: null, details: [] };
    this.verification.details.push(detail);
  }

  getLog(): Array<{ type: 'step' | 'note' | 'artifact'; content: string; timestamp: number }> {
    const merged: Record<string, { type: 'step' | 'note' | 'artifact'; content: string }> = {};

    for (const [key, stepData] of Object.entries(this.steps)) {
      merged[key] = { type: 'step', content: stepData.text };
    }

    for (const [key, note] of Object.entries(this.notes)) {
      merged[key] = { type: 'note', content: note.message };
    }

    return Object.entries(merged)
      .map(([timestampKey, item]) => ({
        ...item,
        timestamp: Number.parseFloat(timestampKey.split('_')[0]),
      }))
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  getLogString(): string {
    return this.getLog()
      .map((item) => `${item.type === 'step' ? '  ' : ''}${item.content}`)
      .join('\n');
  }

  getRunResult(): 'success' | 'partial' | 'failed' {
    const hasPassedNotes = Object.values(this.notes).some((n) => n.status === TestResult.PASSED);
    return hasPassedNotes ? 'partial' : 'failed';
  }
}

export const TEST_PRIORITIES = ['critical', 'important', 'high', 'normal', 'low'] as const;
export type TestPriority = (typeof TEST_PRIORITIES)[number];
export const PRIORITY_ORDER: Record<TestPriority, number> = { critical: 0, important: 1, high: 2, normal: 3, low: 4 };

export function parsePriority(value: string | undefined): TestPriority {
  return (TEST_PRIORITIES as readonly string[]).includes(value || '') ? (value as TestPriority) : 'normal';
}

export class Test extends Task {
  scenario: string;
  sessionName?: string;
  status: TestStatusType;
  result: TestResultType;
  priority: TestPriority;
  expected: string[];
  plannedSteps: string[];
  plan?: Plan;
  summary: string;
  artifacts: Record<string, string>;
  generatedCode?: string;
  style?: string;
  explicitTools: string[] = [];
  planIteration = 0;
  enabled = true;
  startTime?: number;
  endTime?: number;
  resetCount = 0;
  appliedExperience: AppliedExperience[] = [];
  preparedData: string[] = [];
  propChecks = 0;
  propsInterrupted = 0;

  constructor(scenario: string, priority: TestPriority, expectedOutcome: string | string[], startUrl: string, plannedSteps: string[] = []) {
    super(scenario, startUrl);
    this.scenario = scenario;
    this.status = TestStatus.PENDING;
    this.result = null;
    this.sessionName = uniqSessionName();
    this.priority = priority;
    this.expected = Array.isArray(expectedOutcome) ? expectedOutcome : [expectedOutcome];
    this.plannedSteps = plannedSteps;
    this.artifacts = {};
    this.summary = '';
  }

  getVisitedUrls({ localOnly = false }: { localOnly?: boolean } = {}): string[] {
    if (this.plan && !localOnly) {
      return this.plan.tests.flatMap((t) => t.getVisitedUrls({ localOnly: true }));
    }
    return [...new Set([this.startUrl, ...this.states.map((s) => s.url)].filter((value): value is string => Boolean(value) && value.trim() !== ''))];
  }

  applyExperience(recipes: AppliedExperience[]): void {
    for (const recipe of recipes) {
      if (this.appliedExperience.some((applied) => applied.content === recipe.content)) continue;
      this.appliedExperience.push(recipe);
    }
  }

  getAppliedExperience(state: ActionResult): string[] {
    return this.appliedExperience.filter((recipe) => state.isRelevantExperienceRecord({ url: recipe.url })).map((recipe) => recipe.content);
  }

  addArtifact(artifact?: string): void {
    if (!artifact) return;
    const timestamp = `${performance.now()}_${this.timestampCounter++}`;
    this.artifacts[timestamp] = artifact;
  }

  get hasFinished(): boolean {
    return this.status === TestStatus.DONE || this.isComplete();
  }

  get isSuccessful(): boolean {
    return this.hasFinished && this.result === TestResult.PASSED;
  }

  get hasFailed(): boolean {
    return this.hasFinished && this.result === TestResult.FAILED;
  }

  get isSkipped(): boolean {
    return this.hasFinished && this.result === TestResult.SKIPPED;
  }

  getCheckedNotes(): Note[] {
    return Object.values(this.notes).filter((n) => !!n.status);
  }

  getCheckedExpectations(): string[] {
    return this.expected.filter((expectation) => {
      return Object.values(this.notes).some((note) => note.message === expectation && !!note.status);
    });
  }

  hasAchieved(expectation: string): boolean {
    return Object.values(this.notes).some((note) => note.message === expectation && note.status === TestResult.PASSED);
  }

  hasAchievedAny(): boolean {
    return this.expected.some((expectation) => this.hasAchieved(expectation));
  }

  getRunResult(): 'success' | 'partial' | 'failed' {
    if (this.isSuccessful) return 'success';
    if (this.hasAchievedAny()) return 'partial';
    return super.getRunResult();
  }

  hasAchievedAll(): boolean {
    return this.expected.every((expectation) => this.hasAchieved(expectation));
  }

  isComplete(): boolean {
    return this.expected.every((expectation) => {
      return Object.values(this.notes).some((note) => note.message === expectation && !!note.status);
    });
  }

  start(): void {
    this.status = TestStatus.IN_PROGRESS;
    this.startTime = performance.now();
    this.addNote(`Test started. Session name: ${this.sessionName}`);
    this.plan?.notifyChange();
    this.reportStatus();
  }

  finish(result: TestResultType = TestResult.FAILED): void {
    this.status = TestStatus.DONE;
    this.result = result;
    this.endTime = performance.now();
    this.plan?.notifyChange();
    this.reportStatus();
  }

  getDurationMs(): number | null {
    if (this.startTime != null && this.endTime != null) return this.endTime - this.startTime;
    return null;
  }

  getRemainingExpectations(): string[] {
    const achieved = this.getCheckedExpectations();
    return this.expected.filter((e) => !achieved.includes(e));
  }

  private reportStatus(): void {
    tag('data').log('test', {
      scenario: this.scenario,
      status: this.status,
      result: this.result,
      priority: this.priority,
      sessionName: this.sessionName,
      url: this.startUrl,
      plan: this.plan?.title,
    });
  }

  override getLog(): Array<{ type: 'step' | 'note' | 'artifact'; content: string; timestamp: number }> {
    const merged: Record<string, { type: 'step' | 'note' | 'artifact'; content: string }> = {};

    for (const [key, stepData] of Object.entries(this.steps)) {
      merged[key] = { type: 'step', content: stepData.text };
    }

    for (const [key, note] of Object.entries(this.notes)) {
      merged[key] = { type: 'note', content: note.message };
    }

    for (const [key, artifact] of Object.entries(this.artifacts)) {
      merged[key] = { type: 'artifact', content: artifact };
    }

    return Object.entries(merged)
      .map(([timestampKey, item]) => ({
        ...item,
        timestamp: Number.parseFloat(timestampKey.split('_')[0]),
      }))
      .sort((a, b) => a.timestamp - b.timestamp);
  }
}

type PlanChangeListener = (tests: Test[]) => void;

export class Plan {
  title: string;
  tests: Test[] = [];
  url?: string;
  filePath?: string;
  iteration = 0;
  parentPlan?: Plan;
  private changeListeners: PlanChangeListener[] = [];

  constructor(title: string) {
    this.title = title;
    if (title.startsWith('/')) this.url = title;
  }

  nextIteration(): void {
    this.iteration++;
  }

  addTest(test: Test): void {
    if (this.tests.some((t) => t.scenario.toLowerCase() === test.scenario.toLowerCase())) return;
    test.plan = this;
    test.planIteration = this.iteration;
    this.tests.push(test);
    this.notifyChange();
  }

  removeTest(test: Test): void {
    const idx = this.tests.indexOf(test);
    if (idx === -1) return;
    this.tests.splice(idx, 1);
    test.plan = undefined;
    this.notifyChange();
  }

  onTestsChange(listener: PlanChangeListener): () => void {
    this.changeListeners.push(listener);
    return () => {
      const index = this.changeListeners.indexOf(listener);
      if (index > -1) this.changeListeners.splice(index, 1);
    };
  }

  notifyChange(): void {
    for (const listener of this.changeListeners) {
      listener(this.tests);
    }
    tag('data').log('plan', {
      title: this.title,
      url: this.url,
      tests: this.tests.map((test) => ({ scenario: test.scenario, status: test.status, result: test.result, priority: test.priority })),
    });
  }

  getAllTests(): Test[] {
    if (!this.parentPlan) return this.tests;
    return [...this.parentPlan.tests, ...this.tests];
  }

  listTests(): Test[] {
    return [...this.tests];
  }

  getPendingTests(): Test[] {
    return this.tests.filter((test) => test.status === 'pending' && test.enabled).sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
  }

  get startUrl(): string | undefined {
    return this.url || this.tests[0]?.startUrl;
  }

  get isComplete(): boolean {
    return this.tests.length > 0 && this.tests.every((test) => test.hasFinished);
  }

  get allSuccessful(): boolean {
    return this.tests.length > 0 && this.tests.every((test) => test.isSuccessful);
  }

  get allFailed(): boolean {
    return this.tests.length > 0 && this.tests.every((test) => test.hasFailed);
  }

  updateStatus(): void {}

  static listFiles(plansDir: string): PlanFile[] {
    if (!existsSync(plansDir)) return [];

    const files = readdirSync(plansDir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => {
        const filePath = path.join(plansDir, file);
        const modifiedAt = statSync(filePath).mtimeMs;
        const plan = readPlanFile(filePath, modifiedAt);
        return {
          name: file,
          path: filePath,
          modifiedAt,
          title: plan.title,
          url: extractStatePath(plan.startUrl || ''),
          testCount: plan.tests.length,
          label: '',
        };
      })
      .sort((left, right) => right.modifiedAt - left.modifiedAt);

    if (files.length === 0) return files;

    const nameWidth = Math.min(MAX_PLAN_NAME_WIDTH, Math.max(...files.map((file) => file.name.length)));
    const urlWidth = Math.min(MAX_PLAN_URL_WIDTH, Math.max(...files.map((file) => file.url.length)));
    for (const file of files) {
      const name = truncateMiddle(file.name, nameWidth).padEnd(nameWidth);
      const url = truncateMiddle(file.url, urlWidth).padEnd(urlWidth);
      file.label = `${name}  ${url}  ${file.testCount} ${pluralize(file.testCount, 'test')}`;
    }
    return files;
  }

  static resolveFile(file: string, plansDir?: string): string | null {
    const names = [file];
    if (!file.endsWith('.md')) names.push(`${file}.md`);

    const dirs = [process.cwd()];
    if (plansDir) dirs.push(plansDir);
    if (!plansDir) dirs.push(...listSitePlanDirs());

    for (const dir of dirs) {
      const filePath = names.map((name) => path.resolve(dir, name)).find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
      if (filePath) return filePath;
    }
    return null;
  }

  static loadFromFile(file: string, plansDir?: string): Plan | null {
    const filePath = Plan.resolveFile(file, plansDir);
    if (!filePath) return null;
    const loaded = parsePlanFromMarkdown(filePath);
    loaded.filePath = filePath;
    return loaded;
  }

  static fromMarkdown(filePath: string): Plan {
    return parsePlanFromMarkdown(filePath);
  }

  saveToMarkdown(filePath: string): void {
    savePlanToMarkdown(this, filePath);
  }

  static saveMultipleToMarkdown(plans: Plan[], filePath: string): void {
    savePlansToMarkdown(plans, filePath);
  }

  getVisitedPages(): WebPageState[] {
    const visitedStates = this.tests.flatMap((test) => test.states).filter((state) => state.url !== this.url);
    const uniqueStates = new Map<string, WebPageState>();

    for (const state of visitedStates) {
      if (!uniqueStates.has(state.url)) {
        uniqueStates.set(state.url, state);
      }
    }

    return Array.from(uniqueStates.values());
  }

  merge(otherPlan: Plan): Plan {
    const mergedTitle = this.title && otherPlan.title ? `${this.title} + ${otherPlan.title}` : this.title || otherPlan.title || 'Merged Plan';

    const mergedUrl = this.url || otherPlan.url;

    const mergedTests = [...this.tests];

    // Add tests from other plan, avoiding duplicates based on scenario
    for (const otherTest of otherPlan.tests) {
      const isDuplicate = mergedTests.some((test) => test.scenario === otherTest.scenario && test.startUrl === otherTest.startUrl);

      if (!isDuplicate) {
        mergedTests.push(otherTest);
      }
    }

    const mergedPlan = new Plan(mergedTitle);
    for (const test of mergedTests) {
      mergedPlan.addTest(test);
    }
    if (mergedUrl) {
      mergedPlan.url = mergedUrl;
    }

    return mergedPlan;
  }

  toAiContext(options?: { skipSteps?: boolean }): string {
    return planToAiContext(this, options);
  }
}

interface Verification {
  message: string;
  status: TestResultType;
  screenshot?: string;
  url?: string;
  pageLabel?: string;
  details: string[];
}

interface UrlNoteState {
  url?: string;
  fullUrl?: string;
  title?: string;
  h1?: string;
  h2?: string;
  screenshotFile?: string;
}

interface AppliedExperience {
  url: string;
  content: string;
}

export interface PlanFile {
  name: string;
  path: string;
  modifiedAt: number;
  title: string;
  url: string;
  testCount: number;
  label: string;
}

const debugLog = createDebug('explorbot:test-plan');
const MAX_PLAN_NAME_WIDTH = 38;
const MAX_PLAN_URL_WIDTH = 26;
const planFileCache = new Map<string, { modifiedAt: number; plan: Plan }>();

function readPlanFile(filePath: string, modifiedAt: number): Plan {
  const cached = planFileCache.get(filePath);
  if (cached?.modifiedAt === modifiedAt) return cached.plan;

  let plan = new Plan(path.basename(filePath));
  try {
    plan = parsePlanFromMarkdown(filePath);
  } catch (error) {
    debugLog(`Failed to read plan file ${filePath}:`, error);
  }
  planFileCache.set(filePath, { modifiedAt, plan });
  return plan;
}
