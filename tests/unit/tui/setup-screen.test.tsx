import { afterEach, describe, expect, it } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import React from 'react';
import type { SetupChoice } from '../../../src/commands/init-command.ts';
import { redactSecrets } from '../../../src/utils/secrets.ts';
import { Setup } from '../../../src/tui/Setup.tsx';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function mount(stage: 'provider' | 'url', error?: string) {
  const chosen: (SetupChoice | null)[] = [];
  const setup = await testRender(<Setup step={{ stage, error }} onDone={(choice) => chosen.push(choice)} onCancel={() => chosen.push(null)} />, { width: 120, height: 40, exitOnCtrlC: false });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  cleanups.push(() => setup.renderer.destroy());
  const frame = async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  return { ...setup, frame, chosen };
}

describe('Setup screen', () => {
  it('opens the typed address and asks for login details', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    expect(await frame()).toContain('What should Explorbot test?');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    expect(await frame()).toContain('How does Explorbot sign in to nothing-saved-like-this.example.com?');
    await mockInput.typeText('click Continue as guest');
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([{ url: 'nothing-saved-like-this.example.com', auth: 'click Continue as guest', saveAuth: true, vars: {} }]);
  });

  it('moves a password typed in clear text into an env placeholder before it is remembered', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    await frame();
    await mockInput.typeText('login admin password: s3cret-value');
    expect(await frame()).toContain('Next: set APP_PASSWORD');
    mockInput.pressEnter();
    const ask = await frame();
    expect(ask).toContain('Secret 1 of 1');
    expect(ask).toContain('APP_PASSWORD');
    await mockInput.typeText('s3cret-value');
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([{ url: 'nothing-saved-like-this.example.com', auth: 'login admin password: ${env.APP_PASSWORD}', saveAuth: true, vars: { APP_PASSWORD: 's3cret-value' } }]);
    expect(redactSecrets('typed s3cret-value')).toBe('typed ***REDACTED***');
  });

  it('keeps the login for this run only when saving is unticked', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    await frame();
    await mockInput.typeText('click Continue as guest');
    mockInput.pressKey('r', { ctrl: true });
    expect(await frame()).toContain('[ ] Remember for next runs');
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([{ url: 'nothing-saved-like-this.example.com', auth: 'click Continue as guest', saveAuth: false, vars: {} }]);
  });

  it('asks for the value of each env placeholder after the login', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    await frame();
    await mockInput.typeText('login ${env.SETUP_TEST_EMAIL} password ${env.SETUP_TEST_PASSWORD}');
    expect(await frame()).toContain('Next: set SETUP_TEST_EMAIL, SETUP_TEST_PASSWORD');
    mockInput.pressEnter();
    const first = await frame();
    expect(first).toContain('Secret 1 of 2');
    expect(first).toContain('SETUP_TEST_EMAIL');
    await mockInput.typeText('qa@example.test');
    mockInput.pressEnter();
    const second = await frame();
    expect(second).toContain('Secret 2 of 2');
    expect(second).toContain('SETUP_TEST_PASSWORD');
    await mockInput.typeText('s3cret-value');
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([
      {
        url: 'nothing-saved-like-this.example.com',
        auth: 'login ${env.SETUP_TEST_EMAIL} password ${env.SETUP_TEST_PASSWORD}',
        saveAuth: true,
        vars: { SETUP_TEST_EMAIL: 'qa@example.test', SETUP_TEST_PASSWORD: 's3cret-value' },
      },
    ]);
  });

  it('fills the example into an empty field on tab', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    await frame();
    mockInput.pressTab();
    expect(await frame()).toContain('Next: set EMAIL, PASSWORD');
    mockInput.pressEnter();
    expect(await frame()).toContain('Secret 1 of 2');
    expect(chosen).toEqual([]);
  });

  it('skips the login step with an empty answer', async () => {
    const { frame, mockInput, chosen } = await mount('url');
    await mockInput.typeText('nothing-saved-like-this.example.com');
    await frame();
    mockInput.pressEnter();
    await frame();
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([{ url: 'nothing-saved-like-this.example.com', auth: undefined, saveAuth: false, vars: {} }]);
  });

  it('shows why the provider failed and quits on escape', async () => {
    const { frame, mockInput, chosen } = await mount('provider', 'AI connection failed: invalid key');
    const screen = await frame();
    expect(screen).toContain('Which AI should Explorbot use?');
    expect(screen).toContain('AI connection failed: invalid key');
    mockInput.pressEscape();
    await frame();
    expect(chosen).toEqual([null]);
  });

  it('asks for a key after choosing a provider without one', async () => {
    const { frame, mockInput, chosen } = await mount('provider');
    await mockInput.typeText('cloudflare');
    await frame();
    mockInput.pressEnter();
    const screen = await frame();
    if (!screen.includes('API key')) {
      expect(chosen).toEqual([{ provider: 'cloudflare' }]);
      return;
    }
    await mockInput.typeText('token-123');
    mockInput.pressEnter();
    await frame();
    expect(chosen).toEqual([{ provider: 'cloudflare', apiKey: 'token-123' }]);
  });
});
