import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import * as codeceptjs from 'codeceptjs';
import type { BrowserContext, Page } from 'playwright';
import { outputPath } from '../../../src/config.ts';
import type { PageObserver } from '../../../src/explorer.ts';
import type { WebPageState } from '../../../src/state-manager.ts';
import { Stats } from '../../../src/stats.ts';
import { TestStatus } from '../../../src/test-plan.ts';
import { type LogDestination, type TaggedLogEntry, addDestination, createDebug } from '../../../src/utils/logger.ts';
import { Screencast } from '../../../src/utils/screencast.ts';
import { fullPageScreenshot } from '../../../src/utils/screenshot.ts';
import { groupElements, pageTemplate, queryTemplate, stateKey, toCoverageElement } from './keys.ts';
import { COVERAGE_BINDING, COVERAGE_PROBE_OPTIONS, type PageSnapshot, type RawCoverageElement, coverageProbe } from './probe.ts';
import type { CoverageAction, CoverageGroup, CoverageRecord, HitRecord, StateRecord, TestRecord } from './schema.ts';

const debugLog = createDebug('explorbot:coverage');

const MAX_SHOTS_PER_STATE = 5;
const LOCATOR_ASSERTIONS = new Set(['seeElement', 'seeInField', 'seeCheckboxIsChecked', 'dontSeeInField', 'dontSeeCheckboxIsChecked']);
const TEXT_ASSERTIONS = new Set(['see', 'dontSee', 'dontSeeElement', 'seeInCurrentUrl', 'dontSeeInCurrentUrl']);

export class CoverageRecorder implements LogDestination, PageObserver {
  private context: BrowserContext | null = null;
  private helper: any = null;
  private label = '';
  private testId = 0;
  private activeTest: number | undefined;
  private lastState = '';
  private lastPlan = '';
  private inventories = new Set<string>();
  private pictured = new Map<string, { shots: number; keys: Set<string> }>();
  private onStepPassed = (step: any) => {
    this.recordCheck(step).catch((err: Error) => debugLog('check was not recorded:', err.message));
  };

  async start(helper: any): Promise<void> {
    const context: BrowserContext | undefined = helper?.browserContext;
    if (!context?.exposeBinding || context === this.context) return;

    try {
      await context.exposeBinding(COVERAGE_BINDING, ({ page, frame }, hit: PageHit) => this.recordHit(hit, page, frame !== page.mainFrame()));
      await context.addInitScript(coverageProbe, COVERAGE_PROBE_OPTIONS);
    } catch (err) {
      debugLog('coverage is not recorded:', err);
      return;
    }

    this.context = context;
    this.helper = helper;
    addDestination(this);
    codeceptjs.event.dispatcher.off(codeceptjs.event.step.passed, this.onStepPassed);
    codeceptjs.event.dispatcher.on(codeceptjs.event.step.passed, this.onStepPassed);
  }

  isEnabled(): boolean {
    return !!this.context;
  }

  write(entry: TaggedLogEntry): void {
    const [kind, payload] = entry.originalArgs || [];
    if (kind === 'test') this.recordTest(payload);
    if (kind === 'plan') this.recordPlan(payload);
  }

  async capture(page: Page, state?: WebPageState | null): Promise<void> {
    if (!this.context) return;

    try {
      const snapshot = await page.evaluate(coverageProbe, { ...COVERAGE_PROBE_OPTIONS, snapshot: true });
      if (!snapshot?.url.startsWith('http')) return;
      await this.recordState(page, snapshot, state);
    } catch (err) {
      debugLog('state was not recorded:', err);
    }
  }

  private async recordState(page: Page, snapshot: PageSnapshot, state?: WebPageState | null): Promise<void> {
    let region = snapshot.dialog;
    if (state?.overlay?.isOpen) region = state.overlay.name || state.overlay.type || region;

    const key = stateKey({ url: snapshot.url, h1: snapshot.h1, region });
    const elements = groupElements(snapshot.elements, snapshot.url);
    const record: StateRecord = {
      type: 'state',
      ts: Date.now(),
      key,
      query: queryTemplate(snapshot.url),
      page: pageTemplate(snapshot.url),
      url: snapshot.url,
      title: snapshot.title,
      h1: snapshot.h1,
      region,
      hash: state?.hash,
      size: snapshot.size,
      inventory: this.recordInventory(elements),
    };
    if (!snapshot.annotated) record.shot = await this.takeShot(page, key, elements);

    const identity = `${key} ${record.query} ${record.inventory}`;
    if (identity === this.lastState && !record.shot) return;
    this.lastState = identity;
    this.append(record);
  }

  private recordInventory(elements: CoverageGroup[]): string {
    const id = createHash('sha1').update(JSON.stringify(elements)).digest('hex').slice(0, 12);
    if (this.inventories.has(id)) return id;
    this.inventories.add(id);
    this.append({ type: 'inventory', ts: Date.now(), id, elements });
    return id;
  }

  private async takeShot(page: Page, key: string, elements: CoverageGroup[]): Promise<string | undefined> {
    if (!Stats.capabilities.screenshots || Screencast.isRecording(page)) return;
    let seen = this.pictured.get(key);
    if (!seen) {
      seen = { shots: 0, keys: new Set() };
      this.pictured.set(key, seen);
    }
    if (seen.shots >= MAX_SHOTS_PER_STATE) return;
    const visible = elements.filter((element) => element.boxes.length > 0);
    if (seen.shots && visible.every((element) => seen.keys.has(element.key))) return;

    const file = path.join(Stats.sessionName, `${this.pictured.size}-${seen.shots + 1}.jpg`);
    try {
      await fullPageScreenshot(page, path.join(coverageDir(), file), { type: 'jpeg', quality: 70, scale: 'css', timeout: 5000 });
    } catch (err) {
      debugLog('screenshot was not taken:', err);
      return;
    }

    seen.shots++;
    for (const element of visible) seen.keys.add(element.key);
    return file;
  }

  private recordHit(hit: PageHit, page: Page, framed: boolean): void {
    let url = hit.url;
    if (framed) {
      url = page.url();
      hit.element.area = 'iframe';
    }
    this.append({ type: 'hit', ts: Date.now(), action: hit.action, page: pageTemplate(url), test: this.activeTest, element: toCoverageElement(hit.element, url) });
  }

  private async recordCheck(step: any): Promise<void> {
    const name: string = step?.name || '';
    if (!LOCATOR_ASSERTIONS.has(name) && !TEXT_ASSERTIONS.has(name)) return;
    const page: Page | undefined = this.helper?.page;
    if (!page) return;

    const [target] = step.args || [];
    let subject = target;
    if (typeof target !== 'string') subject = JSON.stringify(target);
    const url = page.url();
    const record: HitRecord = { type: 'hit', ts: Date.now(), action: 'check', page: pageTemplate(url), test: this.activeTest, label: `${name} ${subject}` };

    if (LOCATOR_ASSERTIONS.has(name)) {
      const raw = await this.describeTarget(name, target).catch(() => null);
      if (raw) record.element = toCoverageElement(raw, url);
    }
    this.append(record);
  }

  private async describeTarget(assertion: string, target: any): Promise<RawCoverageElement | null> {
    let found = [];
    if (assertion === 'seeElement') found = await this.helper._locate(target);
    if (assertion !== 'seeElement') found = await this.helper._locateFields(target);
    if (!found.length) return null;
    return found[0].evaluate((el: Element) => (window as any).__explorbotCoverage?.describe(el) || null);
  }

  private recordTest(test: Omit<TestRecord, 'type' | 'ts' | 'id'>): void {
    if (test.status === TestStatus.IN_PROGRESS) this.activeTest = ++this.testId;
    if (!this.testId) return;
    const { scenario, status, result, priority, url, plan } = test;
    this.append({ type: 'test', ts: Date.now(), id: this.testId, scenario, status, result, priority, url, plan });
    if (test.status === TestStatus.DONE) this.activeTest = undefined;
  }

  private recordPlan(plan: { title: string; tests: { scenario: string; priority: string }[] }): void {
    const tests = plan.tests.map(({ scenario, priority }) => ({ scenario, priority }));
    const identity = JSON.stringify([plan.title, tests]);
    if (identity === this.lastPlan) return;
    this.lastPlan = identity;
    this.append({ type: 'plan', ts: Date.now(), title: plan.title, tests });
  }

  private append(record: CoverageRecord): void {
    const lines = [record];
    if (this.label !== Stats.sessionLabel()) {
      this.label = Stats.sessionLabel();
      const baseUrl = this.helper?.options?.url;
      lines.unshift({ type: 'session', ts: Date.now(), version: 1, name: Stats.sessionName, mode: Stats.mode, baseUrl });
    }
    try {
      mkdirSync(coverageDir(), { recursive: true });
      appendFileSync(path.join(coverageDir(), `${Stats.sessionName}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    } catch (err) {
      debugLog('record was not written:', err);
    }
  }
}

export function coverageDir(): string {
  return outputPath('coverage');
}

interface PageHit {
  action: CoverageAction;
  url: string;
  element: RawCoverageElement;
}
