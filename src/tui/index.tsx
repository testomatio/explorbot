import { type CliRenderer, createCliRenderer } from '@opentui/core';
import { type Root, createRoot } from '@opentui/react';
import { inspect } from 'node:util';
import React from 'react';
import { type SetupChoice, type SetupStep, applySetup, saveLoginKnowledge, setupStepFor } from '../commands/init-command.ts';
import { ConfigParser } from '../config.ts';
import { executionController } from '../execution-controller.ts';
import type { ExplorBot } from '../explorbot.ts';
import { siteUrlFromInput } from '../global-config.ts';
import { tag } from '../utils/logger.ts';
import { compactErrorMessage } from '../utils/strings.ts';
import { App } from './App.tsx';
import { SessionBridge } from './bridge.ts';
import { CrashScreen } from './CrashScreen.tsx';
import { Setup } from './Setup.tsx';
import { TuiStore } from './store.ts';
import { TuiTrace } from './trace.ts';

const CONSOLE_LEVELS = { log: 'info', info: 'info', debug: 'debug', warn: 'warning', error: 'error' } as const;
const SCREEN_INTERVAL_MS = 15000;
const SCREEN_SETTLE_MS = 250;
const WATCHDOG_MS = 2000;
const MAX_REMOUNTS = 5;

export async function launchTui(build: (startPath?: string) => ExplorBot, startPath?: string): Promise<void> {
  process.env.INK_RUNNING = 'true';
  process.env.OPENTUI_RUNNING = 'true';
  const trace = new TuiTrace();
  const renderer = await createCliRenderer({ exitOnCtrlC: false, useMouse: true, targetFps: 30, consoleMode: 'disabled' });
  trace.watch(renderer);
  trace.event('start', { argv: process.argv.slice(2), cwd: process.cwd(), term: process.env.TERM, bun: process.versions.bun, size: `${renderer.width}x${renderer.height}` });
  const root = createRoot(renderer);
  const store = new TuiStore();
  let remount = () => {};
  const restoreConsole = captureConsole(trace, () => remount());
  const stopTracing = traceSession(trace, renderer, store);
  let bridge: SessionBridge | null = null;
  let closed = false;
  let watchdog: ReturnType<typeof setInterval> | null = null;

  const teardown = () => {
    if (closed) return;
    closed = true;
    trace.screen('exit');
    if (watchdog) clearInterval(watchdog);
    stopTracing();
    bridge?.detach();
    restoreConsole();
    renderer.destroy();
    process.env.INK_RUNNING = '';
    process.env.OPENTUI_RUNNING = '';
    console.log(`TUI trace: ${trace.file}`);
  };

  process.once('exit', (code) => {
    trace.event('process-exit', { code });
    if (closed) return;
    teardown();
    const failure = store
      .get()
      .logs.filter((item) => item.type === 'error')
      .pop();
    if (failure) console.error(failure.content);
  });

  const explorBot = await prepare(root, trace, build, startPath).catch((error) => {
    trace.event('startup-failed', compactErrorMessage(error));
    teardown();
    console.error(`Failed to start: ${compactErrorMessage(error)}`);
    process.exit(1);
  });
  if (!explorBot) {
    teardown();
    process.exit(0);
  }

  const session = new SessionBridge(explorBot, store);
  bridge = session;
  const exit = async () => {
    if (closed) return;
    trace.event('exit-requested');
    executionController.requestStop();
    teardown();
    await session.commandHandler.executeCommand('/exit');
    process.exit(0);
  };

  session.attach(exit);
  process.on('SIGTERM', exit);
  const mount = () =>
    root.render(
      <CrashScreen trace={trace}>
        <App bridge={session} />
      </CrashScreen>
    );
  let remounts = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  remount = () => {
    if (pending || remounts >= MAX_REMOUNTS) return;
    pending = setTimeout(() => {
      pending = null;
      remounts++;
      trace.event('remount', remounts);
      mount();
      store.set({ notice: `The screen failed to draw and was restored · details in ${trace.file}` });
    }, WATCHDOG_MS);
  };
  watchdog = setInterval(() => {
    if (!trace.isBlank()) return;
    trace.screen('watchdog');
    trace.event('blank-screen');
    remount();
  }, WATCHDOG_MS);
  mount();
  trace.event('session-ready', session.connections());
  await session.start();
}

async function prepare(root: Root, trace: TuiTrace, build: (startPath?: string) => ExplorBot, startPath?: string): Promise<ExplorBot | null> {
  let target = startPath;
  let login = '';
  while (true) {
    const explorBot = build(target);
    const error = await explorBot.startProviderOnly().then(
      () => null,
      (failure: unknown) => failure
    );
    if (!error && login) saveLoginKnowledge(explorBot, login);
    if (!error) {
      tag('info').log(`Files go to ${ConfigParser.getInstance().getOutputDir()} (knowledge, experience, reports, states)`);
      return explorBot;
    }

    const step = setupStepFor(error);
    trace.event('setup-step', step);
    const choice = await askSetup(root, trace, step);
    trace.event('setup-choice', { provider: choice?.provider, url: choice?.url, apiKey: !!choice?.apiKey, auth: !!choice?.auth, saveAuth: !!choice?.saveAuth, vars: Object.keys(choice?.vars || {}), cancelled: !choice });
    if (!choice) return null;
    applySetup(choice);
    if (choice.saveAuth && choice.auth) login = choice.auth;
    if (choice.url) target = siteUrlFromInput(choice.url);
  }
}

function askSetup(root: Root, trace: TuiTrace, step: SetupStep): Promise<SetupChoice | null> {
  setTimeout(() => trace.screen(`setup ${step.stage}`), SCREEN_SETTLE_MS);
  return new Promise((resolve) => {
    root.render(<Setup key={`${step.stage}:${step.error || ''}`} step={step} onDone={resolve} onCancel={() => resolve(null)} />);
  });
}

function traceSession(trace: TuiTrace, renderer: CliRenderer, store: TuiStore): () => void {
  let lastLog = 0;
  let previous = store.get();
  let settle: ReturnType<typeof setTimeout> | null = null;

  const onKey = (key: { name: string; ctrl: boolean; meta: boolean; shift: boolean }) => {
    if (key.name.length === 1 && !key.ctrl && !key.meta) return;
    trace.event('key', [key.ctrl && 'ctrl', key.meta && 'meta', key.shift && 'shift', key.name].filter(Boolean).join('+'));
  };

  const unsubscribe = store.subscribe(() => {
    const state = store.get();
    for (const item of state.logs.filter((log) => log.id > lastLog)) trace.event(`log.${item.type}`, item.content);
    lastLog = state.logs[state.logs.length - 1]?.id || lastLog;

    const changes: Record<string, unknown> = {};
    if (state.phase !== previous.phase) changes.phase = state.phase;
    if (state.overlay !== previous.overlay) changes.overlay = state.overlay?.type || null;
    if (state.ask !== previous.ask) changes.ask = state.ask;
    if (state.operation?.label !== previous.operation?.label) changes.operation = state.operation?.label || null;
    if (state.queue !== previous.queue) changes.queue = state.queue;
    if (state.page?.url !== previous.page?.url) changes.page = state.page?.url;
    previous = state;
    if (!Object.keys(changes).length) return;
    trace.event('state', changes);
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => trace.screen(Object.keys(changes).join(',')), SCREEN_SETTLE_MS);
  });

  const onError = (error: unknown) => {
    trace.event('uncaught', inspect(error, { depth: 4 }));
    trace.screen('uncaught');
  };

  const onResize = (width: number, height: number) => trace.event('resize', `${width}x${height}`);
  const interval = setInterval(() => {
    if (!process.env.OPENTUI_RUNNING || !store.get().logs.length) return;
    trace.screen('periodic');
  }, SCREEN_INTERVAL_MS);

  renderer.keyInput.on('keypress', onKey);
  renderer.on('resize', onResize);
  process.on('uncaughtException', onError);
  process.on('unhandledRejection', onError);

  return () => {
    unsubscribe();
    clearInterval(interval);
    if (settle) clearTimeout(settle);
    renderer.keyInput.off('keypress', onKey);
    renderer.off('resize', onResize);
    process.off('uncaughtException', onError);
    process.off('unhandledRejection', onError);
  };
}

function captureConsole(trace: TuiTrace, onReactError: () => void): () => void {
  const original = { log: console.log, info: console.info, debug: console.debug, warn: console.warn, error: console.error };
  let writing = false;
  for (const [method, level] of Object.entries(CONSOLE_LEVELS)) {
    console[method as keyof typeof CONSOLE_LEVELS] = (...args: unknown[]) => {
      if (writing) return;
      writing = true;
      const shown = args.map((arg) => {
        if (typeof arg === 'string') return arg;
        if (arg instanceof Error) return arg.stack || arg.message;
        return inspect(arg, { depth: 4 });
      });
      if ((args[1] as { componentStack?: string })?.componentStack) {
        trace.event('react-error', shown.join('\n'));
        onReactError();
      }
      tag(level).log(...shown);
      writing = false;
    };
  }
  return () => Object.assign(console, original);
}
