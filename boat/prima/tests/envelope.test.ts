import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SettledExpectation } from '../../../src/test-plan.ts';
import { type EnvelopeData, STEP_FILES, readArtifacts, renderEnvelope, writeArtifacts } from '../src/envelope.ts';

const base: EnvelopeData = {
  ok: true,
  command: "pw ({ page }) => page.click('text=Login')",
  used: ["I.click('Login')"],
  page: { url: 'https://app.example.com/dashboard', previousUrl: 'https://app.example.com/login', title: 'Dashboard', state: 'dashboard_h1_dashboard', visits: 1 },
  changes: 'ariaDiff:\n  added:\n    - heading "Dashboard"',
  instance: { name: 'default', tabs: 3, startedAgo: '12m', others: [{ name: 'auth-test', tabs: 1 }] },
  artifacts: { aria: '/tmp/x/aria.yml', html: '/tmp/x/page.html', network: '/tmp/x/network.jsonl' },
};

describe('renderEnvelope', () => {
  test('success envelope contains all sections in order', () => {
    const out = renderEnvelope(base);
    const sections = ['### Result', '### Page', '### Changes', '### Instance'];
    const positions = sections.map((s) => out.indexOf(s));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(out).toContain('ok: true');
    expect(out).toContain("used: I.click('Login')");
    expect(out).toContain('(changed: https://app.example.com/login → https://app.example.com/dashboard)');
    expect(out).toContain('default (3 tabs)');
    expect(out).toContain('other instances: auth-test (1 tab)');
  });

  test('unchanged url renders without changed marker', () => {
    const out = renderEnvelope({ ...base, page: { ...base.page, previousUrl: base.page.url } });
    expect(out).not.toContain('(changed:');
  });

  test('failure envelope renders the error and compact aria, and nothing about retries', () => {
    const out = renderEnvelope({
      ...base,
      ok: false,
      failure: {
        error: "locator 'text=Login' not found",
        compactAria: '- button "Accept all"',
      },
    });
    expect(out).toContain('### Failure');
    expect(out).toContain("locator 'text=Login' not found");
    expect(out).toContain('### Current page (compact ARIA)');
    expect(out).toContain('- button "Accept all"');
    expect(out).not.toContain('Healing');
    expect(out).not.toContain('healed');
  });

  test('answer replaces changes for ask', () => {
    const out = renderEnvelope({ ...base, changes: undefined, answer: 'A login form with email and password fields' });
    expect(out).toContain('### Answer');
    expect(out).not.toContain('### Changes');
  });

  test('research replaces changes for research', () => {
    const out = renderEnvelope({ ...base, changes: undefined, research: '## Login form\n- email field\n- password field' });
    expect(out).toContain('### Research');
    expect(out).toContain('- password field');
    expect(out).not.toContain('### Changes');
    expect(out).not.toContain('### Answer');
  });

  test('assertions render one line per check with its own result, and no overall verdict', () => {
    const out = renderEnvelope({
      ...base,
      changes: undefined,
      assertions: [
        { code: "I.see('Dashboard')", passed: true, proof: ['await expect(page).toContainText("Dashboard");'] },
        { code: "I.seeElement('.chart')", passed: false, proof: [] },
      ],
    });

    expect(out).toContain('### Assertions');
    expect(out).toContain("I.see('Dashboard')  => PASSED");
    expect(out).toContain("I.seeElement('.chart')  => FAILED");
    expect(out).toContain('playwright:');
    expect(out).toContain('await expect(page).toContainText("Dashboard");');
    expect(out).not.toContain('passed: ');
  });

  test('a resolved contradiction shows how it was resolved and what each side showed', () => {
    const out = renderEnvelope({
      ...base,
      expectations: [new SettledExpectation('the alert is shown', 'passed', 'the run did not find it; the screenshot shows it', 'the page structure agrees with the screenshot, so the run log was wrong')],
    });

    expect(out).toContain('1. PASSED');
    expect(out).toContain('      resolved: the page structure agrees with the screenshot, so the run log was wrong');
    expect(out).toContain('      the run did not find it; the screenshot shows it');
  });

  test('a failed assertion shows the first line of its error', () => {
    const out = renderEnvelope({
      ...base,
      changes: undefined,
      assertions: [{ code: "I.see('Saved', 'main')", passed: false, proof: [], error: 'expected main to include "Saved"\n    at see' }],
    });

    expect(out).toContain("I.see('Saved', 'main')  => FAILED\n      expected main to include \"Saved\"");
    expect(out).not.toContain('at see');
  });

  test('a multi-line assertion gets one result, not one per line', () => {
    const out = renderEnvelope({
      ...base,
      changes: undefined,
      assertions: [{ code: '// check the box\nI.seeElement({\n  role: "button",\n  text: "Submit"\n});', passed: false, proof: [] }],
    });

    expect(out).toContain('I.seeElement({ role: "button", text: "Submit" });  => FAILED');
    expect(out.match(/=> FAILED/g)).toHaveLength(1);
    expect(out).not.toContain('// check the box');
  });

  test('no expressible assertion is stated as such, not as a failure', () => {
    const out = renderEnvelope({ ...base, changes: undefined, assertions: [] });
    expect(out).toContain('none ran');
    expect(out).not.toContain('FAILED');
  });

  test('changes render on every action envelope, including when nothing moved', () => {
    expect(renderEnvelope({ ...base, changes: 'no change' })).toContain('### Changes\nno change');
  });

  test('changes render alongside assertions rather than replacing them', () => {
    const out = renderEnvelope({ ...base, changes: 'no change', assertions: [{ code: 'I.seeElement()', passed: true, proof: [] }] });
    expect(out).toContain('### Changes');
    expect(out).toContain('### Assertions');
  });

  test('steps report every action and check in order, with its proof', () => {
    const out = renderEnvelope({
      ...base,
      steps: [
        { label: "I.click('Add workflow')", ok: true, proof: 'ariaDiff:\n  added:\n    - textbox "Title"' },
        { label: 'I.seeAttributesOnElements({"role":"button"}, { disabled: true })', ok: true, proof: 'await expect(page.getByRole("button")).toBeDisabled();' },
        { label: "I.fillField('Title', 'x')", ok: false, proof: 'element not found' },
      ],
    });

    expect(out).toContain("1. ok   I.click('Add workflow')");
    expect(out).toContain('2. ok   I.seeAttributesOnElements');
    expect(out).toContain("3. FAIL I.fillField('Title', 'x')");
    expect(out).toContain('      element not found');
    expect(out).toContain('      await expect(page.getByRole("button")).toBeDisabled();');
  });

  test('every expected outcome is echoed with its own result, including the ones nothing checked', () => {
    const out = renderEnvelope({
      ...base,
      changes: undefined,
      expectations: [new SettledExpectation('the editor opens', 'passed'), new SettledExpectation('the draft is saved', 'failed'), new SettledExpectation('the list refreshes', 'unverified')],
    });

    expect(out).toContain('### Expected outcomes');
    expect(out).toContain('1. PASSED        the editor opens');
    expect(out).toContain('2. FAILED        the draft is saved');
    expect(out).toContain('3. not verified  the list refreshes');
  });

  test('attached instance renders attached browser line', () => {
    const out = renderEnvelope({ ...base, instance: { ...base.instance, attached: 'playwright-cli session "default", workspace /w' } });
    expect(out).toContain('attached to playwright-cli session "default"');
    expect(out).not.toContain('started 12m ago');
  });

  test('instance without evidence of a live browser reports it as not running', () => {
    const out = renderEnvelope({ ...base, instance: { name: 'default', tabs: 0, others: [] } });
    expect(out).toContain('not running');
  });

  test('a verdict opens the result, with its reason', () => {
    const out = renderEnvelope({ ...base, ok: false, verdict: { status: 'inconclusive', reason: 'the run stopped after step 11 without finishing' } });
    expect(out.split('\n')[1]).toBe('verdict: INCONCLUSIVE — the run stopped after step 11 without finishing');
    expect(renderEnvelope({ ...base, verdict: { status: 'passed' } })).toContain('### Result\nverdict: PASSED\nok: true');
  });

  test('a purpose history lists each command with its verdict and hash', () => {
    const out = renderEnvelope({
      ...base,
      history: {
        purpose: 'checkout',
        commands: [
          { number: '0001', verdict: 'failed', title: 'check sign in', hash: 'e7c27d2fcb10634', detail: "I.click('Sign in') — click timed out" },
          { number: '0002', verdict: 'passed', title: 'check the cart total', hash: 'c2063842167525c' },
        ],
      },
    });
    expect(out).toContain("### History: checkout\n#0001 FAILED       check sign in  e7c27d2fcb10634\n      I.click('Sign in') — click timed out\n#0002 PASSED       check the cart total  c2063842167525c");
  });

  test('a state whose page was never captured says so instead of naming an empty file', () => {
    const out = renderEnvelope({ ...base, states: [{ url: '/new', aria: '' }] });
    expect(out).toContain('1. /new\n   aria: not captured');
  });

  test('the status hash is offered as the way to reach details', () => {
    const out = renderEnvelope({ ...base, status: 'abc123def456789', artifacts: undefined });
    expect(out).toContain('details: prima status abc123def456789');
    expect(out).not.toContain('### Artifacts');
  });

  test('a successful action names the files it recorded, so they invite reading', () => {
    const out = renderEnvelope(base);
    expect(out).toContain('### Artifacts');
    expect(out).toContain('aria:       /tmp/x/aria.yml');
    expect(out).toContain('html:       /tmp/x/page.html');
    expect(out).toContain('network:    /tmp/x/network.jsonl');
    expect(out).not.toContain('screenshot:');
  });

  test('files recorded beside the named ones are listed too', () => {
    const out = renderEnvelope({ ...base, artifacts: { ...base.artifacts!, files: ['1-click-add.aria.yaml', '1-click-add.diff.yaml'] } });
    expect(out).toContain('also here:  1-click-add.aria.yaml, 1-click-add.diff.yaml');
  });

  test('step captures name the files written for each step, not just their directory', () => {
    const out = renderEnvelope({ ...base, steps: [{ label: "I.click('Add')", ok: true, proof: '' }], stepFiles: '/tmp/x' });
    expect(out).toContain('page after each step: /tmp/x/<n>-<step>.{aria.yaml,html,diff.yaml}');
  });

  test('the advertised step-file line names every STEP_FILES extension', () => {
    const out = renderEnvelope({ ...base, steps: [{ label: "I.click('Add')", ok: true, proof: '' }], stepFiles: '/tmp/x' });
    const line = out.split('\n').find((entry) => entry.includes('page after each step'))!;
    for (const extension of Object.values(STEP_FILES)) expect(line).toContain(extension);
  });

  test('open tabs alone are evidence enough for a running browser', () => {
    const out = renderEnvelope({ ...base, instance: { name: 'default', tabs: 2, others: [] } });
    expect(out).toContain('| running');
    expect(out).not.toContain('browser: not running');
  });
});

describe('readArtifacts', () => {
  test('reports the files a recorded command left behind, and only those', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prima-'));
    writeArtifacts(dir, { aria: '- button "Login"', html: '<html></html>', requests: [] });
    writeFileSync(path.join(dir, 'status.json'), '{}', 'utf-8');
    writeFileSync(path.join(dir, '1-click-add.diff.yaml'), 'added: []', 'utf-8');

    const found = readArtifacts(dir);

    expect(found.aria).toBe(path.join(dir, 'aria.yml'));
    expect(found.html).toBe(path.join(dir, 'page.html'));
    expect(found.network).toBeUndefined();
    expect(found.screenshot).toBeUndefined();
    expect(found.files).toEqual(['1-click-add.diff.yaml']);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('writeArtifacts', () => {
  test('writes aria, html and network files and returns absolute paths', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prima-'));
    const result = writeArtifacts(dir, { aria: '- button "Login"', html: '<html></html>', requests: [{ url: '/api/user', status: 200 }] });
    expect(readFileSync(result.aria!, 'utf-8')).toContain('button "Login"');
    expect(readFileSync(result.html!, 'utf-8')).toContain('<html>');
    expect(readFileSync(result.network!, 'utf-8')).toContain('/api/user');
    expect(path.isAbsolute(result.aria!)).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  test('a page that gave nothing leaves no empty files and names none', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prima-'));
    const artifacts = writeArtifacts(dir, { aria: null, html: '', requests: [] });
    expect(artifacts).toEqual({});
    expect(readdirSync(dir)).toEqual([]);
    expect(readArtifacts(dir)).toEqual({});
    expect(renderEnvelope({ ...base, artifacts })).not.toContain('### Artifacts');
    rmSync(dir, { recursive: true, force: true });
  });
});
