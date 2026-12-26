import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { TestStatus } from '../../../src/test-plan.ts';
import type { Box, CoverageElement, CoverageGroup, CoverageHit, CoverageItem, CoverageRecord, CoverageReport, CoverageSession, CoverageState, CoverageTest, CoverageView, HitRecord, LevelCounts, SessionCounts, StateRecord, TestRecord, UnvisitedPage } from './schema.ts';

export const SHARED_PAGE = 'shared layout';

const MAX_VIEWS = 6;
const MAX_EXAMPLES = 5;
const SHARED_MIN_PAGES = 3;
const SHARED_MIN_RATIO = 0.5;

export function findJournals(source: string): string[] {
  if (!existsSync(source)) return [];
  if (statSync(source).isFile()) return [source];
  for (const dir of [source, path.join(source, 'coverage'), path.join(source, 'output', 'coverage')]) {
    if (!existsSync(dir)) continue;
    const files = readdirSync(dir).filter((file) => file.endsWith('.jsonl'));
    if (files.length) return files.sort().map((file) => path.join(dir, file));
  }
  return [];
}

export function journalName(file: string): string {
  return path.basename(file, '.jsonl');
}

export function readJournal(file: string): CoverageJournal {
  const records: CoverageRecord[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      break;
    }
  }
  return { name: journalName(file), dir: path.dirname(file), records };
}

export function buildCoverageReport(journals: CoverageJournal[], opts: { sessions?: string[] } = {}): CoverageReport {
  const usable = longestByName(journals).sort((a, b) => a.records[0].ts - b.records[0].ts);
  let scoped = usable;
  if (opts.sessions?.length) scoped = usable.filter((journal) => opts.sessions!.includes(journal.name));

  const builder = new ReportBuilder(scoped.map((journal) => journal.name));
  for (const journal of usable) builder.survey(journal);
  for (const journal of scoped) builder.readSession(journal);
  return builder.build();
}

export function mergeCoverageReports(reports: CoverageReport[]): CoverageReport {
  const owners = new Map<string, { report: CoverageReport; endedAt: number }>();
  for (const report of reports) {
    for (const { name, endedAt } of report.sessions) {
      const known = owners.get(name);
      if (known && known.endedAt >= endedAt) continue;
      owners.set(name, { report, endedAt });
    }
  }

  const builder = new ReportBuilder([...owners.keys()]);
  for (const report of [...reports].sort((a, b) => (a.sessions[0]?.startedAt || 0) - (b.sessions[0]?.startedAt || 0))) {
    const names = report.sessions.map((session) => session.name).filter((name) => owners.get(name)!.report === report);
    if (names.length) builder.readReport(report, new Set(names));
  }
  return builder.build();
}

export function coveredCount(counts: LevelCounts): number {
  return counts.tested + counts.checked;
}

export function viewsOf(report: CoverageReport): CoverageView[] {
  return report.states.flatMap((state) => state.views);
}

export function countLevels(elements: { skip?: string; hits: CoverageHit[] }[]): LevelCounts {
  const counts: LevelCounts = { total: 0, tested: 0, checked: 0, explored: 0, untested: 0, percent: 0 };
  for (const element of elements) {
    if (element.skip) continue;
    counts.total++;
    counts[coverageLevel(element.hits)]++;
  }
  if (counts.total) counts.percent = Math.round((coveredCount(counts) / counts.total) * 100);
  return counts;
}

class ReportBuilder {
  private sessions: CoverageSession[] = [];
  private tests: CoverageTest[] = [];
  private elements = new Map<string, ElementDraft>();
  private pages = new Map<string, PageDraft>();
  private states = new Map<string, StateDraft>();
  private transitions = new Map<string, TransitionDraft>();
  private assertions = new Map<string, AssertionDraft>();
  private pictures = new Map<string, Picture[]>();
  private pagesByKey = new Map<string, Set<string>>();
  private knownPages = new Set<string>();
  private names: string[];

  constructor(names: string[]) {
    this.names = names;
  }

  survey(journal: CoverageJournal): void {
    const inventories = inventoriesOf(journal);
    for (const record of journal.records) {
      if (record.type !== 'state') continue;
      const groups = inventories.get(record.inventory) || [];
      this.noteKeys(
        record.page,
        groups.map((group) => group.key)
      );
      if (record.shot) this.addPicture(stateId(record), { file: path.join(journal.dir, record.shot), session: journal.name, takenAt: record.ts, size: record.size, groups });
    }
  }

  readSession(journal: CoverageJournal): void {
    const inventories = inventoriesOf(journal);
    const tests = new Map<number, CoverageTest>();
    const planned = new Map<string, CoverageTest>();
    const session: CoverageSession = { name: journal.name, startedAt: journal.records[0].ts, endedAt: journal.records.at(-1)!.ts };
    this.sessions.push(session);

    let activeTest: string | undefined;
    let previous: string | undefined;
    let trigger: HitRecord | undefined;

    for (const record of journal.records) {
      if (record.type === 'session') {
        session.mode = record.mode || session.mode;
        session.baseUrl = record.baseUrl || session.baseUrl;
      }
      if (record.type === 'plan') {
        for (const { scenario, priority } of record.tests) {
          planned.set(`${record.title}|${scenario}`, { id: '', scenario, plan: record.title, priority, session: journal.name, result: 'not run' });
        }
      }
      if (record.type === 'test') {
        const test = readTest(record, journal.name, tests.get(record.id));
        tests.set(record.id, test);
        activeTest = test.id;
        if (record.status === TestStatus.DONE) activeTest = undefined;
      }
      if (record.type === 'hit') {
        this.readHit(record, journal.name);
        if (record.action !== 'check') trigger = record;
      }
      if (record.type === 'state') {
        const id = stateId(record);
        this.readState(record, inventories.get(record.inventory) || [], journal.name, activeTest, id !== previous);
        if (previous && id !== previous) this.addTransition(previous, id, triggerLabel(trigger), new Map([[journal.name, 1]]));
        previous = id;
        trigger = undefined;
      }
    }

    for (const test of tests.values()) planned.delete(`${test.plan}|${test.scenario}`);
    this.tests.push(...tests.values(), ...planned.values());
  }

  readReport(report: CoverageReport, names: Set<string>): void {
    const countsOf = (sessions: SessionCounts) => new Map(Object.entries(sessions).filter(([name]) => names.has(name)));
    const elements = new Map(report.elements.map((element) => [element.id, element]));
    const states = new Map(report.states.map((state) => [state.id, stateId(state)]));

    this.sessions.push(...report.sessions.filter((session) => names.has(session.name)));
    this.tests.push(...report.tests.filter((test) => names.has(test.session)));

    for (const { id, title, examples, tests, sessions } of report.pages) {
      const page = this.pageOf(id);
      page.title ||= title;
      addAll(page.examples, examples);
      addAll(page.tests, tests);
      addCounts(page.sessions, countsOf(sessions));
    }

    for (const element of report.elements) {
      for (const place of element.pages) {
        const draft = this.elementOf(place.id, { ...element, external: element.skip === 'external' });
        draft.count = Math.max(draft.count, place.count);
        if (!place.disabled) draft.disabled = false;
        addCounts(draft.sessions, countsOf(place.sessions));
        for (const hit of element.hits) {
          if (hit.page === place.id && names.has(hit.session)) addHit(draft.hits, hit);
        }
      }
    }

    for (const item of report.states) {
      const state = this.stateOf({ ...item, size: item.views[0].size });
      const keys = item.elements.map((id) => elements.get(id)!.key);
      this.noteKeys(item.page, keys);
      addAll(state.keys, keys);
      addAll(state.hashes, item.hashes);
      addAll(state.tests, item.tests);
      addCounts(state.sessions, countsOf(item.sessions));
      for (const { file, session = '', takenAt = 0, size, boxes } of item.views) {
        const groups = groupBoxes(boxes, elements);
        if (groups.length > state.groups.length) state.groups = groups;
        if (file) this.addPicture(state.id, { file, session, takenAt, size, groups });
      }
    }

    for (const { from, to, label, sessions } of report.transitions) this.addTransition(states.get(from)!, states.get(to)!, label, countsOf(sessions));
    for (const { page, label, tests, sessions } of report.assertions) this.addAssertion(page, label, tests, countsOf(sessions));
  }

  build(): CoverageReport {
    this.mergeQueryVariants();
    this.sessions.sort((a, b) => a.startedAt - b.startedAt);

    const shared = this.findShared();
    const elements = this.finishElements(shared);
    const states = this.finishStates(elements);
    const stateIds = new Map([...this.states.keys()].map((id, index) => [id, states[index].id]));
    const list = [...elements.values()];

    const pages = [...this.pages.values()].map((page) => ({
      id: page.id,
      title: page.title,
      examples: [...page.examples].slice(0, MAX_EXAMPLES),
      visits: sum(page.sessions),
      sessions: Object.fromEntries(page.sessions),
      tests: [...page.tests],
      coverage: countLevels(list.filter((element) => element.page === page.id)),
    }));

    return {
      version: 1,
      generatedAt: new Date().toISOString(),
      baseUrl: this.sessions.at(-1)?.baseUrl,
      coverage: countLevels(list),
      sessions: this.sessions,
      tests: this.sessions.flatMap(({ name }) => this.tests.filter((test) => test.session === name)),
      pages: pages.sort((a, b) => a.id.localeCompare(b.id)),
      states,
      elements: list,
      transitions: [...this.transitions.values()].map(({ from, to, label, sessions }) => ({ from: stateIds.get(from)!, to: stateIds.get(to)!, label, count: sum(sessions), sessions: Object.fromEntries(sessions) })),
      assertions: [...this.assertions.values()].map(({ page, label, tests, sessions }) => ({ page, label, count: sum(sessions), tests: [...tests], sessions: Object.fromEntries(sessions) })),
      unvisited: this.findUnvisited(list),
    };
  }

  private readState(record: StateRecord, groups: CoverageGroup[], session: string, test: string | undefined, arrived: boolean): void {
    const visits = new Map([[session, Number(arrived)]]);
    const page = this.pageOf(record.page);
    page.title ||= record.title;
    page.examples.add(record.url);
    addCounts(page.sessions, visits);
    if (test) page.tests.add(test);

    const state = this.stateOf(record);
    addCounts(state.sessions, visits);
    if (record.hash) state.hashes.add(record.hash);
    if (test) state.tests.add(test);
    if (groups.length > state.groups.length) state.groups = groups;

    for (const group of groups) {
      state.keys.add(group.key);
      const element = this.elementOf(record.page, group);
      element.count = Math.max(element.count, group.count);
      addCounts(element.sessions, new Map([[session, 1]]));
      if (!group.disabled) element.disabled = false;
    }
  }

  private readHit(record: HitRecord, session: string): void {
    const page = this.pageOf(record.page);
    addCounts(page.sessions, new Map([[session, 0]]));
    const tests: string[] = [];
    if (record.test) tests.push(testId(session, record.test));
    addAll(page.tests, tests);

    if (record.label) this.addAssertion(record.page, record.label, tests, new Map([[session, 1]]));
    if (!record.element) return;

    const element = this.elementOf(record.page, record.element);
    addCounts(element.sessions, new Map([[session, 0]]));
    if (!record.element.disabled) element.disabled = false;
    addHit(element.hits, { action: record.action, page: record.page, session, test: tests[0], count: 1 });
  }

  private addAssertion(page: string, label: string, tests: string[], sessions: Map<string, number>): void {
    if (!sessions.size) return;
    const id = [page, label].join('|');
    const assertion = this.assertions.get(id) || { page, label, tests: new Set(), sessions: new Map() };
    addAll(assertion.tests, tests);
    addCounts(assertion.sessions, sessions);
    this.assertions.set(id, assertion);
  }

  private addTransition(from: string, to: string, label: string, sessions: Map<string, number>): void {
    if (!sessions.size) return;
    const id = [from, to, label].join('|');
    const transition = this.transitions.get(id) || { from, to, label, sessions: new Map() };
    addCounts(transition.sessions, sessions);
    this.transitions.set(id, transition);
  }

  private addPicture(state: string, picture: Picture): void {
    if (!existsSync(picture.file!)) return;
    this.pictures.set(state, [...(this.pictures.get(state) || []), picture]);
  }

  private noteKeys(page: string, keys: string[]): void {
    this.knownPages.add(page);
    for (const key of keys) {
      if (!this.pagesByKey.has(key)) this.pagesByKey.set(key, new Set());
      this.pagesByKey.get(key)!.add(page);
    }
  }

  private mergeQueryVariants(): void {
    const kept: StateDraft[] = [];
    const renamed = new Map<string, string>();
    for (const state of [...this.states.values()].sort((a, b) => b.keys.size - a.keys.size)) {
      const base = kept.find((other) => other.key === state.key && [...state.keys].every((key) => other.keys.has(key)));
      if (!base) {
        kept.push(state);
        continue;
      }
      renamed.set(state.id, base.id);
      this.states.delete(state.id);
      if (state.url.length < base.url.length) base.url = state.url;
      addCounts(base.sessions, state.sessions);
      addAll(base.hashes, state.hashes);
      addAll(base.tests, state.tests);
      this.pictures.set(base.id, [...(this.pictures.get(base.id) || []), ...(this.pictures.get(state.id) || [])]);
    }

    const transitions = [...this.transitions.values()];
    this.transitions.clear();
    for (const { from, to, label, sessions } of transitions) {
      const [start, end] = [from, to].map((id) => renamed.get(id) || id);
      if (start !== end) this.addTransition(start, end, label, sessions);
    }
  }

  private pageOf(id: string): PageDraft {
    const known = this.pages.get(id);
    if (known) return known;
    const page: PageDraft = { id, title: '', examples: new Set(), sessions: new Map(), tests: new Set() };
    this.pages.set(id, page);
    return page;
  }

  private stateOf(source: StateSource): StateDraft {
    const id = stateId(source);
    const known = this.states.get(id);
    if (known) return known;
    const { key, query, page, url, title, h1, region, size } = source;
    const state: StateDraft = { id, key, query, page, url, title, h1, region, size, hashes: new Set(), sessions: new Map(), tests: new Set(), keys: new Set(), groups: [] };
    this.states.set(id, state);
    return state;
  }

  private elementOf(page: string, element: CoverageElement): ElementDraft {
    const id = elementId(page, element.key);
    const known = this.elements.get(id);
    if (known) return known;
    const { key, role, name, area, target, unnamed, external } = element;
    const draft: ElementDraft = { key, page, role, name, area, target, unnamed, external, count: 1, disabled: true, sessions: new Map(), hits: [] };
    this.elements.set(id, draft);
    return draft;
  }

  private findShared(): Set<string> {
    const shared = new Set<string>();
    for (const [key, { size }] of this.pagesByKey) {
      if (size >= SHARED_MIN_PAGES && size / this.knownPages.size >= SHARED_MIN_RATIO) shared.add(key);
    }
    return shared;
  }

  private finishElements(shared: Set<string>): Map<string, CoverageItem> {
    const items = new Map<string, CoverageItem>();
    for (const draft of this.elements.values()) {
      let page = draft.page;
      if (shared.has(draft.key)) page = SHARED_PAGE;
      const id = elementId(page, draft.key);
      let item = items.get(id);
      if (!item) {
        const { key, role, name, area, target, unnamed } = draft;
        item = { id: `e${items.size + 1}`, key, page, role, name, area, target, unnamed, count: 0, level: 'untested', skip: 'disabled', pages: [], hits: [] };
        items.set(id, item);
      }
      const place: CoverageItem['pages'][number] = { id: draft.page, count: draft.count, sessions: Object.fromEntries(draft.sessions) };
      if (draft.disabled) place.disabled = true;
      item.pages.push(place);
      item.count = Math.max(item.count, draft.count);
      item.hits.push(...draft.hits);
      item.level = coverageLevel(item.hits);
      if (!draft.disabled || item.hits.length) item.skip = undefined;
      if (draft.external) item.skip = 'external';
    }
    return items;
  }

  private finishStates(elements: Map<string, CoverageItem>): CoverageState[] {
    const idOf = (page: string, key: string) => (elements.get(elementId(page, key)) || elements.get(elementId(SHARED_PAGE, key)))!.id;

    return [...this.states.values()].map((state, index) => {
      const { key, query, page, url, title, h1, region } = state;
      return {
        id: `s${index + 1}`,
        key,
        query,
        page,
        url,
        title,
        h1,
        region,
        visits: sum(state.sessions),
        hashes: [...state.hashes],
        sessions: Object.fromEntries(state.sessions),
        tests: [...state.tests],
        elements: [...state.keys].map((elementKey) => idOf(page, elementKey)),
        views: this.pickViews(state).map(({ file, session, takenAt, size, groups }) => ({
          file,
          session,
          takenAt,
          size,
          boxes: groups.filter((group) => state.keys.has(group.key)).flatMap((group) => group.boxes.map((box) => ({ element: idOf(page, group.key), box }))),
        })),
      };
    });
  }

  private pickViews(state: StateDraft): Picture[] {
    const names = new Set(this.names);
    const candidates = [...(this.pictures.get(state.id) || [])].sort((a, b) => Number(names.has(b.session!)) - Number(names.has(a.session!)) || b.takenAt! - a.takenAt!);
    if (!candidates.length) return [{ size: state.size, groups: state.groups }];

    const missing = new Set(state.keys);
    const news = (picture: Picture) => picture.groups.filter((group) => group.boxes.length && missing.has(group.key)).length;
    const views: Picture[] = [];
    while (views.length < MAX_VIEWS && candidates.length) {
      let best = candidates[0];
      for (const candidate of candidates) {
        if (news(candidate) > news(best)) best = candidate;
      }
      if (views.length && !news(best)) break;
      views.push(best);
      candidates.splice(candidates.indexOf(best), 1);
      for (const group of best.groups) {
        if (group.boxes.length) missing.delete(group.key);
      }
    }
    return views;
  }

  private findUnvisited(elements: CoverageItem[]): UnvisitedPage[] {
    const unvisited = new Map<string, UnvisitedPage>();
    for (const element of elements) {
      if (!element.target || element.skip || this.pages.has(element.target)) continue;
      const page = unvisited.get(element.target) || { id: element.target, links: [], from: [] };
      page.links.push(element.id);
      page.from = [...new Set([...page.from, ...element.pages.map((place) => place.id)])];
      unvisited.set(element.target, page);
    }
    return [...unvisited.values()].sort((a, b) => b.from.length - a.from.length);
  }
}

function coverageLevel(hits: CoverageHit[]): CoverageItem['level'] {
  if (hits.some((hit) => hit.test && hit.action !== 'check')) return 'tested';
  if (hits.some((hit) => hit.test)) return 'checked';
  if (hits.length) return 'explored';
  return 'untested';
}

function longestByName(journals: CoverageJournal[]): CoverageJournal[] {
  const longest = new Map<string, CoverageJournal>();
  for (const journal of journals) {
    if (journal.records.length <= (longest.get(journal.name)?.records.length || 0)) continue;
    longest.set(journal.name, journal);
  }
  return [...longest.values()];
}

function inventoriesOf(journal: CoverageJournal): Map<string, CoverageGroup[]> {
  const inventories = new Map<string, CoverageGroup[]>();
  for (const record of journal.records) {
    if (record.type === 'inventory') inventories.set(record.id, record.elements);
  }
  return inventories;
}

function readTest(record: TestRecord, session: string, known?: CoverageTest): CoverageTest {
  const { scenario, plan, priority, url } = record;
  const test: CoverageTest = { startedAt: record.ts, ...known, id: testId(session, record.id), scenario, plan, priority, url, session, result: 'unfinished' };
  if (record.status !== TestStatus.DONE) return test;
  test.result = record.result || 'unfinished';
  test.durationMs = record.ts - test.startedAt!;
  return test;
}

function stateId(state: { key: string; query: string }): string {
  return [state.key, state.query].filter(Boolean).join(' ? ');
}

function testId(session: string, id: number): string {
  return `${session}#${id}`;
}

function elementId(page: string, key: string): string {
  return `${page}|${key}`;
}

function triggerLabel(trigger?: HitRecord): string {
  if (!trigger?.element) return '';
  const { role, name } = trigger.element;
  return `${trigger.action} ${role} "${name}"`;
}

function addHit(hits: CoverageHit[], hit: CoverageHit): void {
  const same = hits.find((known) => known.action === hit.action && known.session === hit.session && known.test === hit.test);
  if (same) {
    same.count += hit.count;
    return;
  }
  hits.push({ ...hit });
}

function addAll<T>(target: Set<T>, values: Iterable<T>): void {
  for (const value of values) target.add(value);
}

function addCounts(target: Map<string, number>, source: Map<string, number>): void {
  for (const [name, count] of source) target.set(name, (target.get(name) || 0) + count);
}

function sum(counts: Map<string, number>): number {
  return [...counts.values()].reduce((total, count) => total + count, 0);
}

function groupBoxes(boxes: CoverageView['boxes'], elements: Map<string, CoverageItem>): BoxGroup[] {
  const groups = new Map<string, BoxGroup>();
  for (const { element, box } of boxes) {
    const { key } = elements.get(element)!;
    if (!groups.has(key)) groups.set(key, { key, boxes: [] });
    groups.get(key)!.boxes.push(box);
  }
  return [...groups.values()];
}

interface PageDraft {
  id: string;
  title: string;
  examples: Set<string>;
  sessions: Map<string, number>;
  tests: Set<string>;
}

type StateSource = Pick<StateRecord, 'key' | 'query' | 'page' | 'url' | 'title' | 'h1' | 'region' | 'size'>;

interface StateDraft extends StateSource {
  id: string;
  hashes: Set<string>;
  sessions: Map<string, number>;
  tests: Set<string>;
  keys: Set<string>;
  groups: BoxGroup[];
}

interface ElementDraft extends CoverageElement {
  page: string;
  count: number;
  sessions: Map<string, number>;
  hits: CoverageHit[];
}

interface TransitionDraft {
  from: string;
  to: string;
  label: string;
  sessions: Map<string, number>;
}

interface AssertionDraft {
  page: string;
  label: string;
  tests: Set<string>;
  sessions: Map<string, number>;
}

interface BoxGroup {
  key: string;
  boxes: Box[];
}

interface Picture {
  file?: string;
  session?: string;
  takenAt?: number;
  size: [width: number, height: number];
  groups: BoxGroup[];
}

interface CoverageJournal {
  name: string;
  dir: string;
  records: CoverageRecord[];
}
