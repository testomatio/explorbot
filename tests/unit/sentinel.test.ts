import { beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import dedent from 'dedent';
import { Sentinel } from '../../src/ai/sentinel.ts';
import { ConfigParser, outputPath } from '../../src/config.ts';
import { PropsTracker } from '../../src/props-tracker.ts';
import type { ActionEvent, WebPageState } from '../../src/state-manager.ts';
import { Test } from '../../src/test-plan.ts';

const SPEC = dedent`
  $dsl: ./props.dsl.yml

  url: /projects/**

  states:
    new run:
      url: /projects/*/runs/new
    run:
      url: /projects/*/runs/*

  properties:
    - name: Launch opens the run
      from: new run
      on:
        click: /Launch|Save/
      after:
        response: POST
        url: /api/runs
        status: 2xx
      to: run

    - name: Saving shows a status
      on: { click: Save }
      check!js: |
        I.seeElement({ role: 'status' })
        I.dontSeeElement({ role: 'alert' })

    - name: Approving shows a confirmation
      on: click
      when: the clicked button approves the run
      then: a confirmation message is visible
`;

function state(url: string, aria = '- main'): WebPageState {
  return { url, hash: `${url}|${aria}`, title: 'Runs', ariaSnapshot: aria } as unknown as WebPageState;
}

function action(before: WebPageState, after: WebPageState, target: string, requests: ActionEvent['requests'] = []): ActionEvent {
  return { before, after, steps: [{ command: `I.click('${target}')`, name: 'click', args: [target], success: true }], requests };
}

function setup(judge?: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'props-'));
  writeFileSync(join(dir, 'runs.yml'), SPEC);
  const listeners: Array<(event: ActionEvent) => void> = [];
  const hooks: Array<() => Promise<void>> = [];
  const reported: Array<{ title: string; meta: Record<string, unknown> }> = [];
  const test = new Test('Launch a run', 'normal', 'run opens', '/projects/1/runs/new');
  const ran: string[][] = [];
  const explorer = {
    activeTest: test,
    onTestFinish: (hook: () => Promise<void>) => hooks.push(hook),
    runChecks: async (lines: string[]) => {
      ran.push(lines);
      return lines.filter((line) => line.includes('dontSee')).map((line) => `${line}: an alert is visible`);
    },
  };
  const stateManager = { onAction: (listener: (event: ActionEvent) => void) => listeners.push(listener) };
  const reporter = { reportTest: (prop: Test, meta: Record<string, unknown>) => reported.push({ title: prop.scenario, meta }) };
  const historian = { recordProps: (file: string, records: unknown) => recorded.push({ file, records }) };
  const recorded: unknown[] = [];
  const sentinel = new Sentinel(explorer as any, stateManager as any, new PropsTracker(dir), reporter as any, historian as any, judge as any);
  return { sentinel, test, reported, recorded, ran, emit: (event: ActionEvent) => listeners.forEach((listener) => listener(event)), finish: () => Promise.all(hooks.map((hook) => hook())) };
}

describe('Sentinel', () => {
  beforeEach(() => {
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
  });

  it('reports a failed property once, as its own test with the origin test in meta', async () => {
    const run = setup();
    await run.sentinel.watch();
    const failing = action(state('/projects/1/runs/new'), state('/projects/1/runs'), 'Launch', [{ method: 'POST', path: '/api/runs', status: 201 }]);
    run.emit(failing);
    run.emit(failing);
    await run.finish();
    expect(run.reported).toEqual([{ title: 'PROP: Launch opens the run', meta: { 'Origin test': 'Launch a run', screenshotFile: undefined } }]);
    expect(run.test.propChecks).toBe(2);
  });

  it('skips sentence properties without a decision model', async () => {
    const run = setup();
    await run.sentinel.watch();
    run.emit(action(state('/projects/1/runs/5'), state('/projects/1/runs/5', '- status "Approved"'), 'Approve'));
    await run.finish();
    expect(run.test.propChecks).toBe(0);
  });

  it('judges when and then with the decision model and saves the answers', async () => {
    const questions: string[] = [];
    const judge = {
      assert: async (statement: string) => {
        questions.push(statement);
        return true;
      },
      pick: async () => 1,
    };
    const run = setup(judge);
    await run.sentinel.watch();
    for (const id of [5, 6, 7]) run.emit(action(state(`/projects/1/runs/${id}`), state(`/projects/1/runs/${id}`, '- status "Approved"'), 'Approve'));
    await run.finish();
    expect(questions.filter((question) => question === 'the clicked button approves the run')).toHaveLength(1);
    expect(run.test.propChecks).toBe(3);
    const records = JSON.parse(readFileSync(outputPath('props', 'runs.json'), 'utf8'));
    const record = Object.values(records)[0] as any;
    expect(record.yes).toEqual(['click:Approve']);
    expect(record.passes).toHaveLength(3);
    expect(record.assertion).toBe('I.seeElement({"role":"status","name":"Approved"})');
  });

  it('treats an undecided claim as needs review, not a pass', async () => {
    const judge = { assert: async (statement: string) => (statement.startsWith('the clicked') ? true : null), pick: async () => null };
    const run = setup(judge);
    await run.sentinel.watch();
    run.emit(action(state('/projects/1/runs/5'), state('/projects/1/runs/5', '- status "Approved"'), 'Approve'));
    await run.finish();
    expect(run.test.propChecks).toBe(0);
    expect(run.reported).toEqual([]);
    expect(Object.values(run.test.notes).some((note) => note.message.includes('needs review'))).toBe(true);
  });

  it('runs check!js lines in the browser, without a decision model', async () => {
    const run = setup();
    await run.sentinel.watch();
    run.emit(action(state('/projects/1/runs/new'), state('/projects/1/runs/new', '- status "Saved"'), 'Save'));
    await run.finish();
    expect(run.ran).toEqual([["I.seeElement({ role: 'status' })", "I.dontSeeElement({ role: 'alert' })"]]);
    expect(run.reported.map((entry) => entry.title)).toContain('PROP: Saving shows a status');
  });
});
