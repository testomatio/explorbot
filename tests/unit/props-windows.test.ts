import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import dedent from 'dedent';
import { Sentinel } from '../../src/ai/sentinel.ts';
import { ConfigParser } from '../../src/config.ts';
import type { PageSample } from '../../src/explorer.ts';
import { PropsTracker } from '../../src/props-tracker.ts';
import type { ActionEvent, WebPageState } from '../../src/state-manager.ts';
import { Test } from '../../src/test-plan.ts';

const SPEC = dedent`
  $dsl: ./props.dsl.yml

  states:
    run:
      url: ^/runs/[0-9]+$

  properties:
    - name: Save opens the run
      on: click
      to: run
      within: 400ms

    - name: No more than one alert while saving
      on: click
      check!: count(vars.state.names.alert) <= 1
      during: 400ms

    - name: A confirmation appears
      on: { click: Approve }
      then: a confirmation message is visible
      within: 400ms

    - name: The form stays on screen
      on: { click: Approve }
      then: the form is shown
      during: 400ms
`;

function state(url: string, aria = '- main'): WebPageState {
  return { url, fullUrl: `http://app.test${url}`, hash: `${url}|${aria}`, title: 'Runs', ariaSnapshot: aria } as unknown as WebPageState;
}

function click(before: WebPageState, after: WebPageState, target: string): ActionEvent {
  return { before, after, steps: [{ command: `I.click('${target}')`, name: 'click', args: [target], success: true }], requests: [] };
}

function setup(samples: PageSample[], judge?: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'props-windows-'));
  writeFileSync(join(dir, 'runs.yml'), SPEC);
  const listeners: Array<(event: ActionEvent) => void> = [];
  const hooks: Array<() => Promise<void>> = [];
  const reported: string[] = [];
  const test = new Test('Save a run', 'normal', 'run saved', '/runs/new');
  let current: PageSample | null = null;
  const explorer = {
    activeTest: test,
    onTestFinish: (hook: () => Promise<void>) => hooks.push(hook),
    sample: async (screenshot = false) => {
      current = samples.shift() ?? current;
      if (!current) return null;
      if (screenshot) return { ...current, screenshot: 'bGFzdA==' };
      return current;
    },
  };
  const stateManager = { onAction: (listener: (event: ActionEvent) => void) => listeners.push(listener) };
  const reporter = { reportTest: (prop: Test) => reported.push(prop.scenario) };
  const historian = { recordProps: () => {} };
  const sentinel = new Sentinel(explorer as any, stateManager as any, new PropsTracker(dir), reporter as any, historian as any, judge as any);
  return { sentinel, test, reported, emit: (event: ActionEvent) => listeners.forEach((listener) => listener(event)), finish: () => Promise.all(hooks.map((hook) => hook())) };
}

function sample(url: string, aria = '- main'): PageSample {
  return { url: `http://app.test${url}`, title: 'Runs', ariaSnapshot: aria, at: 0 };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Sentinel time windows', () => {
  beforeEach(() => {
    ConfigParser.resetForTesting();
    ConfigParser.setupTestConfig();
  });

  it('passes "within" when a later page state satisfies it', async () => {
    const run = setup([sample('/runs/new'), sample('/runs/7')]);
    await run.sentinel.watch();
    run.emit(click(state('/runs/new'), state('/runs/new'), 'Save'));
    await wait(700);
    await run.finish();
    expect(run.reported).toEqual([]);
    expect(run.test.propChecks).toBe(2);
  });

  it('fails "within" when no page state satisfies it before the deadline', async () => {
    const run = setup([sample('/runs/new')]);
    await run.sentinel.watch();
    run.emit(click(state('/runs/new'), state('/runs/new'), 'Save'));
    await wait(700);
    await run.finish();
    expect(run.reported).toEqual(['PROP: Save opens the run']);
  });

  it('fails "during" on the first page state that breaks it', async () => {
    const run = setup([sample('/runs/7', '- alert "Saved"\n- alert "Saved again"')]);
    await run.sentinel.watch();
    run.emit(click(state('/runs/new'), state('/runs/7', '- alert "Saved"'), 'Save'));
    await wait(700);
    await run.finish();
    expect(run.reported).toEqual(['PROP: No more than one alert while saving']);
  });

  it('marks windows still open at the end of the test as interrupted', async () => {
    const run = setup([]);
    await run.sentinel.watch();
    run.emit(click(state('/runs/new'), state('/runs/7'), 'Save'));
    await run.finish();
    expect(run.reported).toEqual([]);
    expect(run.test.propsInterrupted).toBe(2);
    expect(run.test.propChecks).toBe(0);
  });

  it('asks every sentence of windows that close together in one decision-model call', async () => {
    const calls: Array<{ questions: Record<string, string>; state: Record<string, unknown> }> = [];
    const judge = {
      assertAll: async (questions: Record<string, string>, evidence: Record<string, unknown>) => {
        calls.push({ questions, state: evidence });
        return { q0: true, q1: false };
      },
    };
    const run = setup([sample('/runs/7', '- form "Run"\n- status "Approved"'), sample('/runs/7', '- status "Approved"')], judge);
    await run.sentinel.watch();
    run.emit(click(state('/runs/7'), state('/runs/7', '- form "Run"'), 'Approve'));
    await wait(700);
    await run.finish();
    expect(calls).toHaveLength(1);
    expect(Object.values(calls[0].questions)).toEqual(['Did this become true at some point during the 400ms after the action: "a confirmation message is visible"?', 'Was this true the whole time during the 400ms after the action: "the form is shown"?']);
    expect(calls[0].state.changes).toContain('status "Approved"');
    expect(calls[0].state.lastScreenshot).toBe('data:image/png;base64,bGFzdA==');
    expect(run.reported).toEqual(['PROP: The form stays on screen']);
  });
});
