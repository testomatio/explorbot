import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Decision } from '../../../src/ai/judge.ts';
import { Navigator } from '../../../src/ai/navigator.ts';
import { getEndpointFilePath } from '../../../src/browser-server.ts';
import { ConfigParser } from '../../../src/config.ts';
import { ExplorBot } from '../../../src/explorbot.ts';
import { SettledExpectation, TestResult } from '../../../src/test-plan.ts';
import { renderEnvelope } from '../src/envelope.ts';
import { MoliSession } from '../src/moli-session.ts';
import { Prima } from '../src/prima.ts';

let artifactsRoot: string;

beforeAll(() => {
  ConfigParser.resetForTesting();
  ConfigParser.setupTestConfig();
  artifactsRoot = mkdtempSync(path.join(tmpdir(), 'prima-'));
  spyOn(MoliSession, 'registryDir').mockReturnValue(path.join(artifactsRoot, 'browsers'));
});

afterAll(() => {
  ConfigParser.cleanupAllTestDirectories();
  rmSync(artifactsRoot, { recursive: true, force: true });
});

function fakeState(over: Record<string, unknown> = {}) {
  return {
    url: 'https://app.example.com/login',
    title: 'Login',
    hash: 'login_h1_login',
    getStateHash: () => 'login_h1_login',
    ariaSnapshot: '- textbox "Email"\n- button "Sign in"',
    combinedHtml: () => '<form></form>',
    simplifiedHtml: async () => '<form><button>Sign in</button></form>',
    toToolResult: async () => ({ pageDiff: { urlChanged: false, ariaChanges: null } }),
    ...over,
  };
}

function failingExplorer() {
  return {
    action: () => ({
      execute: async () => {
        throw new Error("locator 'text=Login' not found");
      },
    }),
    capture: async () => fakeState(),
  };
}

function toolExecution(code: string, success = true, message?: string) {
  return { toolName: 'click', input: { commands: [code] }, output: { success, code, message }, wasSuccessful: success };
}

function completedExecution(numbers: number[], proof: string) {
  return { toolName: 'completed', input: { numbers, proof }, output: { success: true, action: 'completed' }, wasSuccessful: true };
}

function blockedExecution(instruction: number, reason: string) {
  return { toolName: 'blocked', input: { instruction, reason }, output: { success: true, action: 'blocked' }, wasSuccessful: true };
}

function fakeProvider(invokeConversation: (...args: any[]) => Promise<any>, prompts: string[] = []) {
  return {
    startConversation: () => ({ addUserText: (text: string) => prompts.push(text) }),
    invokeConversation,
  };
}

function fakePrima(options: Record<string, unknown> = {}) {
  const prima = new Prima({ instance: 'default', ...options });
  const executed: string[] = [];
  const executeOptions: unknown[] = [];
  const stateListeners: Array<(transition: any) => void> = [];
  const after = fakeState({
    url: 'https://app.example.com/dashboard',
    title: 'Dashboard',
    hash: 'dashboard_h1_dashboard',
    getStateHash: () => 'dashboard_h1_dashboard',
    toToolResult: async () => ({ pageDiff: { urlChanged: true, messages: ['Signed in as admin'] } }),
  });
  (prima as any).bot = {
    getExplorer: () => ({
      action: () => ({
        execute: async (code: string, opts?: unknown) => {
          executed.push(code);
          executeOptions.push(opts);
          return { actionResult: after, lastError: null };
        },
      }),
      capture: async () => after,
      withPage: async (fn: (page: any) => any) => fn({ locator: () => ({ ariaSnapshot: async () => `${(prima as any).bot.stateManager().getCurrentState().ariaSnapshot}\n- button "Refreshed" [ref=e7]` }) }),
    }),
    stateManager: () => ({
      getCurrentState: () => fakeState(),
      getVisitCount: () => 1,
      onStateChange: (listener: (transition: any) => void) => {
        stateListeners.push(listener);
        return () => stateListeners.splice(stateListeners.indexOf(listener), 1);
      },
    }),
    getCurrentState: () => fakeState(),
    getConfig: () => ({}),
    requestStore: () => ({ getCapturedRequests: () => [] }),
    getProvider: () => ({ chat: async () => '', generateObject: async () => ({ object: { steps: [] } }) }),
    agentResearcher: () => ({ enable: () => {}, disable: () => {} }),
  };
  (prima as any).artifactsDir = artifactsRoot;
  return { prima, executed, executeOptions, stateListeners };
}

describe('Prima.pw', () => {
  test('rejects non-function argument as tool error without executing', async () => {
    const { prima, executed } = fakePrima();
    const envelope = await prima.pw("page.click('text=Login')");
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('tool:');
    expect(envelope.failure?.error).toContain('function');
    expect(envelope.failure?.compactAria).toContain('button');
    expect(executed.length).toBe(0);
  });

  test('executes wrapped function and returns success envelope data', async () => {
    const { prima, executed, executeOptions } = fakePrima();
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");
    expect(executed[0]).toContain('I.usePlaywrightTo');
    expect(executeOptions[0]).toEqual({ verbatim: true });
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe("pw ({ page }) => page.click('text=Login')");
    expect(envelope.used).toEqual(["({ page }) => page.click('text=Login')"]);
    expect(envelope.page.url).toBe('https://app.example.com/dashboard');
    expect(envelope.page.previousUrl).toBe('https://app.example.com/login');
    expect(envelope.page.state).toBe('dashboard_h1_dashboard');
    expect(envelope.page.visits).toBe(1);
  });

  test('reports page changes from the action pipeline diff and writes artifacts', async () => {
    const { prima } = fakePrima();
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");
    expect(envelope.changes).toContain('left https://app.example.com/login for https://app.example.com/dashboard');
    expect(envelope.changes).toContain('Signed in as admin');
    expect(envelope.status).toMatch(/^[0-9a-f]{15}$/);
    expect(existsSync(path.join(artifactsRoot, envelope.status!, 'aria.yml'))).toBe(true);
    expect(existsSync(path.join(artifactsRoot, envelope.status!, 'page.html'))).toBe(true);
    expect(existsSync(path.join(artifactsRoot, envelope.status!, 'network.jsonl'))).toBe(false);
    expect(envelope.artifacts?.aria).toBe(path.join(artifactsRoot, envelope.status!, 'aria.yml'));
    expect(envelope.artifacts?.network).toBeUndefined();
    expect(envelope.instance.name).toBe('default');
  });

  test('the network artifact holds the requests the browser was seen to make', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.requestStore = () => ({ getCapturedRequests: () => [{ method: 'POST', path: '/api/session', status: 201 }] });
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");

    const lines = readFileSync(envelope.artifacts!.network!, 'utf-8').trim().split('\n');
    expect(lines.length).toBe(1);
    expect(JSON.parse(lines[0]).path).toBe('/api/session');
  });

  test('status points at the artifacts instead of printing the page tree back', async () => {
    const { prima } = fakePrima();
    const first = await prima.pw("({ page }) => page.click('text=Login')");
    const envelope = await prima.status(first.status!);

    expect(envelope.changes).toBeUndefined();
    expect(envelope.page.url).toBe('https://app.example.com/dashboard');
    expect(envelope.artifacts?.aria).toContain('aria.yml');
    expect(envelope.artifacts?.html).toContain('page.html');
  });

  test('execution error returns failure envelope with captured page', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getExplorer = () => ({
      action: () => ({
        execute: async () => {
          throw new Error("locator 'text=Login' not found");
        },
      }),
      capture: async () => fakeState({ url: 'https://app.example.com/login' }),
    });
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain("locator 'text=Login' not found");
    expect(envelope.page.url).toBe('https://app.example.com/login');
    expect(envelope.status).toBeTruthy();
  });

  test('unrecoverable browser still returns a failure envelope when capture fails too', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getExplorer = () => ({
      action: () => ({
        execute: async () => {
          throw new Error('Browser page is unavailable before action');
        },
      }),
      capture: async () => {
        throw new Error('Target page, context or browser has been closed');
      },
    });
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('Browser page is unavailable');
    expect(envelope.page.url).toContain('/login');
    expect(envelope.status).toBeTruthy();
  });

  test('missing explorer returns a failure envelope instead of rejecting', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getExplorer = () => undefined;
    const envelope = await prima.pw("({ page }) => page.click('text=Login')");
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toBeTruthy();
    expect(envelope.page.url).toContain('/login');
  });
});

describe('Prima failure never substitutes a target', () => {
  test('a failed pw fails without consulting the navigator', async () => {
    const { prima } = fakePrima();
    let called = false;
    (prima as any).bot.getExplorer = failingExplorer;
    (prima as any).bot.agentNavigator = () => {
      called = true;
      return { resolveState: async () => true };
    };

    const envelope = await prima.pw("({ page }) => page.click('text=Login')");

    expect(called).toBe(false);
    expect(envelope.ok).toBe(false);
    expect(envelope.used).toBeUndefined();
    expect(envelope.failure?.error).toContain("locator 'text=Login' not found");
    expect(envelope.failure?.compactAria).toContain('button');
    expect(envelope.status).toBeTruthy();
  });

  test('a failed pw carries no healed marker', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getExplorer = failingExplorer;

    const envelope = await prima.pw("({ page }) => page.click('text=Login')");

    expect(envelope).not.toHaveProperty('healed');
    expect(envelope).not.toHaveProperty('healNote');
  });
});

describe('Prima.start', () => {
  test('never launches a browser and points at session creation when nothing is alive', async () => {
    const prima = new Prima({ instance: 'default' });
    let started = false;
    (prima as any).bot = {
      start: async () => {
        started = true;
      },
    };
    (prima as any).discover = () => ({ candidates: [] });
    await expect(prima.start()).rejects.toThrow(/playwright-cli open/);
    expect(started).toBe(false);
  });

  test('leaves the explorbot reporter switched off', () => {
    const prima = new Prima({ instance: 'default' });

    expect((prima as any).bot.reporter().isEnabled()).toBe(false);
    expect(process.env.TESTOMATIO_HTML_REPORT_SAVE).toBeUndefined();
    expect(process.env.TESTOMATIO_MARKDOWN_REPORT_SAVE).toBeUndefined();
  });
});

describe('Prima attach ladder', () => {
  const descriptor = { file: 'a', title: 'default', endpoint: '/tmp/pw/a.sock', workspaceDir: process.cwd(), browserName: 'chromium', playwrightLib: '/lib/pw' };

  function ladderPrima(options: Record<string, unknown> = {}) {
    const prima = new Prima({ instance: 'default', ...options });
    const calls: string[] = [];
    (prima as any).bot = { start: async () => calls.push('bot.start'), getCurrentState: () => null, agentResearcher: () => ({ disable: () => {} }) };
    return { prima, calls };
  }

  test('start attaches to workspace playwright-cli browser before own daemon', async () => {
    const { prima, calls } = ladderPrima();
    (prima as any).discover = () => ({ match: descriptor, candidates: [] });
    (prima as any).attachToEndpoint = async () => {
      calls.push('attach');
      return true;
    };
    (prima as any).connectOwnInstance = async () => {
      calls.push('own');
      return true;
    };

    await prima.start();
    expect(calls).toEqual(['attach', 'bot.start']);
  });

  test('dead playwright-cli descriptor falls through to the own instance', async () => {
    const { prima, calls } = ladderPrima();
    (prima as any).discover = () => ({ match: descriptor, candidates: [descriptor] });
    (prima as any).attachToEndpoint = async () => {
      calls.push('attach');
      return false;
    };
    (prima as any).connectOwnInstance = async () => {
      calls.push('own');
      return true;
    };

    await prima.start();
    expect(calls).toEqual(['attach', 'own', 'bot.start']);
  });

  test('start uses explicitly started own instance when nothing attachable', async () => {
    const { prima, calls } = ladderPrima();
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).attachToEndpoint = async () => {
      calls.push('attach');
      return true;
    };
    (prima as any).connectOwnInstance = async () => {
      calls.push('own');
      return true;
    };

    await prima.start();
    expect(calls).toEqual(['own', 'bot.start']);
  });

  test('explicit endpoint attaches without discovery', async () => {
    const { prima } = ladderPrima({ endpoint: 'ws://127.0.0.1:4321/session' });
    const attached: any[] = [];
    (prima as any).discover = () => {
      throw new Error('discovery must be skipped for an explicit endpoint');
    };
    (prima as any).attachToEndpoint = async (target: unknown) => {
      attached.push(target);
      return true;
    };

    await prima.start();
    expect(attached.length).toBe(1);
    expect(attached[0].endpoint).toBe('ws://127.0.0.1:4321/session');
  });

  test('unreachable explicit endpoint fails naming the endpoint', async () => {
    const { prima } = ladderPrima({ endpoint: 'ws://127.0.0.1:4321/session' });
    (prima as any).attachToEndpoint = async () => false;

    await expect(prima.start()).rejects.toThrow(/ws:\/\/127.0.0.1:4321\/session/);
  });

  test('start fails with playwright-cli guidance when no session exists anywhere', async () => {
    const { prima } = ladderPrima();
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).connectOwnInstance = async () => false;

    await expect(prima.start()).rejects.toThrow(/playwright-cli open/);
  });

  test('ambiguous sessions surface as tool error listing candidates', async () => {
    const { prima } = ladderPrima();
    (prima as any).discover = () => ({ candidates: [{ title: 'auth' }, { title: 'smoke' }] });

    await expect(prima.start()).rejects.toThrow(/auth.*smoke|smoke.*auth/);
  });

  test('a stale descriptor is skipped so a live session beside it still wins', async () => {
    const { prima } = fakePrima();
    const stale = { ...descriptor, title: 'default', endpoint: '/tmp/pw/stale.sock' };
    const live = { ...descriptor, title: 'auth', endpoint: '/tmp/pw/auth.sock' };
    const disconnected: string[] = [];
    (prima as any).connectDescriptor = async (candidate: any) => {
      if (candidate.endpoint === stale.endpoint) return null;
      return { endpoint: candidate.endpoint, close: async () => disconnected.push(candidate.endpoint) };
    };

    const discovery = await (prima as any).discover([stale, live]);
    expect(discovery.match?.title).toBe('auth');
    expect(discovery.candidates.map((candidate: any) => candidate.title)).toEqual(['auth']);
    expect(discovery.browser?.endpoint).toBe(live.endpoint);
    expect(disconnected).toEqual([]);
  });

  test('probe connections that are not attached to are disconnected', async () => {
    const { prima } = fakePrima();
    const first = { ...descriptor, title: 'auth' };
    const second = { ...descriptor, title: 'smoke', endpoint: '/tmp/pw/smoke.sock' };
    const disconnected: string[] = [];
    (prima as any).connectDescriptor = async (candidate: any) => ({ close: async () => disconnected.push(candidate.title) });

    const discovery = await (prima as any).discover([first, second]);
    expect(discovery.match).toBeUndefined();
    expect(discovery.candidates.length).toBe(2);
    expect(disconnected.sort()).toEqual(['auth', 'smoke']);
  });

  test('the probed connection is reused instead of connecting twice', async () => {
    const { prima } = fakePrima();
    let connects = 0;
    const injected: any[] = [];
    (prima as any).bot.attachBrowser = (browser: unknown) => injected.push(browser);
    (prima as any).connectDescriptor = async () => {
      connects++;
      return { contexts: () => [] };
    };

    const discovery = await (prima as any).discover([descriptor]);
    expect(await (prima as any).attachToEndpoint(discovery.match, discovery.browser)).toBe(true);
    expect(connects).toBe(1);
    expect(injected[0]).toBe(discovery.browser);
  });

  test('attached session is injected into the browser and reported in the instance block', async () => {
    const { prima } = fakePrima();
    const injected: any[] = [];
    (prima as any).bot.attachBrowser = (browser: unknown) => injected.push(browser);
    (prima as any).connectDescriptor = async () => ({ contexts: () => [] });

    const attached = await (prima as any).attachToEndpoint({ ...descriptor, title: 'auth', workspaceDir: '/work/app' });
    expect(attached).toBe(true);
    expect(injected.length).toBe(1);

    const info = await prima.instanceInfo();
    expect(info.attached).toContain('auth');
    expect(info.attached).toContain('/work/app');
  });

  test('endpoint attachment is reported by its endpoint', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.attachBrowser = () => {};
    (prima as any).connectDescriptor = async () => ({ contexts: () => [] });

    await (prima as any).attachToEndpoint({ ...descriptor, title: '', workspaceDir: '', endpoint: 'ws://127.0.0.1:4321/session' });
    const info = await prima.instanceInfo();
    expect(info.attached).toContain('ws://127.0.0.1:4321/session');
  });

  test('descriptor that cannot be connected reports no attachment', async () => {
    const { prima } = fakePrima();
    (prima as any).connectDescriptor = async () => null;

    expect(await (prima as any).attachToEndpoint(descriptor)).toBe(false);
    expect((await prima.instanceInfo()).attached).toBeUndefined();
  });
});

describe('Prima.do', () => {
  test('runs a bounded AI loop over the instruction set', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls > 1) return { toolExecutions: [] };
        return { toolExecutions: [toolExecution("I.click('Login')"), completedExecution([1, 2], 'the invoice PDF is open')] };
      }, prompts);

    const envelope = await prima.do(['open the first invoice', 'download its PDF']);

    expect(prompts.join('\n')).toContain('open the first invoice');
    expect(prompts.join('\n')).toContain('download its PDF');
    expect(prompts.join('\n')).toContain('button "Sign in"');
    expect(envelope.steps?.[0]).toMatchObject({ label: "I.click('Login')", ok: true });
    expect(envelope.ok).toBe(true);
    expect(calls).toBe(1);
  });

  test('every instruction is reported in order with the actions that proved it', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'the invoice list is open')] };
        return { toolExecutions: [toolExecution("I.click('Download')"), completedExecution([2], 'the PDF opened in a new tab')] };
      });

    const envelope = await prima.do(['open the invoices page', 'download the PDF']);

    expect(envelope.ok).toBe(true);
    expect(envelope.steps).toEqual([
      { label: "I.click('Invoices')", ok: true, proof: '' },
      { label: 'done: open the invoices page', ok: true, proof: 'the invoice list is open' },
      { label: "I.click('Download')", ok: true, proof: '' },
      { label: 'done: download the PDF', ok: true, proof: 'the PDF opened in a new tab' },
    ]);
  });

  test('one report closing several instructions is logged once, not once per instruction', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [toolExecution("I.click('Overview')"), completedExecution([1, 2], 'the workflow list is shown')] }));

    const envelope = await prima.do(['click the overview button', 'confirm the workflow list appears']);

    expect(envelope.steps?.map((step) => step.label)).toEqual(["I.click('Overview')", 'done: click the overview button; confirm the workflow list appears']);
    expect(envelope.steps?.filter((step) => step.proof === 'the workflow list is shown')).toHaveLength(1);
  });

  test('the page diff is reported once, under changes, not again under every step', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [toolExecution("I.click('Overview')"), completedExecution([1], 'the list is shown')] }));

    const envelope = await prima.do(['click the overview button']);

    expect(envelope.changes).toBeUndefined();
    expect(envelope.used).toBeUndefined();
    expect(envelope.steps?.some((step) => step.label === "I.click('Overview')")).toBe(true);
  });

  test('an instruction reported without any action behind it says so rather than being rejected', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [completedExecution([1], 'no cookie banner is present on this page')] }));

    const envelope = await prima.do(['dismiss the cookie banner if one appeared']);

    expect(envelope.ok).toBe(true);
    expect(envelope.steps).toEqual([{ label: 'done: dismiss the cookie banner if one appeared', ok: true, proof: 'no cookie banner is present on this page' }]);
  });

  test('the remaining instructions are re-stated as the ledger closes, and finished ones are not', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'list is open')] };
        return { toolExecutions: [toolExecution("I.click('Download')"), completedExecution([2], 'pdf is open')] };
      }, prompts);

    await prima.do(['open the invoices page', 'download the PDF']);

    const progress = prompts.find((prompt) => prompt.startsWith('<progress>'));
    expect(progress).toContain('1. done — open the invoices page (list is open)');
    expect(progress).toContain('2. open — download the PDF');
  });

  test('a model that narrates instead of reporting is asked once for the ledger', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')")] };
        if (calls === 2) return { toolExecutions: [], response: { text: 'I opened the invoices page.' } };
        return { toolExecutions: [completedExecution([1], 'the invoice list is open')] };
      }, prompts);

    const envelope = await prima.do(['open the invoices page']);

    expect(prompts.join('\n')).toContain('still unreported');
    expect(envelope.ok).toBe(true);
    expect(calls).toBe(3);
  });

  test('a model that will not report even when asked stops rather than looping', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')")] };
        return { toolExecutions: [], response: { text: 'I opened the invoices page.' } };
      });

    const envelope = await prima.do(['open the invoices page']);

    expect(envelope.ok).toBe(true);
    expect(envelope.steps?.at(-1)).toMatchObject({ label: 'open the invoices page', unconfirmed: true });
    expect(calls).toBe(4);
  });

  test('instructions left unreported are settled from what the run actually did', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')"), toolExecution("I.click('Download')")] };
        if (calls === 2) return { toolExecutions: [], response: { text: 'Both done.' } };
        if (calls === 3) return { toolExecutions: [], response: { text: 'Still both done.' } };
        return { toolExecutions: [completedExecution([1, 2], 'the invoice list opened and the PDF downloaded')] };
      }, prompts);

    const envelope = await prima.do(['open the invoices page', 'download the PDF']);

    expect(envelope.ok).toBe(true);
    expect(prompts.join('\n')).toContain('The run is over and these instructions were never reported');
    expect(envelope.steps?.every((step) => step.ok)).toBe(true);
  });

  test('a confident judge settles unreported instructions without asking the model again', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    const questions: Array<{ question: string; state: any }> = [];
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        if (!prompts.some((prompt) => prompt.includes('still unreported'))) return { toolExecutions: [toolExecution("I.click('Invoices')")] };
        return { toolExecutions: [], response: { text: 'Done.' } };
      }, prompts);
    (prima as any).bot.judge = () => ({
      decide: async (question: string, _options: null, state: any) => {
        questions.push({ question, state });
        return new Decision('yes', 0.9);
      },
    });

    const envelope = await prima.do(['open the invoices page']);

    expect(prompts.join('\n')).not.toContain('The run is over');
    expect(questions[0].question).toContain('open the invoices page');
    expect(questions[0].state.actions).toContain("I.click('Invoices')");
    expect(envelope.steps?.every((step) => step.ok)).toBe(true);
  });

  test('an undecided judge leaves unreported instructions to the model', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')")] };
        if (calls < 4) return { toolExecutions: [], response: { text: 'Done.' } };
        return { toolExecutions: [completedExecution([1], 'the invoice list is open')] };
      }, prompts);
    (prima as any).bot.judge = () => ({ decide: async () => new Decision(null, 0.4) });

    const envelope = await prima.do(['open the invoices page']);

    expect(prompts.join('\n')).toContain('The run is over');
    expect(envelope.steps?.every((step) => step.ok)).toBe(true);
  });

  test('each action leaves the page it produced beside the log', async () => {
    const { prima } = fakePrima();
    const clicked = { ...toolExecution("I.click('Invoices')"), output: { success: true, code: "I.click('Invoices')", pageDiff: { ariaChanges: 'added:\n  - heading "Dashboard"' } } };
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [clicked, completedExecution([1], 'the list is open')] }));

    const envelope = await prima.do(['open the invoices page']);
    const dir = envelope.stepFiles!;

    expect(existsSync(path.join(dir, '1-i_click__invoices__.aria.yaml'))).toBe(true);
    expect(existsSync(path.join(dir, '1-i_click__invoices__.html'))).toBe(true);
    expect(readFileSync(path.join(dir, '1-i_click__invoices__.diff.yaml'), 'utf-8')).toContain('heading "Dashboard"');
  });

  test('an instruction the model never reported is marked unconfirmed, not failed', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'list is open')] }));

    const envelope = await prima.do(['open the invoices page', 'download the PDF']);

    expect(envelope.ok).toBe(true);
    expect(envelope.failure).toBeUndefined();
    expect(envelope.verdict).toEqual({ status: 'inconclusive', reason: '1 of 2 instructions unconfirmed' });
    expect(envelope.steps?.at(-1)).toMatchObject({ label: 'download the PDF', unconfirmed: true });
    expect(envelope.steps?.at(-1)?.proof).toContain('without confirming');
  });

  test('an instruction the page could not carry out still fails the command', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'list is open'), blockedExecution(2, 'no download control on the invoice row')] }));

    const envelope = await prima.do(['open the invoices page', 'download the PDF']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('blocked: download the PDF');
    expect(envelope.failure?.error).toContain('no download control');
  });

  test('an AI error while settling the ledger is reported as its own step', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')")] };
        if (calls < 4) return { toolExecutions: [], response: { text: 'I opened the invoices page.' } };
        throw new Error('provider rejected the request');
      });

    const envelope = await prima.do(['open the invoices page']);
    const labels = envelope.steps?.map((step) => step.label) || [];

    expect(labels).toContain('settling which instructions were satisfied');
    expect(envelope.steps?.find((step) => step.label.startsWith('settling'))?.proof).toContain('provider rejected');
  });

  test('a stray failed action does not fail a sequence whose instructions all closed', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => ({
        toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'list is open'), toolExecution("I.pressKey('End')", false, 'No element is focused')],
      }));

    const envelope = await prima.do(['open the invoices page']);

    expect(envelope.ok).toBe(true);
  });

  test('caps iterations at the instruction budget', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        return { toolExecutions: [toolExecution("I.click('Next')")] };
      });

    // one extra call past each cap is the closing pass that asks for the unreported instructions
    await prima.do(['first step', 'second step']);
    expect(calls).toBe(6 + 1);

    calls = 0;
    await prima.do(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(calls).toBe(16 + 1);

    calls = 0;
    await prima.do(Array.from({ length: 20 }, (_, i) => `step ${i}`));
    expect(calls).toBe(24 + 1);
  });

  test('a failed tool execution fails the command instead of reaching for another element', async () => {
    const { prima } = fakePrima();
    let resolved = false;
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [toolExecution("I.click('Login')", false, 'element not found')] }));
    (prima as any).bot.agentNavigator = () => ({
      resolveState: async () => {
        resolved = true;
        return true;
      },
    });

    const envelope = await prima.do(['click the login link']);

    expect(resolved).toBe(false);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('element not found');
  });

  test('reports a failure when the model performs no action and keeps its explanation', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => fakeProvider(async () => ({ toolExecutions: [], response: { text: 'This page has no invoice list to open.' } }));

    const envelope = await prima.do(['open the first invoice']);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('No action was performed');
    expect(envelope.failure?.error).toContain('This page has no invoice list to open.');
  });

  test('re-injects fresh page context when the state changed between iterations', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    const states = [fakeState(), fakeState({ hash: 'dashboard_h1_dashboard', ariaSnapshot: '- heading "Dashboard"\n- link "Invoices"' })];
    let index = 0;
    let calls = 0;
    (prima as any).bot.stateManager = () => ({ getCurrentState: () => states[index], getVisitCount: () => 1 });
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls > 2) return { toolExecutions: [] };
        index = 1;
        return { toolExecutions: [toolExecution("I.click('Invoices')")] };
      }, prompts);

    await prima.do(['open the invoices page', 'read the first invoice']);

    const contexts = prompts.filter((prompt) => prompt.includes('<page url='));
    expect(contexts.length).toBe(2);
    expect(contexts[0]).toContain('button "Sign in"');
    expect(contexts[1]).toContain('heading "Dashboard"');
  });

  test('keeps the context when the state did not change between iterations', async () => {
    const { prima } = fakePrima();
    const prompts: string[] = [];
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls > 2) return { toolExecutions: [] };
        return { toolExecutions: [toolExecution("I.click('Invoices')")] };
      }, prompts);

    await prima.do(['open the invoices page', 'read the first invoice']);
    expect(prompts.filter((prompt) => prompt.includes('<page url=')).length).toBe(1);
  });

  test('a closed ledger ends the sequence instead of burning the remaining iteration budget', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'the invoice list is open')] };
        return { toolExecutions: [completedExecution([2], 'the first invoice is on screen')] };
      });

    const envelope = await prima.do(['open the invoices page', 'read the first invoice']);

    expect(calls).toBe(2);
    expect(envelope.ok).toBe(true);
  });

  test('an instruction the model reports as blocked fails the command and keeps its reason', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => ({
        toolExecutions: [toolExecution("I.click('Invoices')"), completedExecution([1], 'the list is open'), blockedExecution(2, 'no PDF link exists on this page')],
      }));

    const envelope = await prima.do(['open the invoices page', 'download the PDF']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('blocked: download the PDF — no PDF link exists on this page');
  });

  test('a failed check is logged but does not overrule the instruction the model closed', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) {
          return {
            toolExecutions: [{ toolName: 'verify', input: { assertion: 'debug panel is enabled' }, output: { success: false, action: 'verify', message: 'Verification failed' }, wasSuccessful: false }, toolExecution("I.click('Enable debug panel')")],
          };
        }
        return { toolExecutions: [completedExecution([1], 'the debug switch is on')] };
      });

    const envelope = await prima.do(['enable debug mode']);

    expect(envelope.ok).toBe(true);
    expect(envelope.steps?.[0]).toMatchObject({ label: 'verify: debug panel is enabled', ok: false });
  });

  test('a check that passes on a retry does not fail the command', async () => {
    const { prima } = fakePrima();
    let calls = 0;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async () => {
        calls++;
        if (calls === 1) return { toolExecutions: [toolExecution("I.click('Delete')"), { toolName: 'verify', input: { assertion: 'the row is gone' }, output: { success: false, action: 'verify', message: 'Verification failed' }, wasSuccessful: false }] };
        return { toolExecutions: [{ toolName: 'verify', input: { assertion: 'the row is gone' }, output: { success: true, action: 'verify', code: "I.dontSee('Item')" }, wasSuccessful: true }, completedExecution([1, 2], 'the row is gone')] };
      });

    const envelope = await prima.do(['delete the row', 'confirm it is gone']);

    expect(envelope.ok).toBe(true);
  });
  test('context() hands back the page tree first and drops to markup only when asked again', async () => {
    const { prima } = fakePrima();
    let captured: any;
    (prima as any).bot.getProvider = () =>
      fakeProvider(async (_conversation: unknown, tools: any) => {
        captured = tools.context;
        return { toolExecutions: [] };
      });

    await prima.do(['open the invoices page']);

    const first = await captured.execute({ reason: 'the control is not in my context' });
    expect(first.context).toContain('button "Refreshed"');
    expect(first.context).toContain('ref=e7');

    const second = await captured.execute({ reason: 'still cannot reach it' });
    expect(second.context).toContain('<form>');
  });
});

describe('Prima.check', () => {
  test('every --expected outcome is reported with its own result', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the editor opens', TestResult.PASSED);
        test.addNote('the draft is saved', TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({
      settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed'), new SettledExpectation('the draft is saved', 'failed'), new SettledExpectation('the list refreshes', 'unverified')],
    });

    const envelope = await prima.check('edit and save a skill', ['the editor opens', 'the draft is saved', 'the list refreshes']);

    expect(envelope.expectations).toEqual([
      { text: 'the editor opens', status: 'passed' },
      { text: 'the draft is saved', status: 'failed' },
      { text: 'the list refreshes', status: 'unverified' },
    ]);
  });

  test('steps list the executed CodeceptJS commands in order, not the tester notes', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('> ACT: opened the panel', TestResult.FAILED);
        test.addStep("I.click('Panel')", 10, 'passed');
        test.addStep("I.click('Row 1')", 10, 'passed');
        test.addStep("I.click('Edit')", 10, 'failed', 'element not found');
        test.addNote('the editor opens', TestResult.PASSED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed')] });

    const envelope = await prima.check('edit a skill', ['the editor opens']);

    expect(envelope.steps).toEqual([
      { label: "I.click('Panel')", ok: true, proof: '', state: 1 },
      { label: "I.click('Row 1')", ok: true, proof: '', state: 1 },
      { label: "I.click('Edit')", ok: false, proof: 'element not found', state: 1 },
    ]);
  });

  test('each step names the state it ran in, and every state visited is listed with its aria file', async () => {
    const { prima, stateListeners } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addStep("I.click('Settings')", 10, 'passed');
        for (const listener of stateListeners) listener({ toState: fakeState({ url: '/settings', hash: 'settings', ariaSnapshot: '- heading "Settings"' }) });
        test.addStep("I.see('Settings')", 10, 'passed');
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('settings open', 'passed')] });

    const envelope = await prima.check('open settings', ['settings open']);

    expect(envelope.steps?.map((step) => step.state)).toEqual([1, 2]);
    expect(envelope.states?.map((state) => state.url)).toEqual(['https://app.example.com/login', '/settings']);
    expect(readFileSync(envelope.states?.[1].aria || '', 'utf-8')).toBe('- heading "Settings"');
    expect(stateListeners).toHaveLength(0);
  });

  test('a page that needs no preparation goes straight to the tester', async () => {
    const { prima } = fakePrima();
    const prepared: string[][] = [];
    (prima as any).do = async (instructions: string[]) => {
      prepared.push(instructions);
      return { ok: true, steps: [] };
    };
    let tested = false;
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        tested = true;
        test.addNote('the list is sorted', TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the list is sorted', 'passed')] });

    await prima.check('sort the list', ['the list is sorted']);

    expect(prepared).toEqual([]);
    expect(tested).toBe(true);
  });

  test('preparation runs through do before the tester and is reported as prepare steps', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => ({ chat: async () => '', generateObject: async () => ({ object: { steps: ['open the projects page'] } }) });
    const order: string[] = [];
    (prima as any).do = async (instructions: string[]) => {
      order.push(`do: ${instructions.join('; ')}`);
      return { ok: true, steps: [{ label: 'done: open the projects page', ok: true, proof: '' }] };
    };
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        order.push('test');
        test.addNote('the list is sorted', TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the list is sorted', 'passed')] });

    const envelope = await prima.check('sort the list', ['the list is sorted']);

    expect(order).toEqual(['do: open the projects page', 'test']);
    expect(envelope.steps?.[0].label).toBe('prepare: done: open the projects page');
  });

  test('failed preparation stops the check before the tester runs', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => ({ chat: async () => '', generateObject: async () => ({ object: { steps: ['sign in'] } }) });
    (prima as any).do = async () => ({ ok: false, command: 'check sort the list', failure: { error: 'blocked: sign in' } });
    let tested = false;
    (prima as any).bot.agentTester = () => ({
      test: async () => {
        tested = true;
        return { success: true };
      },
    });

    const envelope = await prima.check('sort the list', ['the list is sorted']);

    expect(tested).toBe(false);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('the check never ran');
    expect(envelope.failure?.error).toContain('blocked: sign in');
  });

  test('the scenario stands in as the only outcome when none was given', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('edit and save a skill', TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('edit and save a skill', 'passed')] });

    const envelope = await prima.check('edit and save a skill');

    expect(envelope.ok).toBe(true);
    expect(envelope.expectations).toEqual([{ text: 'edit and save a skill', status: 'passed' }]);
  });

  test('the tester starts on the page already open instead of reloading the start url', async () => {
    const { prima } = fakePrima();
    let passed: any;
    (prima as any).bot.agentTester = () => ({
      test: async (test: any, options: any) => {
        passed = options;
        test.addNote('the editor opens', TestResult.PASSED);
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed')] });

    await prima.check('edit a skill', ['the editor opens']);

    expect(passed).toMatchObject({ startOnCurrentPage: true });
  });

  test('the verdict follows the outcomes, and one the run never checked is not a failure', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the editor opens', TestResult.PASSED);
        test.finish(TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({
      settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed'), new SettledExpectation('the list refreshes', 'unverified')],
    });

    const envelope = await prima.check('edit a skill', ['the editor opens', 'the list refreshes']);

    expect(envelope.ok).toBe(true);
    expect(envelope.failure).toBeUndefined();
  });

  test('a run that verified no outcome is not ok, and says what blocked it', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('Failed to sign in (form)', TestResult.FAILED);
        test.finish(TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the list is sorted', 'unverified', 'the run never got past sign in')] });

    const envelope = await prima.check('sort the list', ['the list is sorted']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toBe('not verified: the list is sorted');
    expect(renderEnvelope(envelope).split('the run never got past sign in').length).toBe(2);
  });

  test('a step that failed several times is listed once with its count', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addStep("I.click('Email')", 10, 'failed', 'first');
        test.addStep("I.click('Email')", 10, 'failed', 'second');
        test.addStep("I.fillField('Password', '***')", 10, 'failed', 'hidden');
        test.finish(TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('signed in', 'failed')] });

    const envelope = await prima.check('sign in', ['signed in']);

    expect(envelope.steps?.map((step) => step.label)).toEqual(["I.click('Email') (×2)", "I.fillField('Password', '***')"]);
  });

  test('page problems noticed on the way get their own section, not the answer', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the editor opens', TestResult.PASSED);
        test.addObservation('Console error: request failed');
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed')] });

    const envelope = await prima.check('edit a skill', ['the editor opens']);
    const output = renderEnvelope(envelope);

    expect(envelope.answer).toBeUndefined();
    expect(output).toContain('### Page issues');
    expect(output).toContain('- Console error: request failed');
    expect(output).not.toContain('### Answer');
  });

  test('a console error raised during a step is reported on that step', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addStep("I.fillField('Key', 'x')", 0, 'passed');
        test.addStep("I.click('Sign in')", 0, 'failed', 'click timed out');
        test.addObservation('Console error: Minified React error');
        test.finish(TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('signed in', 'failed')] });

    const envelope = await prima.check('sign in', ['signed in']);

    expect(envelope.steps?.[1].proof).toBe('click timed out\nConsole error: Minified React error');
    expect(envelope.pageIssues).toBeUndefined();
  });

  test('steps carry their offset into the recording when one is running', async () => {
    const { prima } = fakePrima();
    (prima as any).recordingStartedAt = performance.now();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addStep("I.click('Sign in')", 0, 'passed');
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('signed in', 'passed')] });

    const envelope = await prima.check('sign in', ['signed in']);

    expect(envelope.steps?.[0].at).toBeGreaterThanOrEqual(0);
    expect(renderEnvelope(envelope)).toMatch(/1\. ok {3}@\d+\.\ds I\.click/);
  });

  test('the verdict names a failed outcome, an unverified one, and a run that never finished', async () => {
    const run = async (expectations: SettledExpectation[], finish: boolean) => {
      const { prima } = fakePrima();
      (prima as any).bot.agentTester = () => ({
        test: async (test: any) => {
          test.addNote('execution stalled');
          if (finish) test.finish(TestResult.FAILED);
          return { success: false };
        },
      });
      (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => expectations });
      return (await prima.check('save', ['saved', 'listed'])).verdict;
    };

    expect(await run([new SettledExpectation('saved', 'passed'), new SettledExpectation('listed', 'failed')], true)).toEqual({ status: 'failed', reason: '1 of 2 outcomes failed' });
    expect(await run([new SettledExpectation('saved', 'passed'), new SettledExpectation('listed', 'unverified')], true)).toEqual({ status: 'passed', reason: '1 of 2 outcomes verified, 1 not verified' });
    expect(await run([new SettledExpectation('saved', 'unverified'), new SettledExpectation('listed', 'unverified')], true)).toEqual({ status: 'inconclusive', reason: 'no outcome could be verified' });
    expect((await run([new SettledExpectation('saved', 'passed')], false))?.status).toBe('inconclusive');
  });

  test('status prints the recorded output of a command again', async () => {
    const { prima } = fakePrima();
    const first = await prima.pw("({ page }) => page.click('text=Login')");
    first.verdict = { status: 'failed', reason: 'step 2 failed' };
    prima.record(first, 10);

    const replayed = await prima.status(first.status!);

    expect(replayed.verdict).toEqual({ status: 'failed', reason: 'step 2 failed' });
    expect(replayed.changes).toBe(first.changes);
  });

  test('an outcome the run showed failing names itself in the failure', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the draft is saved', TestResult.FAILED);
        test.finish(TestResult.FAILED);
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the draft is saved', 'failed')] });

    const envelope = await prima.check('save a skill', ['the draft is saved']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('not reached: the draft is saved');
  });

  test('a run that could not complete says so instead of reporting on the app', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('Browser page is unavailable');
        return { success: false };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the editor opens', 'unverified')] });

    const envelope = await prima.check('edit a skill', ['the editor opens']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('did not complete');
    expect(envelope.failure?.error).toContain('Browser page is unavailable');
  });

  test('the final page reaches the judge as a screenshot when vision is available', async () => {
    const { prima } = fakePrima();
    let judged: any;
    (prima as any).bot.getProvider = () => ({ hasVision: () => true, generateObject: async () => ({ object: { steps: [] } }) });
    (prima as any).bot.getExplorer = () => ({ capture: async (opts: any) => fakeState({ screenshot: opts?.screenshot ? Buffer.from('png') : undefined }) });
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the editor opens', TestResult.PASSED);
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({
      settleExpectations: async (_test: any, finalState: any) => {
        judged = finalState;
        return [new SettledExpectation('the editor opens', 'passed')];
      },
    });

    const envelope = await prima.check('edit a skill', ['the editor opens']);

    expect(judged?.screenshot).toBeTruthy();
    expect(envelope.warning).toBeUndefined();
  });

  test('outcomes settled without a screenshot warn that nothing backed them', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the editor opens', TestResult.PASSED);
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({ settleExpectations: async () => [new SettledExpectation('the editor opens', 'passed')] });

    const envelope = await prima.check('edit a skill', ['the editor opens']);

    expect(envelope.warning).toContain('run log alone');
    expect(envelope.ok).toBe(true);
  });

  test('an outcome the picture contradicts is reported as such, with the files to look at', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => ({ hasVision: () => true, generateObject: async () => ({ object: { steps: [] } }) });
    (prima as any).bot.getExplorer = () => ({ capture: async (opts: any) => fakeState({ screenshot: opts?.screenshot ? Buffer.from('png') : undefined }) });
    (prima as any).bot.agentTester = () => ({
      test: async (test: any) => {
        test.addNote('the new row is listed', TestResult.PASSED);
        test.finish(TestResult.PASSED);
        return { success: true };
      },
    });
    (prima as any).bot.agentPilot = () => ({
      settleExpectations: async () => [new SettledExpectation('the new row is listed', 'contradiction', 'the assertion found the row in the page structure; the screenshot shows an empty list')],
    });

    const envelope = await prima.check('add a row', ['the new row is listed']);

    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('the picture and the run disagree about: the new row is listed');
    expect(envelope.expectations?.[0].evidence).toContain('screenshot shows an empty list');
    expect(envelope.artifacts?.html).toContain('page.html');
    expect(envelope.artifacts?.aria).toContain('aria.yml');
    expect(envelope.artifacts?.screenshot).toContain('page.png');
  });

  test('state captures the page with a screenshot and names the open overlay, without a model', async () => {
    const { prima } = fakePrima();
    const captures: unknown[] = [];
    const explorer = (prima as any).bot.getExplorer();
    (prima as any).bot.getExplorer = () => ({
      ...explorer,
      capture: async (opts: unknown) => {
        captures.push(opts);
        return fakeState({ screenshot: Buffer.from('png'), overlay: { describe: () => 'dialog "Invite" opened' } });
      },
    });
    (prima as any).bot.getProvider = () => {
      throw new Error('state must not reach a model');
    };

    const envelope = await prima.state();

    expect(envelope.ok).toBe(true);
    expect(captures).toEqual([{ screenshot: true }]);
    expect(envelope.artifacts?.screenshot).toBeTruthy();
    expect(renderEnvelope(envelope)).toContain('overlay: dialog "Invite" opened');
  });

  test('state reports no overlay when none is open', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getExplorer = () => ({ capture: async () => fakeState({ overlay: { describe: () => '' } }) });

    const envelope = await prima.state();

    expect(envelope.overlay).toBe('none');
  });

  test('ask defaults to vision via screenshot analysis', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => ({ hasVision: () => true, generateObject: async () => ({ object: { steps: [] } }) });
    (prima as any).bot.agentResearcher = () => ({ answerQuestionAboutScreenshot: async () => 'A login page with an email form' });

    const envelope = await prima.ask('what do I see?');
    expect(envelope.answer).toContain('login');
    expect(envelope.changes).toBeUndefined();
    expect(envelope.status).toBeTruthy();
  });

  test('ask with noVision answers from researcher summary', async () => {
    const { prima } = fakePrima({ noVision: true });
    (prima as any).bot.agentResearcher = () => ({ summary: async () => 'Login form with email and password' });
    const prompts: string[] = [];
    (prima as any).bot.getProvider = () => ({
      chat: async (messages: any[]) => {
        prompts.push(messages[0].content);
        return { text: 'A login page with an email form' };
      },
    });

    const envelope = await prima.ask('what do I see?');
    expect(envelope.answer).toContain('login');
    expect(envelope.answer).not.toContain('vision');
    expect(prompts.join('\n')).toContain('Login form with email and password');
    expect(prompts.join('\n')).toContain('what do I see?');
  });

  test('ask notes the degradation when no vision model is configured', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentResearcher = () => ({ summary: async () => 'Login form' });
    (prima as any).bot.getProvider = () => ({
      hasVision: () => false,
      chat: async () => ({ text: 'A login page' }),
    });

    const envelope = await prima.ask('what do I see?');
    expect(envelope.answer).toContain('A login page');
    expect(envelope.answer).toContain('vision');
  });

  test('verify reports each assertion with its own result and fails when the claim is not verified', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentNavigator = () => ({
      verifyState: async () => ({
        verified: false,
        results: [
          { code: "I.see('Dashboard')", passed: true, proof: ['await expect(page).toContainText("Dashboard");'] },
          { code: "I.seeElement('.chart')", passed: false, proof: [] },
        ],
        successfulCodes: ["I.see('Dashboard')"],
        assertionSteps: [],
        totalAttempted: 2,
      }),
    });

    const envelope = await prima.verify('user sees the dashboard');

    expect(envelope).not.toHaveProperty('verdict');
    expect(envelope.assertions).toEqual([
      { code: "I.see('Dashboard')", passed: true, proof: ['await expect(page).toContainText("Dashboard");'] },
      { code: "I.seeElement('.chart')", passed: false, proof: [] },
    ]);
    expect(envelope.ok).toBe(false);
  });

  test('verify with nothing expressible reports no assertions rather than a failure', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentNavigator = () => ({
      verifyState: async () => ({ verified: false, inexpressible: true, results: [], successfulCodes: [], assertionSteps: [], totalAttempted: 0 }),
    });

    const envelope = await prima.verify('the save button is disabled');

    expect(envelope.assertions).toEqual([]);
    expect(envelope.ok).toBe(true);
  });

  test('research returns UI map in envelope', async () => {
    const { prima } = fakePrima();
    const options: any[] = [];
    (prima as any).bot.agentResearcher = () => ({
      enable: () => {},
      research: async (_state: unknown, opts: any) => {
        options.push(opts);
        return '## Section: Login Form\n| Element | ARIA | CSS |';
      },
    });

    const envelope = await prima.research({ data: true });
    expect(envelope.research).toContain('Login Form');
    expect(envelope.ok).toBe(true);
    expect(envelope.changes).toBeUndefined();
    expect(options[0]).toMatchObject({ screenshot: true, data: true });
  });

  test('the researcher stays off until the research command turns it on', async () => {
    const { prima } = fakePrima();
    const toggles: string[] = [];
    (prima as any).bot.start = async () => {};
    (prima as any).bot.agentResearcher = () => ({
      enable: () => toggles.push('enable'),
      disable: () => toggles.push('disable'),
      research: async () => '## Section: Login Form',
    });
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).connectOwnInstance = async () => true;

    await prima.start();
    expect(toggles).toEqual(['disable']);

    await prima.research();
    expect(toggles).toEqual(['disable', 'enable']);
  });
});

describe('Prima AI availability', () => {
  test('model commands fail with the playwright-cli fallback when ai is unusable', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.getProvider = () => {
      throw new Error('AI connection failed: no credentials');
    };

    const envelopes = [await prima.do(['click the login link']), await prima.ask('what do I see?'), await prima.verify('user is logged in'), await prima.research()];

    for (const envelope of envelopes) {
      expect(envelope.ok).toBe(false);
      expect(envelope.failure?.error).toContain('playwright-cli');
      expect(envelope.failure?.error).toContain('AI connection failed: no credentials');
    }
  });

  test('start survives a failing ai provider bootstrap and do reports the fallback', async () => {
    const { prima } = fakePrima();
    const bot = new ExplorBot({ optionalAi: true });
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).connectOwnInstance = async () => true;
    (prima as any).bot.start = () => bot.startProviderOnly();
    (prima as any).bot.getProvider = () => bot.getProvider();
    (prima as any).bot.aiFailureReason = () => bot.aiFailureReason();

    await prima.start();
    expect(bot.getProvider()).toBeUndefined();

    const envelope = await prima.do(['click the login link']);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('playwright-cli');
  });
});

describe('Prima.instanceInfo', () => {
  test('reports instance name, tab count and other instances', async () => {
    const { prima } = fakePrima();
    const info = await prima.instanceInfo();
    expect(info.name).toBe('default');
    expect(info.tabs).toBe(0);
    expect(info.others).toEqual([]);
  });
});

function refJudge(pick: string | null, arrives = true) {
  return {
    decide: async (_question: string, options: string[] | null) => {
      if (Array.isArray(options)) return new Decision(options.find((option) => pick && option.includes(pick)) || null, 0.9);
      if (arrives) return new Decision('yes', 0.9);
      return new Decision(null, 0.9);
    },
  };
}

function movedState() {
  return fakeState({ url: 'https://app.example.com/suites', title: 'Suites', hash: 'suites_h1_suites', getStateHash: () => 'suites_h1_suites' });
}

describe('Prima.go', () => {
  test('delegates to navigator.visit and returns envelope', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });

    const envelope = await prima.go('billing settings');
    expect(visited).toEqual(['billing settings']);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('go billing settings');
    expect(envelope.page.url).toBeTruthy();
    expect(envelope.used).toEqual([]);
  });

  test('a url target recovers from a server redirect when ai is available', async () => {
    const { prima } = fakePrima();
    const visits: Array<{ destination: string; opts: any }> = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string, opts: any) => {
        visits.push({ destination, opts });
        return false;
      },
    });

    const envelope = await prima.go('/projects/private');
    expect(visits).toEqual([{ destination: '/projects/private', opts: { recover: true } }]);
    expect(envelope.ok).toBe(false);
    expect(envelope.page.redirectedFrom).toBe('/projects/private');
    expect(renderEnvelope(envelope)).toContain('(redirected: /projects/private → ');
  });

  test('a url target that lands where asked reports no redirect', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentNavigator = () => ({ visit: async () => true });

    const envelope = await prima.go('/projects');
    expect(envelope.page.redirectedFrom).toBeUndefined();
  });

  test('a confident judge clicks a ref, confirms arrival, and skips the navigator', async () => {
    const { prima } = fakePrima();
    let visited = false;
    (prima as any).bot.agentNavigator = () => ({
      visit: async () => {
        visited = true;
        return true;
      },
    });
    (prima as any).bot.judge = () => refJudge('Refreshed');

    let current = fakeState();
    (prima as any).bot.stateManager = () => ({ getCurrentState: () => current, getVisitCount: () => 1 });

    const baseExplorer = (prima as any).bot.getExplorer();
    const attempts: string[] = [];
    (prima as any).bot.getExplorer = () => ({
      ...baseExplorer,
      action: () => ({
        attempt: async (code: string) => {
          attempts.push(code);
          current = movedState();
          return true;
        },
      }),
    });

    const envelope = await prima.go('the suites page');
    expect(visited).toBe(false);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toContain('aria-ref=e7');
    expect(envelope.ok).toBe(true);
  });

  test('an unconfident ref pick falls back to the navigator unchanged', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    (prima as any).bot.judge = () => refJudge(null);

    const envelope = await prima.go('billing settings');
    expect(visited).toEqual(['billing settings']);
    expect(envelope.ok).toBe(true);
  });

  test('a click that changes nothing falls back to the navigator without asking about arrival', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    let arrivalAsked = false;
    (prima as any).bot.judge = () => ({
      decide: async (_question: string, options: string[] | null) => {
        if (Array.isArray(options)) return new Decision(options.find((option) => option.includes('Refreshed')) || null, 0.9);
        arrivalAsked = true;
        return new Decision('yes', 0.9);
      },
    });

    const baseExplorer = (prima as any).bot.getExplorer();
    (prima as any).bot.getExplorer = () => ({
      ...baseExplorer,
      action: () => ({ attempt: async () => true }),
    });

    const envelope = await prima.go('the suites page');
    expect(visited).toEqual(['the suites page']);
    expect(arrivalAsked).toBe(false);
    expect(envelope.ok).toBe(true);
  });

  test('a click that moves the page but does not confirm arrival falls back to the navigator', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    (prima as any).bot.judge = () => refJudge('Refreshed', false);

    let current = fakeState();
    (prima as any).bot.stateManager = () => ({ getCurrentState: () => current, getVisitCount: () => 1 });

    const baseExplorer = (prima as any).bot.getExplorer();
    (prima as any).bot.getExplorer = () => ({
      ...baseExplorer,
      action: () => ({
        attempt: async () => {
          current = movedState();
          return true;
        },
      }),
    });

    const envelope = await prima.go('the suites page');
    expect(visited).toEqual(['the suites page']);
    expect(envelope.ok).toBe(true);
  });

  test('a ref that vanished before the click falls back to the navigator without attempting it', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    (prima as any).bot.judge = () => refJudge('Refreshed');

    const attempts: string[] = [];
    const baseExplorer = (prima as any).bot.getExplorer();
    (prima as any).bot.getExplorer = () => ({
      ...baseExplorer,
      withPage: async (fn: any) => fn({ locator: () => ({ count: async () => 0, ariaSnapshot: async () => '- button "Refreshed" [ref=e9]' }) }),
      action: () => ({ attempt: async (code: string) => attempts.push(code) > 0 }),
    });

    const envelope = await prima.go('the suites page');
    expect(visited).toEqual(['the suites page']);
    expect(attempts).toHaveLength(0);
    expect(envelope.ok).toBe(true);
  });

  test('a failed click falls back to the navigator', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    (prima as any).bot.judge = () => refJudge('Refreshed');

    const attempts: string[] = [];
    const baseExplorer = (prima as any).bot.getExplorer();
    (prima as any).bot.getExplorer = () => ({
      ...baseExplorer,
      action: () => ({
        attempt: async (code: string) => {
          attempts.push(code);
          return false;
        },
      }),
    });

    const envelope = await prima.go('the suites page');
    expect(visited).toEqual(['the suites page']);
    expect(attempts).toHaveLength(1);
    expect(envelope.ok).toBe(true);
  });

  test('go with no previous state skips the judge path entirely and goes straight to the navigator', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });
    (prima as any).bot.stateManager = () => ({ getCurrentState: () => null, getVisitCount: () => 0 });
    let judgeCalled = false;
    (prima as any).bot.judge = () => {
      judgeCalled = true;
      return refJudge('Refreshed');
    };

    const envelope = await prima.go('the suites page');
    expect(visited).toEqual(['the suites page']);
    expect(judgeCalled).toBe(false);
    expect(envelope.ok).toBe(true);
  });

  test('url target reports the executed navigation code as used', async () => {
    const { prima } = fakePrima();
    (prima as any).bot.agentNavigator = () => ({ visit: async () => true });

    const envelope = await prima.go('/dashboard');
    expect(envelope.ok).toBe(true);
    expect(envelope.used).toEqual(["I.amOnPage('/dashboard')"]);
    expect(envelope.page.url).toBe('https://app.example.com/dashboard');
  });

  test('url target navigates without an ai model', async () => {
    const { prima } = fakePrima();
    const visited: string[] = [];
    (prima as any).bot.getProvider = () => {
      throw new Error('AI connection failed: no credentials');
    };
    (prima as any).bot.agentNavigator = () => ({
      visit: async (destination: string) => {
        visited.push(destination);
        return true;
      },
    });

    const envelope = await prima.go('https://app.example.com/billing');
    expect(visited).toEqual(['https://app.example.com/billing']);
    expect(envelope.ok).toBe(true);
  });

  test('intent target without an ai model returns the playwright-cli fallback', async () => {
    const { prima } = fakePrima();
    let navigated = false;
    (prima as any).bot.getProvider = () => {
      throw new Error('AI connection failed: no credentials');
    };
    (prima as any).bot.agentNavigator = () => {
      navigated = true;
      return { visit: async () => {} };
    };

    const envelope = await prima.go('billing settings');
    expect(navigated).toBe(false);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('playwright-cli');
    expect(envelope.failure?.error).toContain('AI connection failed: no credentials');
  });

  test('a redirected url navigation without ai reports the redirect', async () => {
    const { prima } = fakePrima();
    const navigator = Object.create(Navigator.prototype) as any;
    navigator.provider = undefined;
    navigator.config = { playwright: { url: 'https://app.example.com' } };
    navigator.hooksRunner = { runBeforeHook: async () => {}, runAfterHook: async () => {} };
    navigator.explorer = {
      capture: async () => {},
      action: () => ({
        execute: async () => {},
        lastError: null,
        actionResult: fakeState(),
        stateManager: { getCurrentState: () => ({ url: '/login', fullUrl: 'https://app.example.com/login' }) },
      }),
    };
    (prima as any).bot.getProvider = () => {
      throw new Error('AI provider is not configured');
    };
    (prima as any).bot.agentNavigator = () => navigator;

    const envelope = await prima.go('/billing');
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('/billing was not reached');
    expect(envelope.page.redirectedFrom).toBe('/billing');
  });

  test('navigation error fails instead of reaching the target another way', async () => {
    const { prima } = fakePrima();
    let resolved = false;
    (prima as any).bot.agentNavigator = () => ({
      visit: async () => {
        throw new Error('Navigation to /billing failed');
      },
      resolveState: async () => {
        resolved = true;
        return true;
      },
    });

    const envelope = await prima.go('/billing');

    expect(resolved).toBe(false);
    expect(envelope.ok).toBe(false);
    expect(envelope.failure?.error).toContain('Navigation to /billing failed');
  });

  test('go cannot run before a session exists and never launches a browser', async () => {
    const prima = new Prima({ instance: 'default' });
    let started = false;
    (prima as any).bot = {
      start: async () => {
        started = true;
      },
    };
    (prima as any).discover = () => ({ candidates: [] });

    await expect(prima.start()).rejects.toThrow(/playwright-cli open/);
    expect(started).toBe(false);
    expect(existsSync(getEndpointFilePath('default'))).toBe(false);
  });
});

describe('Prima browser instances', () => {
  afterEach(() => {
    for (const instance of ['default', 'staging']) {
      rmSync(getEndpointFilePath(instance), { force: true });
    }
  });

  test('browserCheck reports the open playwright-cli session', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({ ai: { model: { provider: 'openrouter.chat', modelId: 'acme/model-1' } } });
    (prima as any).discover = () => ({ match: { title: 'auth', endpoint: 'ws://127.0.0.1:4321/auth', workspaceDir: '' }, candidates: [] });

    expect(await prima.browserCheck()).toBe('browser: playwright-cli session "auth" at ws://127.0.0.1:4321/auth\nai: openrouter acme/model-1');
  });

  test('browserCheck says when no AI model is configured', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({});
    (prima as any).discover = () => ({ match: { title: 'auth', endpoint: 'ws://127.0.0.1:4321/auth', workspaceDir: '' }, candidates: [] });

    expect(await prima.browserCheck()).toContain('ai: none');
  });

  test('browserCheck opens a playwright-cli session when none is open', async () => {
    const { prima } = fakePrima({ url: 'https://app.example.com' });
    (prima as any).loadConfig = async () => ({});
    let opened = false;
    (prima as any).openPlaywrightSession = () => {
      opened = true;
    };
    (prima as any).discover = () => {
      if (!opened) return { candidates: [] };
      return { match: { title: 'default', endpoint: 'ws://127.0.0.1:4321/default', workspaceDir: '' }, candidates: [] };
    };

    expect(await prima.browserCheck()).toContain('browser: playwright-cli session "default" at ws://127.0.0.1:4321/default');
  });

  test('browserCheck opens a named session that is not open yet beside other sessions', async () => {
    const { prima } = fakePrima({ pwSession: 'mine' });
    (prima as any).loadConfig = async () => ({});
    let opened = false;
    (prima as any).openPlaywrightSession = () => {
      opened = true;
    };
    (prima as any).discover = () => {
      const other = { title: 'other', endpoint: 'ws://127.0.0.1:4321/other', workspaceDir: '' };
      if (!opened) return { candidates: [other] };
      return { match: { title: 'mine', endpoint: 'ws://127.0.0.1:4321/mine', workspaceDir: '' }, candidates: [other] };
    };

    expect(await prima.browserCheck()).toContain('browser: playwright-cli session "mine" at ws://127.0.0.1:4321/mine');
  });

  test('browserCheck asks to pick a session when several are open and none is named', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({});
    let opened = false;
    (prima as any).openPlaywrightSession = () => {
      opened = true;
    };
    (prima as any).discover = () => ({ candidates: [{ title: 'a' }, { title: 'b' }] });

    await expect(prima.browserCheck()).rejects.toThrow(/--pw-session/);
    expect(opened).toBe(false);
  });

  test('browserCheck fails proposing playwright-cli open when the launch opened nothing', async () => {
    const { prima } = fakePrima({ url: 'https://app.example.com' });
    (prima as any).loadConfig = async () => ({});
    (prima as any).openPlaywrightSession = () => {};
    (prima as any).discover = () => ({ candidates: [] });

    await expect(prima.browserCheck()).rejects.toThrow(/playwright-cli open https:\/\/app.example.com/);
  });

  test('browserCheck opens Chromium and says why when Moli cannot start', async () => {
    const { prima } = fakePrima({ url: 'https://app.example.com' });
    (prima as any).loadConfig = async () => ({ defaultEngine: 'moli', engine: { moli: { binary: '/nonexistent/moli' } } });
    let opened = false;
    (prima as any).openPlaywrightSession = () => {
      opened = true;
    };
    (prima as any).discover = () => {
      if (!opened) return { candidates: [] };
      return { match: { title: 'default', endpoint: 'ws://127.0.0.1:4321/default', workspaceDir: '' }, candidates: [] };
    };

    const report = await prima.browserCheck();
    expect(report).toContain('browser: playwright-cli session "default"');
    expect(report).toMatch(/note: this is Chromium, because Moli could not be used: Failed to start moli at \/nonexistent\/moli/);
  });

  test('browserCheck keeps an open Chromium session and says how to switch to Moli', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({ defaultEngine: 'moli' });
    (prima as any).discover = () => ({ match: { title: 'default', endpoint: 'ws://127.0.0.1:4321/default', workspaceDir: '' }, candidates: [] });

    expect(await prima.browserCheck()).toContain('note: a Chromium session was already open; to drive Moli, run browser stop');
  });

  test('browserCheck reports an open Moli session', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({ defaultEngine: 'moli' });
    (prima as any).discover = () => ({ match: { title: 'default', endpoint: 'http://127.0.0.1:9333', workspaceDir: '/work', engine: 'moli' }, candidates: [] });

    expect(await prima.browserCheck()).toBe('browser: moli session "default" at http://127.0.0.1:9333\nai: none, only pw and state work until a provider API key is exported');
  });

  test('browserCheck refuses lightpanda, which cannot hold a session', async () => {
    const { prima } = fakePrima();
    (prima as any).loadConfig = async () => ({ defaultEngine: 'lightpanda' });
    (prima as any).discover = () => ({ candidates: [] });

    await expect(prima.browserCheck()).rejects.toThrow(/drives playwright or moli/);
  });

  test('a run on Moli without a session asks to start one instead of taking the own instance', async () => {
    const { prima } = fakePrima({ url: 'https://app.example.com' });
    (prima as any).connectOwnInstance = async () => true;

    await expect((prima as any).resolveBrowser({ defaultEngine: 'moli' }, { candidates: [] })).rejects.toThrow(/browser start https:\/\/app.example.com/);
  });

  test('browserStop closes the named session through playwright-cli', async () => {
    const { prima } = fakePrima({ pwSession: 'mine' });
    const calls: string[][] = [];
    (prima as any).playwrightCli = (args: string[]) => {
      calls.push(args);
      return { status: 0 };
    };

    expect(await prima.browserStop()).toBe('browser: playwright-cli session closed');
    expect(calls).toEqual([['close']]);
  });

  test('browserStop fails when playwright-cli close fails', async () => {
    const { prima } = fakePrima();
    (prima as any).playwrightCli = () => ({ status: 1 });

    await expect(prima.browserStop()).rejects.toThrow(/playwright-cli close failed/);
  });

  test('browser start opens the profile kept for this directory', () => {
    const { prima } = fakePrima({ url: 'https://app.example.com', path: '/work/shop' });
    const calls: string[][] = [];
    (prima as any).playwrightCli = (args: string[]) => calls.push(args);

    (prima as any).openPlaywrightSession();
    expect(calls).toEqual([['open', `--profile=${(prima as any).profileDir()}`, 'https://app.example.com']]);
    expect(path.basename((prima as any).profileDir())).toMatch(/^shop_default_[0-9a-f]{8}$/);
  });

  test('each directory and each session gets its own profile', () => {
    const profile = (options: Record<string, unknown>) => (fakePrima(options).prima as any).profileDir();

    expect(profile({ path: '/work/shop' })).toBe(profile({ path: '/work/shop' }));
    expect(profile({ path: '/work/shop' })).not.toBe(profile({ path: '/other/shop' }));
    expect(profile({ path: '/work/shop' })).not.toBe(profile({ path: '/work/shop', pwSession: 'admin' }));
  });

  test('browser clear closes the session and removes the kept profile', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prima-profile-'));
    const { prima } = fakePrima();
    const calls: string[][] = [];
    (prima as any).profileDir = () => dir;
    (prima as any).playwrightCli = (args: string[]) => calls.push(args);

    expect(await prima.browserClear()).toBe(`browser: profile removed (${dir})`);
    expect(calls).toEqual([['close']]);
    expect(existsSync(dir)).toBe(false);
    expect(await prima.browserClear()).toContain('no profile kept');
    expect(calls).toHaveLength(1);
  });

  test('--incognito opens a clean profile', () => {
    const { prima } = fakePrima({ url: 'https://app.example.com', incognito: true });
    const calls: string[][] = [];
    (prima as any).playwrightCli = (args: string[]) => calls.push(args);

    (prima as any).openPlaywrightSession();
    expect(calls).toEqual([['open', 'https://app.example.com']]);
  });
});

describe('Prima base url', () => {
  function recordConfigLoad() {
    const loadConfig = spyOn(ConfigParser.getInstance(), 'loadConfig').mockImplementation(async () => ({}) as any);
    loadConfig.mockClear();
    return loadConfig;
  }

  test('a url is seeded into every config load, so a config-free run has one', async () => {
    const prima = new Prima({ url: 'https://app.example.com/login' });
    const loadConfig = recordConfigLoad();

    await (prima as any).loadConfig();

    expect((prima as any).bot.options.baseUrl).toBe('https://app.example.com/login');
    expect(loadConfig.mock.calls.at(-1)?.[0].baseUrl).toBe('https://app.example.com/login');
    loadConfig.mockRestore();
  });

  test('a path is left out, so the configured base url stays in charge', async () => {
    const prima = new Prima({ url: '/dashboard' });
    const loadConfig = recordConfigLoad();

    await (prima as any).loadConfig();

    expect((prima as any).bot.options.baseUrl).toBeUndefined();
    expect(loadConfig.mock.calls.at(-1)?.[0].baseUrl).toBeUndefined();
    loadConfig.mockRestore();
  });

  test('a base url only reaches the configuration, never the browser', async () => {
    const { prima } = fakePrima({ baseUrl: 'https://app.example.com/billing' });
    const loadConfig = recordConfigLoad();
    const visited: string[] = [];
    (prima as any).bot.start = async () => {};
    (prima as any).bot.getCurrentState = () => null;
    (prima as any).bot.visit = async (url: string) => visited.push(`start:${url}`);
    (prima as any).bot.agentNavigator = () => ({ visit: async (url: string) => visited.push(`go:${url}`) });
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).connectOwnInstance = async () => true;

    await prima.start();
    await prima.go('https://app.example.com/billing');

    expect(loadConfig.mock.calls.at(-1)?.[0].baseUrl).toBe('https://app.example.com/billing');
    expect(visited).toEqual(['go:https://app.example.com/billing']);
    loadConfig.mockRestore();
  });

  test('an explicit url is still opened when the session has no page', async () => {
    const { prima } = fakePrima({ url: 'https://app.example.com/billing' });
    const loadConfig = recordConfigLoad();
    const visited: string[] = [];
    (prima as any).bot.start = async () => {};
    (prima as any).bot.getCurrentState = () => null;
    (prima as any).bot.visit = async (url: string) => visited.push(`start:${url}`);
    (prima as any).discover = () => ({ candidates: [] });
    (prima as any).connectOwnInstance = async () => true;

    await prima.start();

    expect(visited).toEqual(['start:https://app.example.com/billing']);
    loadConfig.mockRestore();
  });
});
