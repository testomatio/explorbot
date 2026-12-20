import { describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import dedent from 'dedent';
import { PropsChecker, propTitle } from '../../src/props-checker.ts';
import { PropsTracker } from '../../src/props-tracker.ts';
import type { ActionEvent, WebPageState } from '../../src/state-manager.ts';

const SPEC = dedent`
  $dsl: ./props.dsl.yml

  url: /projects/**

  states:
    new run:
      url: /projects/*/runs/new
    run:
      url: /projects/*/runs/*
    runs list:
      url: /projects/*/runs

  properties:
    - from:
        dialog: any
      on:
        key: Escape
      to:
        dialog: none

    - name: At most one dialog
      check!: vars.state.count.dialog <= 1

    - from: new run
      on:
        click: /Launch|Save/
      after:
        response: POST
        url: /api/runs
        status: 2xx
      to: run

    - from: new run
      on:
        click: Cancel
      to: runs list
`;

async function checker(): Promise<PropsChecker> {
  const dir = mkdtempSync(join(tmpdir(), 'props-'));
  writeFileSync(join(dir, 'runs.yml'), SPEC);
  return new PropsChecker(await new PropsTracker(dir).load());
}

function state(url: string, dialogs: string[] = []): WebPageState {
  const aria = dialogs.map((name) => `- dialog "${name}"`).join('\n') || '- main';
  const overlay = dialogs.length ? { isOpen: true, name: dialogs[0], type: 'dialog' } : undefined;
  return { url, hash: `${url}${dialogs.join()}`, title: 'Runs', ariaSnapshot: aria, overlay } as unknown as WebPageState;
}

function action(before: WebPageState, after: WebPageState, step: [string, unknown], requests: ActionEvent['requests'] = []): ActionEvent {
  return { before, after, steps: [{ command: step[0], name: step[0], args: [step[1]], success: true }], requests };
}

describe('PropsChecker', () => {
  it('passes when Escape closes the open dialog', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/5', ['Approval']), state('/projects/1/runs/5'), ['pressKey', 'Escape']));
    expect(result.failures).toEqual([]);
    expect(result.checked).toBe(2);
  });

  it('fails when Escape leaves the dialog open', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/5', ['Approval']), state('/projects/1/runs/5', ['Approval']), ['pressKey', 'Escape']));
    expect(result.failures.map((failure) => failure.title)).toEqual(['PROP: From any dialog, on key Escape, goes to no dialog']);
  });

  it('checks formulas on every state', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs'), state('/projects/1/runs', ['One', 'Two']), ['click', 'Open']));
    expect(result.failures.map((failure) => failure.title)).toEqual(['PROP: At most one dialog']);
  });

  it('fails a transition that lands on another state', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/new'), state('/projects/1/runs/new'), ['click', 'Cancel']));
    expect(result.failures[0].title).toBe('PROP: From new run, on click Cancel, goes to runs list');
    expect(result.failures[0].message).toContain('landed on /projects/1/runs/new');
  });

  it('fails when the expected request is never sent', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/new'), state('/projects/1/runs/new'), ['click', 'Launch']));
    expect(result.failures[0].message).toContain('none was sent');
  });

  it('skips a property when the response has another status', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/new'), state('/projects/1/runs/new'), ['click', 'Save'], [{ method: 'POST', path: '/api/runs', status: 422 }]));
    expect(result.failures).toEqual([]);
  });

  it('passes when the response arrives and the run opens', async () => {
    const result = (await checker()).check(action(state('/projects/1/runs/new'), state('/projects/1/runs/7'), ['click', 'Launch'], [{ method: 'POST', path: '/api/runs', status: 201 }]));
    expect(result.failures).toEqual([]);
  });

  it('ignores pages outside the file scope', async () => {
    const result = (await checker()).check(action(state('/settings', ['Profile']), state('/settings', ['Profile']), ['pressKey', 'Escape']));
    expect(result.checked).toBe(0);
  });

  it('names a property by its keys when it has no name', () => {
    expect(propTitle({ from: 'new run', on: { click: 'Cancel' }, to: 'runs list' })).toBe('PROP: From new run, on click Cancel, goes to runs list');
  });

  it('rejects formulas in "then" and acting commands in "check!js"', () => {
    const dir = mkdtempSync(join(tmpdir(), 'props-checks-'));
    writeFileSync(
      join(dir, 'checks.yml'),
      dedent`
        $dsl: ./props.dsl.yml

        properties:
          - on: click
            then!: vars.state.count.dialog <= 1
          - on: click
            check!js: |
              I.seeElement({ role: 'status' })
              I.click('Save')
      `
    );
    const messages = new PropsTracker(dir).validate().map((problem) => problem.message);
    expect(messages).toContain('"then" is a sentence for the decision model: put formulas in "check!" and CodeceptJS assertions in "check!js"');
    expect(messages).toContain('"I.click(\'Save\')" is not a read-only CodeceptJS assertion: use I.see*, I.dontSee*, I.grab* or I.wait*');
  });
});
