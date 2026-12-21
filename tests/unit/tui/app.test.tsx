import { afterEach, describe, expect, it } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import React from 'react';
import { executionController } from '../../../src/execution-controller.ts';
import { App } from '../../../src/tui/App.tsx';
import { sailFrame } from '../../../src/tui/theme.ts';
import { fakeSession } from './fixtures.ts';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
process.env.INK_RUNNING = 'true';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  executionController.reset();
  executionController.clearInputCallback();
});

async function mount(width = 140, height = 40) {
  const session = fakeSession({ plan: true });
  session.bridge.attach(async () => {});
  const setup = await testRender(<App bridge={session.bridge} />, { width, height, exitOnCtrlC: false });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  cleanups.push(() => {
    session.bridge.detach();
    setup.renderer.destroy();
  });
  const frame = async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  return { ...session, ...setup, frame };
}

describe('TUI status bar', () => {
  it('sails a boat across five columns of blinking waves while running', () => {
    const frames = Array.from({ length: 6 }, (_, tick) => sailFrame(tick));
    for (const frame of frames) {
      expect(frame).toContain('⛵');
      expect(frame.replace('⛵', '').length).toBe(3);
    }
    expect(frames.map((frame) => frame.indexOf('⛵'))).toEqual([0, 1, 2, 3, 2, 1]);
    expect(sailFrame(0)).not.toBe(sailFrame(1).replace('⛵', ''));
  });

  it('shows the boat only in the running phase', async () => {
    const { frame, bridge } = await mount();
    expect(await frame()).not.toContain('⛵');
    bridge.store.set({ phase: 'running' });
    expect(await frame()).toContain('⛵');
  });
});

describe('TUI prompt', () => {
  it('grows with long text and submits all of it', async () => {
    const { frame, mockInput, executed } = await mount();
    await frame();
    const long = 'please open the projects page then create a new project with a long name and check that it appears in the list';
    await mockInput.typeText(long);
    const shown = await frame();
    const rows = shown.split('\n').filter((row) => row.includes('│') && /projects page|long name|appears/.test(row));
    expect(rows.length).toBeGreaterThan(1);
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual([long]);
  });
});

describe('TUI tests and artifacts', () => {
  it('prints the running test outcomes into the log and marks each one when it is checked', async () => {
    const { frame, plan, bridge } = await mount();
    let screen = await frame();
    expect(screen).toContain('Expected outcomes · Reject a wrong password');
    plan!.tests[1].addNote('Error message is shown', 'passed');
    (bridge as any).refreshPlan();
    screen = await frame();
    expect(screen.split('✓ Error message is shown').length).toBe(3);
  });

  it('opens a clicked test in a panel without taking the prompt away', async () => {
    const { frame, mockMouse, mockInput, executed } = await mount();
    const screen = await frame();
    const rows = screen.split('\n');
    const y = rows.findIndex((row) => row.includes('○ Reset a forgotten password'));
    const x = rows[y].indexOf('Reset a forgotten');
    await mockMouse.click(x, y);
    const opened = await frame();
    expect(opened).toContain('test 3');
    expect(opened).toContain('EXPECTED OUTCOMES');
    expect(opened).toContain('Reset email sent');
    await mockInput.typeText('/research');
    await frame();
    mockInput.pressEnter();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual(['/research']);
    mockInput.pressEscape();
    expect(await frame()).not.toContain('EXPECTED OUTCOMES');
  });

  it('groups what the session produced and opens an artifact on click', async () => {
    const { frame, mockMouse, bridge, files } = await mount();
    files.push({ kind: 'tests', name: 'sign-in.js', path: '/out/tests/sign-in.js', title: 'sign-in', detail: '', modifiedAt: Date.now() });
    files.push({ kind: 'plans', name: 'sign-in.md', path: '/out/plans/sign-in.md', title: 'Sign in flows', detail: '', modifiedAt: Date.now() });
    (bridge as any).collectProduced();
    const screen = await frame();
    expect(screen).toContain('tests · 1');
    expect(screen).toContain('plans · 1');
    const rows = screen.split('\n');
    const y = rows.findIndex((row) => row.includes('  sign-in'));
    await mockMouse.click(rows[y].indexOf('sign-in'), y);
    expect(await frame()).toContain('/out/tests/sign-in.js');
  });
});

describe('TUI focus', () => {
  it('keeps typing into the prompt after a click elsewhere', async () => {
    const { frame, mockInput, mockMouse, executed } = await mount();
    await frame();
    await mockMouse.click(20, 10);
    await frame();
    await mockMouse.click(150, 5);
    await frame();
    await mockInput.typeText('/research');
    await frame();
    mockInput.pressEnter();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual(['/research']);
  });

  it('keeps typing into the prompt after the terminal loses and regains focus', async () => {
    const { frame, mockInput, renderer, executed } = await mount();
    await frame();
    renderer.emit('blur');
    renderer.emit('focus');
    await frame();
    await mockInput.typeText('/research');
    await frame();
    mockInput.pressEnter();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual(['/research']);
  });
});

describe('TUI', () => {
  it('shows the page, the plan with statuses and the models', async () => {
    const { frame } = await mount();
    const screen = await frame();
    expect(screen).toContain('Sign in · Example');
    expect(screen).toContain('TESTS 1/3 ✓1');
    expect(screen).toContain('✓ Sign in with valid credentials');
    expect(screen).toContain('○ Error message is shown');
    expect(screen).toContain('▶ Reject a wrong password');
    expect(screen).toContain('claude-haiku-5-5');
  });

  it('hides the sidebar on a narrow terminal', async () => {
    const { frame } = await mount(80, 30);
    expect(await frame()).not.toContain('TESTS 1/3');
  });

  it('suggests commands while typing and submits on enter', async () => {
    const { frame, mockInput, executed } = await mount();
    await mockInput.typeText('/resea');
    expect(await frame()).toContain('/research');
    mockInput.pressTab();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual(['/research']);
  });

  it('interrupts the running agent on escape', async () => {
    const { frame, mockInput, bridge } = await mount();
    let interrupted = 0;
    bridge.interrupt = () => {
      interrupted++;
    };
    bridge.store.set({ phase: 'running', operation: { label: '/explore', startedAt: Date.now() } });
    await frame();
    mockInput.pressEscape();
    await frame();
    expect(interrupted).toBe(1);
  });

  it('closes an overlay on escape without interrupting', async () => {
    const { frame, mockInput, bridge } = await mount();
    let interrupted = 0;
    bridge.interrupt = () => {
      interrupted++;
    };
    bridge.store.set({ phase: 'running', operation: { label: '/explore', startedAt: Date.now() } });
    mockInput.pressKey('p', { ctrl: true });
    expect(await frame()).toContain('Commands');
    mockInput.pressEscape();
    expect(await frame()).not.toContain('search actions');
    expect(interrupted).toBe(0);
  });

  it('shows the agent question and stops the run on ctrl+c', async () => {
    const { frame, mockInput, bridge } = await mount();
    bridge.store.set({ phase: 'running', operation: { label: '/test *', startedAt: Date.now() } });
    const answer = executionController.requestInput('Test interrupted. Enter new instruction');
    expect(await frame()).toContain('Test interrupted. Enter new instruction');
    mockInput.pressCtrlC();
    expect(await answer).toBeNull();
    expect(executionController.isStopRequested()).toBe(true);
    expect(await frame()).toContain('STOPPING');
  });

  it('lists the current plan and runs the selected test', async () => {
    const { frame, mockInput, executed } = await mount();
    mockInput.pressKey('e', { ctrl: true });
    const screen = await frame();
    expect(screen).toContain('Plan · Sign in flows');
    expect(screen).toContain('Click Sign in');
    mockInput.pressArrow('down');
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(executed).toEqual(['/test 2']);
  });
});
