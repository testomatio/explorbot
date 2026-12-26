import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MergeCommand } from '../../boat/coverage/src/commands/merge-command.ts';
import { readCoverageFile, writeCoverageFile } from '../../boat/coverage/src/coverage-file.ts';
import { groupElements, pageTemplate, queryTemplate, stateKey } from '../../boat/coverage/src/keys.ts';
import { SHARED_PAGE, buildCoverageReport, findJournals, mergeCoverageReports, readJournal } from '../../boat/coverage/src/report.ts';

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'coverage-report-'));
  dirs.push(dir);
  return dir;
}

function control(name: string, target?: string) {
  let role = 'button';
  if (target) role = 'link';
  return { key: `${role}||${name}`, role, name, area: '', target, count: 1, boxes: [[0, 0, 10, 10]] };
}

function visit(url: string, names: string[], ts: number, extra: Record<string, unknown> = {}) {
  const inventory = `i${ts}`;
  const state = { type: 'state', ts, key: stateKey({ url, h1: 'Page' }), query: queryTemplate(url), page: pageTemplate(url), url, title: '', h1: 'Page', size: [100, 100], inventory, ...extra };
  return [{ type: 'inventory', ts, id: inventory, elements: names.map((name) => control(name)) }, state];
}

function journal(name: string, records: any[]) {
  return { name, dir: '/nowhere', records: [{ type: 'session', ts: records[0].ts - 1, version: 1, name }, ...records] } as any;
}

describe('coverage report', () => {
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('merges the use of one element from several sessions', () => {
    const run = (name: string, ts: number, result: string) =>
      journal(name, [...visit('http://app.test/a', ['Save', 'Delete'], ts), { type: 'test', ts, id: 1, scenario: name, status: 'in_progress' }, { type: 'hit', ts, action: 'click', page: '/a', test: 1, element: control('Save') }, { type: 'test', ts, id: 1, scenario: name, status: 'done', result }]);
    const report = buildCoverageReport([run('first', 10, 'passed'), run('second', 20, 'failed')]);

    const save = report.elements.find((element) => element.name === 'Save')!;
    expect(save.level).toBe('tested');
    expect(save.hits.map((hit) => [hit.session, hit.test])).toEqual([
      ['first', 'first#1'],
      ['second', 'second#1'],
    ]);
    expect(report.coverage).toMatchObject({ total: 2, tested: 1, untested: 1, percent: 50 });
    expect(report.tests.map((test) => test.result)).toEqual(['passed', 'failed']);
  });

  it('keeps a query variant as its own state only when it shows other controls', () => {
    const report = buildCoverageReport([journal('run', [...visit('http://app.test/a', ['Save', 'Filter'], 10), ...visit('http://app.test/a?q=none', ['Filter'], 20), ...visit('http://app.test/a?tab=log', ['Clear log'], 30)])]);

    expect(report.states.map((state) => [state.url, state.visits])).toEqual([
      ['http://app.test/a', 2],
      ['http://app.test/a?tab=log', 1],
    ]);
    expect(report.transitions).toHaveLength(1);
  });

  it('counts controls found on most pages once', () => {
    const pages = ['a', 'b', 'c'].flatMap((name, index) => visit(`http://app.test/${name}`, ['Log out', name], index + 1));
    const report = buildCoverageReport([journal('run', pages)]);

    expect(report.coverage.total).toBe(4);
    const shared = report.elements.find((element) => element.name === 'Log out')!;
    expect(shared.page).toBe(SHARED_PAGE);
    expect(shared.pages.map((page) => page.id)).toEqual(['/a', '/b', '/c']);
  });

  it('borrows a screenshot from another session but not its coverage', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'old.jpg'), '');
    const older = journal('older', [...visit('http://app.test/a', ['Save'], 10, { shot: 'old.jpg' }), { type: 'hit', ts: 11, action: 'click', page: '/a', element: control('Save') }]);
    older.dir = dir;
    const report = buildCoverageReport([older, journal('newer', visit('http://app.test/a', ['Save'], 20))], { sessions: ['newer'] });

    expect(report.sessions.map((session) => session.name)).toEqual(['newer']);
    expect(report.elements[0].level).toBe('untested');
    expect(report.states[0].views[0]).toMatchObject({ file: path.join(dir, 'old.jpg'), session: 'older' });
  });

  it('counts a recording found in two output folders once', () => {
    const used = { type: 'hit', ts: 11, action: 'click', page: '/a', element: control('Save') };
    const early = journal('run', visit('http://app.test/a', ['Save'], 10));
    const full = journal('run', [...visit('http://app.test/a', ['Save'], 10), used]);
    const report = buildCoverageReport([early, full, early]);

    expect(report.sessions).toHaveLength(1);
    expect(report.elements[0].hits).toMatchObject([{ action: 'click', count: 1 }]);
  });

  it('merges coverage files that share a session into the report of all recordings', () => {
    const [first, both, second] = ['first', 'both', 'second'].map((name, index) => {
      const ts = (index + 1) * 10;
      return journal(name, [...visit('http://app.test/a', ['Save', name], ts), ...visit(`http://app.test/${name}`, ['Open'], ts + 1), { type: 'hit', ts: ts + 2, action: 'click', page: '/a', element: control('Save') }]);
    });
    const merged = mergeCoverageReports([buildCoverageReport([first, both]), buildCoverageReport([both, second])]);

    const { generatedAt, ...whole } = buildCoverageReport([first, both, second]);
    expect(merged).toMatchObject(whole);
    expect(merged.elements.find((element) => element.name === 'Save')!.hits).toHaveLength(3);
  });

  it('merges coverage files with their screenshots', () => {
    const root = tempDir();
    for (const [index, name] of ['first', 'second'].entries()) {
      const recorded = journal(name, visit(`http://app.test/${name}`, [name], index + 1, { shot: '1-1.jpg' }));
      recorded.dir = tempDir();
      writeFileSync(path.join(recorded.dir, '1-1.jpg'), name);
      writeCoverageFile(buildCoverageReport([recorded]), path.join(root, name));
    }
    new MergeCommand().execute([path.join(root, 'first', 'coverage.json'), path.join(root, 'second', 'coverage.json')], { output: path.join(root, 'first') });

    const merged = readCoverageFile(path.join(root, 'first', 'coverage.json'));
    expect(merged.sessions.map((session) => session.name)).toEqual(['first', 'second']);
    expect(merged.states.map((state) => readFileSync(state.views[0].file!, 'utf8'))).toEqual(['first', 'second']);
  });

  it('merges a coverage file that came without its screenshots', () => {
    const root = tempDir();
    const recorded = journal('run', visit('http://app.test/a', ['Save'], 1, { shot: '1-1.jpg' }));
    recorded.dir = tempDir();
    writeFileSync(path.join(recorded.dir, '1-1.jpg'), '');
    writeCoverageFile(buildCoverageReport([recorded]), root);
    rmSync(path.join(root, 'screenshots'), { recursive: true });
    new MergeCommand().execute([path.join(root, 'coverage.json')], { output: path.join(root, 'merged') });

    const [view] = readCoverageFile(path.join(root, 'merged', 'coverage.json')).states[0].views;
    expect(view.file).toBeUndefined();
    expect(view.boxes).toHaveLength(1);
    expect(existsSync(path.join(root, 'merged', 'screenshots'))).toBe(false);
  });

  it('refuses to merge a file that is not a coverage file', () => {
    const file = path.join(tempDir(), 'package.json');
    writeFileSync(file, '{"version":"1.0.0"}');
    expect(() => readCoverageFile(file)).toThrow('is not a coverage file');
    expect(() => readCoverageFile(`${file}.missing`)).toThrow('Cannot read');
  });

  it('reads journals from an output folder and stops at a torn last line', () => {
    const dir = tempDir();
    mkdirSync(path.join(dir, 'coverage'));
    writeFileSync(path.join(dir, 'coverage', 'run.jsonl'), `${JSON.stringify({ type: 'session', ts: 1, name: 'run' })}\n{"type":"sta`);

    const files = findJournals(dir);
    expect(files).toHaveLength(1);
    expect(readJournal(files[0]).records).toHaveLength(1);
    expect(findJournals(path.join(dir, 'missing'))).toEqual([]);
  });

  it('gives form fields with numbers their own identity but not counters', () => {
    const raw = (tag: string, name: string) => ({ tag, name, area: '', box: null });
    const groups = groupElements([raw('input', 'Address line 1'), raw('input', 'Address line 2'), raw('button', 'Inbox (3)'), raw('button', 'Inbox (4)')], 'http://app.test/');
    expect(groups.map((group) => group.count)).toEqual([1, 1, 2]);
  });
});
