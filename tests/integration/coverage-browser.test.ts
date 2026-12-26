import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type Browser, type Page, chromium } from 'playwright';
import { readCoverageFile, writeCoverageFile } from '../../boat/coverage/src/coverage-file.ts';
import { CoverageRecorder, coverageDir } from '../../boat/coverage/src/recorder.ts';
import { buildCoverageReport, findJournals, readJournal } from '../../boat/coverage/src/report.ts';
import { CoverageRecordSchema, type CoverageReport, CoverageReportSchema } from '../../boat/coverage/src/schema.ts';
import { ConfigParser, setOutputDir } from '../../src/config.ts';
import { tag } from '../../src/utils/logger.ts';
import { Screencast } from '../../src/utils/screencast.ts';

const row = (id: number, name: string) => `<tr><td><input type="checkbox" aria-label="Pick ${name}"></td><td><a href="/tasks/${id}">${name}</a></td><td><button>Archive</button></td></tr>`;

const TASKS = `<title>Tasks</title>
<nav><ul><li><a href="/tasks">Tasks</a></li><li><a href="/billing">Billing</a></li><li><a href="/team">Team</a></li></ul></nav>
<main>
  <h1>Tasks</h1>
  <label for="find">Find</label><input id="find">
  <label>Owner <select><option>Anyone</option><option>Me</option></select></label>
  <label><input type="checkbox"> Only open</label>
  <table><tbody>${row(1, 'Fix login')}${row(2, 'Add search')}${row(3, 'Ship report')}</tbody></table>
  <div id="menu" style="cursor:pointer">More options</div>
  <input type="submit" value="Refresh">
  <button disabled>Export</button>
  <div style="height:40px;overflow:auto"><div style="height:400px"></div><button>Below the fold</button></div>
  <a href="https://elsewhere.test/">Elsewhere</a>
  <button id="open" onclick="document.querySelector('dialog').showModal()">New task</button>
  <dialog><h2>New task</h2><input aria-label="Title"><button onclick="this.closest('dialog').close()">Save</button></dialog>
</main>`;

const TASK = '<title>Task</title><main><h1>One task</h1><button>Close task</button><a href="/tasks">Back</a></main>';

describe('Coverage recorded in a browser', () => {
  let browser: Browser;
  let page: Page;
  let server: ReturnType<typeof Bun.serve>;
  let dir: string;
  let report: CoverageReport;
  let recorder: CoverageRecorder;

  const element = (name: string, pageId = '/tasks') => report.elements.find((item) => item.name === name && item.page === pageId);

  beforeAll(async () => {
    ConfigParser.setupTestConfig();
    dir = mkdtempSync(path.join(tmpdir(), 'coverage-'));
    setOutputDir(dir);
    server = Bun.serve({
      port: 0,
      fetch: (request) => {
        let body = TASKS;
        if (/\d$/.test(new URL(request.url).pathname)) body = TASK;
        return new Response(body, { headers: { 'content-type': 'text/html' } });
      },
    });
    browser = await chromium.launch();
    const context = await browser.newContext();
    page = await context.newPage();

    recorder = new CoverageRecorder();
    const base = server.url.origin;
    await recorder.start({ browserContext: context, page, options: { url: base } });

    await page.goto(`${base}/tasks`);
    await recorder.capture(page);
    await page.getByLabel('Find').fill('before any test');

    const test = { scenario: 'Open a task', priority: 'high', plan: 'Tasks', url: '/tasks' };
    tag('data').log('plan', { title: 'Tasks', url: '/tasks', tests: [test, { scenario: 'Never started', priority: 'low' }] });
    tag('data').log('test', { ...test, status: 'in_progress' });
    await page.locator('select').selectOption('Me');
    await page.getByText('Only open').click();
    await page.locator('#menu').click();
    await page.locator('xpath=//tr[2]//button').click();
    await page.locator('#open').click();
    await recorder.capture(page);
    await page.getByLabel('Title').fill('Written');
    await page.getByRole('button', { name: 'Save' }).click();
    await recorder.capture(page);
    await page.getByRole('link', { name: 'Add search' }).click();
    await page.waitForURL('**/tasks/2');
    await recorder.capture(page);
    tag('data').log('test', { ...test, status: 'done', result: 'passed' });
    await page.goto(`${base}/tasks/3?ref=mail`);
    await recorder.capture(page);

    report = buildCoverageReport(findJournals(coverageDir()).map(readJournal));
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    server?.stop(true);
    rmSync(dir, { recursive: true, force: true });
    ConfigParser.resetForTesting();
  });

  it('credits the element that received the event, whatever located it', () => {
    expect(element('Archive')).toMatchObject({ level: 'tested', count: 3, hits: [{ action: 'click', count: 1 }] });
    expect(element('More options')).toMatchObject({ level: 'tested', role: 'clickable' });
    expect(element('Owner')).toMatchObject({ level: 'tested', hits: [{ action: 'select', count: 1 }] });
    expect(element('Title')).toMatchObject({ level: 'tested', area: 'dialog New task', hits: [{ action: 'fill', count: 1 }] });
  });

  it('counts one edit once, even when the field loses focus during a later test', () => {
    expect(element('Find')?.hits).toEqual([{ action: 'fill', page: '/tasks', session: report.sessions[0].name, count: 1 }]);
  });

  it('counts a click on a label once, for its control', () => {
    expect(element('Only open')).toMatchObject({ role: 'checkbox', hits: [{ action: 'click', count: 1 }] });
  });

  it('separates use outside a test from use in a test', () => {
    expect(element('Find')?.level).toBe('explored');
    expect(element('Billing')?.level).toBe('untested');
    expect(element('Refresh')).toMatchObject({ role: 'button', level: 'untested' });
  });

  it('groups repeated rows but not menu items', () => {
    expect(report.elements.filter((item) => item.role === 'checkbox' && item.count === 3)).toHaveLength(1);
    expect(element('Fix login')).toMatchObject({ target: '/tasks/{id}', count: 3, level: 'tested' });
    expect(report.elements.filter((item) => item.area === 'navigation').map((item) => item.name)).toEqual(['Tasks', 'Billing', 'Team']);
  });

  it('leaves external and always disabled elements out of the total', () => {
    expect(element('Elsewhere')?.skip).toBe('external');
    expect(element('Export')?.skip).toBe('disabled');
    expect(report.coverage.total).toBe(report.elements.filter((item) => !item.skip).length);
  });

  it('places a box only where the element can be seen', () => {
    const boxed = new Set(report.states.flatMap((state) => state.views.flatMap((view) => view.boxes.map((box) => box.element))));
    expect(boxed.has(element('More options')!.id)).toBe(true);
    expect(boxed.has(element('Below the fold')!.id)).toBe(false);

    const dialog = report.states.find((state) => state.region === 'New task')!;
    const shown = dialog.views.flatMap((view) => view.boxes.map((box) => report.elements.find((item) => item.id === box.element)!.name));
    expect(shown.sort()).toEqual(['Save', 'Title']);
  });

  it('merges addresses of one page and names what led there', () => {
    expect(report.pages.map((item) => item.id)).toEqual(['/tasks', '/tasks/{id}']);
    expect(report.states.map((state) => state.region).filter(Boolean)).toEqual(['New task']);
    const labels = report.transitions.map((item) => item.label);
    expect(labels).toContain('click button "New task"');
    expect(labels).toContain('click link "Add search"');
  });

  it('reports what was never reached', () => {
    expect(report.unvisited.map((item) => item.id).sort()).toEqual(['/billing', '/team']);
    expect(report.tests.map((test) => [test.scenario, test.result])).toEqual([
      ['Open a task', 'passed'],
      ['Never started', 'not run'],
    ]);
  });

  it('takes no screenshot of a page while its video is recorded', async () => {
    const lastState = () => readJournal(findJournals(coverageDir())[0]).records.findLast((record) => record.type === 'state')!;
    const reveal = (name: string) => page.evaluate((text) => document.querySelector('main')!.append(Object.assign(document.createElement('button'), { textContent: text })), name);

    const screencast = new Screencast(page, path.join(dir, 'test.webm'));
    await screencast.start();
    await reveal('During the video');
    await recorder.capture(page);
    expect(lastState()).toMatchObject({ page: '/tasks/{id}' });
    expect(lastState()).not.toHaveProperty('shot');

    await screencast.stop();
    await reveal('After the video');
    await recorder.capture(page);
    expect(lastState()).toHaveProperty('shot');
  });

  it('writes only what the schema declares', () => {
    const [recording] = findJournals(coverageDir());
    const records = readJournal(recording).records;
    expect(records.map((record) => CoverageRecordSchema.parse(record))).toEqual(records);
    expect(new Set(records.map((record) => record.type)).size).toBe(CoverageRecordSchema.options.length);
    expect(CoverageReportSchema.parse(report)).toEqual(report);
  });

  it('writes screenshots that fit the boxes', async () => {
    const saved = readCoverageFile(writeCoverageFile(report, path.join(dir, 'report')));
    const views = saved.states.flatMap((state) => state.views);
    expect(views.length).toBeGreaterThan(2);
    for (const { file, size, boxes } of views) {
      const source = `data:image/jpeg;base64,${readFileSync(file!).toString('base64')}`;
      const picture = await page.evaluate(async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, source);
      expect(picture).toEqual(size);
      expect(boxes.every(({ box: [x, y, width, height] }) => x >= 0 && y >= 0 && x + width <= size[0] && y + height <= size[1])).toBe(true);
    }
  });
});
