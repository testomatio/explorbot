import { describe, expect, it } from 'bun:test';
import { propsCode } from '../../src/ai/historian/props.ts';

const launch = {
  title: 'PROP: Launch opens the run',
  scope: '/projects/**',
  property: {
    name: 'Launch opens the run',
    from: [{ dialog: 'none', url: '/projects/*/runs/new' }],
    on: { click: '/Launch|Save/' },
    after: { response: 'POST', url: '/api/runs', status: '2xx' },
    to: [{ dialog: 'none', url: '/projects/*/runs/*' }],
    within: '5s',
  },
  passes: ['a', 'b', 'c'],
  yes: [],
  no: [],
};

const approve = {
  title: 'PROP: Approving shows a confirmation',
  scope: '/projects/**',
  property: { name: 'Approving shows a confirmation', on: 'click', when: 'the clicked button approves the run', ...claim('a confirmation message is visible') },
  passes: ['a', 'b', 'c'],
  yes: ['click:Approve'],
  no: ['click:Cancel'],
  assertion: 'I.seeElement({"role":"status","name":"Approved"})',
};

describe('propsCode', () => {
  it('records nothing below three passes', () => {
    expect(propsCode('props/runs.yml', { a1: { ...launch, passes: ['a', 'b'] } })).toBeNull();
  });

  it('writes a transition with its request as an async CodeceptJS property', () => {
    const code = propsCode('props/runs.yml', { a1: launch })!;
    expect(code).toContain('Property("Launch opens the run")');
    expect(code).toContain('/Launch|Save/.test(target(step))');
    expect(code).toContain('.async()');
    expect(code).toContain('.timeout(5000)');
    expect(code).toContain('await step.waitForResponse({"method":"POST","path":"/api/runs"})');
    expect(code).toContain('// recorded from props/runs.yml · source a1 · 3 passes');
  });

  it('writes recorded when answers and the picked assertion', () => {
    const code = propsCode('props/runs.yml', { b2: approve })!;
    expect(code).toContain('["Approve"].includes(target(step))');
    expect(code).toContain('I.seeElement({"role":"status","name":"Approved"})');
    expect(code).not.toContain('Cancel');
  });

  it('records check!js lines as they are written', () => {
    const code = propsCode('props/runs.yml', { e5: { ...launch, property: { ...launch.property, check: { js: "I.seeElement({ role: 'status' })\nI.dontSeeElement({ role: 'alert' })" } } } });
    expect(code).toContain("    I.seeElement({ role: 'status' })\n    I.dontSeeElement({ role: 'alert' })");
  });

  it('keeps formula and previous properties YAML-only', () => {
    expect(propsCode('props/runs.yml', { c3: { ...launch, property: { ...launch.property, check: true } } })).toBeNull();
    expect(propsCode('props/runs.yml', { d4: { ...launch, property: { ...launch.property, to: ['previous'] } } })).toBeNull();
  });

  it('produces JavaScript that parses', () => {
    const code = propsCode('props/runs.yml', { a1: launch, b2: approve })!;
    const body = code.replace("import assert from 'assert'", '');
    expect(() => new Function('Property', body)).not.toThrow();
  });
});

function claim(value: string): Record<string, string> {
  return Object.fromEntries([['then', value]]);
}
