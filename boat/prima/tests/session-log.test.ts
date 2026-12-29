import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ConfigParser } from '../../../src/config.ts';
import { SettledExpectation } from '../../../src/test-plan.ts';
import { type EnvelopeData, renderEnvelope } from '../src/envelope.ts';
import { Prima } from '../src/prima.ts';
import { latestSessionFile, purposeFile, readSession, recordCommand, sessionFile, sessionsDir } from '../src/session-log.ts';
import { VideoEditor } from '../src/video/video-editor.ts';
import { VideoProject } from '../src/video/video-project.ts';
import { VideoRenderer } from '../src/video/video-renderer.ts';

const session = { key: 'default', endpoint: 'ws://127.0.0.1:5000/one', title: 'prima session "default"' };
const restarted = { ...session, endpoint: 'ws://127.0.0.1:5000/two' };

beforeAll(() => {
  ConfigParser.resetForTesting();
  ConfigParser.setupTestConfig();
});

afterAll(() => {
  ConfigParser.cleanupAllTestDirectories();
});

beforeEach(() => {
  rmSync(sessionsDir(), { recursive: true, force: true });
  rmSync(path.dirname(purposeFile('any')), { recursive: true, force: true });
});

function envelope(over: Partial<EnvelopeData> = {}): EnvelopeData {
  return {
    ok: true,
    command: 'do "open the account menu"',
    page: { url: 'https://app.example.com/settings', title: 'Settings', state: 'settings_h1_settings', visits: 1 },
    instance: { name: 'default', tabs: 1, others: [] },
    status: 'abc123',
    ...over,
  };
}

describe('prima session log', () => {
  test('records every command of one session', () => {
    const file = sessionFile(session.key);
    recordCommand(file, session, envelope(), 1200);
    recordCommand(file, session, envelope({ command: 'check "settings save"', ok: false, status: 'def456', failure: { error: 'the form never saved' } }), 3400);

    const recorded = readSession(file);
    expect(recorded.title).toBe('prima session "default"');
    expect(recorded.tests.map((test: any) => test.title)).toEqual(['do "open the account menu"', 'check "settings save"']);
    expect(recorded.tests.map((test: any) => test.status)).toEqual(['passed', 'failed']);
    expect(recorded.tests[1].error.message).toBe('the form never saved');
    expect(recorded.tests[1].time).toBe(3400);
  });

  test('starts a new log when the session is a different browser', () => {
    const file = sessionFile(session.key);
    recordCommand(file, session, envelope(), 1000);
    recordCommand(file, restarted, envelope({ command: 'pw "({ page }) => page.title()"' }), 1000);

    const recorded = readSession(file);
    expect(recorded.tests.map((test: any) => test.title)).toEqual(['pw "({ page }) => page.title()"']);
  });

  test('carries steps, expectations and assertions as report steps', () => {
    const file = sessionFile(session.key);
    recordCommand(
      file,
      session,
      envelope({
        steps: [{ label: 'done: open the account menu', ok: true, proof: 'the menu is expanded' }],
        expectations: [new SettledExpectation('the theme is dark', 'passed'), new SettledExpectation('the choice survives a reload', 'unverified'), new SettledExpectation('the toggle shows dark', 'contradiction')],
        assertions: [{ code: 'I.see("Dark")', passed: true, proof: ['locator("body").filter({ hasText: "Dark" })'] }],
        stepFiles: '/tmp/prima/abc123',
      }),
      900
    );

    const [test] = readSession(file).tests;
    expect(test.steps.map((step: any) => [step.title, step.status])).toEqual([
      ['done: open the account menu', 'passed'],
      ['expected: the theme is dark', 'passed'],
      ['expected: the choice survives a reload', 'skipped'],
      ['expected: the toggle shows dark', 'failed'],
      ['I.see("Dark")', 'passed'],
    ]);
    expect(test.description).toContain('artifacts: /tmp/prima/abc123');
    expect(test.logs).toContain('### Result');
  });

  test('reports the most recent session when none is named', () => {
    expect(latestSessionFile()).toBe(null);

    recordCommand(sessionFile('checkout'), { ...session, key: 'checkout' }, envelope(), 500);
    expect(latestSessionFile()).toBe(sessionFile('checkout'));
    expect(existsSync(sessionFile('checkout'))).toBe(true);
  });

  test('keeps a recorded video as the command artifact', () => {
    const file = sessionFile(session.key);
    recordCommand(file, session, envelope({ artifacts: { aria: '/a.yml', html: '/a.html', video: '/tmp/prima/abc123/video.webm' } }), 500);

    const [test] = readSession(file).tests;
    expect(test.artifacts).toEqual(['/tmp/prima/abc123/video.webm']);
  });
});

describe('prima purpose log', () => {
  test('collects the commands of one purpose across browser restarts', () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    (prima as any).session = session;
    prima.record(envelope(), 500);
    (prima as any).session = restarted;
    prima.record(envelope({ command: 'check "the cart total updates"' }), 500);

    const recorded = readSession(purposeFile('checkout flow'));
    expect(recorded.title).toBe('checkout flow');
    expect(recorded.tests.map((test: any) => test.meta.number)).toEqual(['0001', '0002']);
    expect(recorded.tests.map((test: any) => test.title)).toEqual(['do "open the account menu"', 'check "the cart total updates"']);
    expect(readSession(sessionFile(session.key)).tests).toHaveLength(1);
  });

  test('a command without a purpose writes no purpose log', () => {
    const prima = new Prima();
    (prima as any).session = session;
    prima.record(envelope(), 500);

    expect(existsSync(path.dirname(purposeFile('checkout flow')))).toBe(false);
  });

  test('numbers each command of a purpose in hex and prints the number', () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    const commands = Array.from({ length: 10 }, () => envelope());
    for (const command of commands) prima.record(command, 100);

    expect(commands[9].purpose).toEqual({ text: 'checkout flow', number: '000a' });
    expect(renderEnvelope(commands[9])).toContain('purpose: checkout flow #000a');
  });

  test('video --list shows every command of the purpose by number', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    prima.record(envelope(), 100);
    prima.record(envelope({ ok: false, command: 'check "the cart total updates"' }), 100);

    expect(await prima.video({ list: true })).toBe(['#0001  passed  no video  do "open the account menu"', '#0002  FAILED  no video  check "the cart total updates"'].join('\n'));
  });

  test('a caption starts at its step and stays until the next captioned one', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    const dir = mkdtempSync(path.join(tmpdir(), 'prima-recording-'));
    const video = path.join(dir, 'video.webm');
    writeFileSync(video, '');
    writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({ steps: [1, 2, 3, 4].map((start) => ({ label: 'I.click()', ok: true, start, end: start + 0.5, events: [] })) }));
    prima.record(envelope({ artifacts: { aria: '', html: '', video } }), 100);
    const render = spyOn(VideoEditor.prototype, 'render').mockImplementation((clips) => ({ used: clips, still: [] }));

    await prima.video({ caption: ['0001=Whole flow', '0001.2=Add = to cart', '0001.4=Pay'] });
    const [[edited]] = render.mock.calls[0];
    await prima.video({});
    const [[plain]] = render.mock.calls[1];
    render.mockRestore();

    expect(edited.caption).toBe('Whole flow');
    expect(edited.segments?.map((segment) => segment.caption)).toEqual([undefined, 'Add = to cart', 'Add = to cart', 'Pay']);
    expect(plain.segments).toEqual([{ start: 0, end: Number.POSITIVE_INFINITY }]);
  });

  test('a caption whose place is not a command and a step is refused', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    const video = path.join(mkdtempSync(path.join(tmpdir(), 'prima-recording-')), 'video.webm');
    writeFileSync(video, '');
    prima.record(envelope({ artifacts: { aria: '', html: '', video } }), 100);

    await expect(prima.video({ caption: ['0001.x=Pay'] })).rejects.toThrow('--caption 0001.x=Pay: after the command comes a step number');
    await expect(prima.video({ caption: ['0001.2-3=Pay'] })).rejects.toThrow('after the command comes a step number');
    await expect(prima.video({ caption: ['0001x=Pay'] })).rejects.toThrow('must be a command number');
  });

  test('a styled video shows the latest result of each check, failed ones included', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    const root = mkdtempSync(path.join(tmpdir(), 'prima-recording-'));
    spyOn(prima as any, 'statusDir').mockImplementation((hash: any) => path.join(root, hash));
    const video = path.join(root, 'video.webm');
    writeFileSync(video, '');
    const check = (hash: string, ...expectations: SettledExpectation[]) => {
      mkdirSync(path.join(root, hash));
      prima.record(envelope({ ok: false, status: hash, expectations }), 100);
    };
    prima.record(envelope({ artifacts: { aria: '', html: '', video } }), 100);
    check('first', new SettledExpectation('the total updates', 'failed', 'still 0'), new SettledExpectation('the order is paid', 'failed', 'no receipt'));
    check('second', new SettledExpectation('the total updates', 'passed', 'shows 450'));
    const spies = [
      spyOn(VideoEditor.prototype, 'byMotion').mockImplementation((clips) => ({ used: clips, still: [] })),
      spyOn(VideoEditor, 'requireFfmpeg').mockReturnValue(undefined),
      spyOn(VideoRenderer.prototype, 'locate').mockReturnValue('/engine/index.js'),
      spyOn(VideoRenderer.prototype, 'render').mockResolvedValue(undefined),
      spyOn(VideoEditor.prototype, 'sheet').mockReturnValue(undefined),
    ];
    const sized = (width: number, height: number) => ({ title: '', subtitle: '', end: [], clips: [{ number: '0001', file: '0001.webm', width, height, segments: [] }], checks: [], passed: 1, total: 2, scenes: [], seconds: 0 });
    const write = spyOn(VideoProject.prototype, 'write').mockReturnValueOnce(sized(1440, 900)).mockReturnValue(sized(1280, 720));

    const output = await prima.video({ style: 'presentation' });
    const filled = await prima.video({ style: 'presentation', title: 'Paid in one click', subtitle: 'No second form', end: ['Shop', 'shop.example'], evidence: ['0002'] });
    const [all, one] = write.mock.calls;
    const unknown = prima.video({ style: 'presentation', evidence: ['0001'] });
    await expect(unknown).rejects.toThrow('No check results for #0001');
    for (const spy of [...spies, write]) spy.mockRestore();

    expect(output).toContain('evidence: 2 checks, 1 passed');
    expect(output).toContain('#0001 1440x900');
    expect(filled).not.toContain('empty margins');
    expect(all[0]).toEqual({ title: 'checkout flow', subtitle: '', end: [] });
    expect(all[2]).toEqual([
      { number: '0003', text: 'the total updates', status: 'passed', evidence: 'shows 450' },
      { number: '0002', text: 'the order is paid', status: 'failed', evidence: 'no receipt' },
    ]);
    expect(one[0]).toEqual({ title: 'Paid in one click', subtitle: 'No second form', end: ['Shop', 'shop.example'] });
    expect(one[2].map((result) => [result.text, result.status])).toEqual([
      ['the total updates', 'failed'],
      ['the order is paid', 'failed'],
    ]);
  });

  test('video --only names the numbers that have no recording', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    prima.record(envelope(), 100);

    expect(await prima.video({ only: ['0001,0007'] })).toContain('No recording for #0001, #0007');
  });

  test('status --purpose shows every command of the purpose with its verdict, even with no browser', async () => {
    const prima = new Prima({ purpose: 'checkout flow' });
    spyOn(prima as any, 'loadRecordedConfig').mockResolvedValue({});
    spyOn(prima, 'start').mockRejectedValue(new Error('no playwright-cli session is open'));
    spyOn(prima, 'toolFailureEnvelope').mockImplementation(async (command: string) => envelope({ ok: false, command }));
    prima.record(envelope({ verdict: { status: 'passed' } }), 100);
    prima.record(envelope({ ok: false, command: 'check "the cart total updates"', status: 'def456', verdict: { status: 'inconclusive' }, failure: { error: 'the run did not complete' } }), 100);

    const status = await prima.purposeStatus();

    expect(status.history?.commands).toEqual([
      { number: '0001', verdict: 'passed', title: 'do "open the account menu"', hash: 'abc123' },
      { number: '0002', verdict: 'inconclusive', title: 'check "the cart total updates"', hash: 'def456', detail: 'the run did not complete' },
    ]);
  });

  test('--video without --purpose is refused before anything runs', async () => {
    await expect(new Prima({ video: true }).startVideo()).rejects.toThrow('--purpose');
  });
});
