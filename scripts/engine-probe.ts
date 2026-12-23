#!/usr/bin/env bun
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright';
import { createBrowserEngine, ENGINE_NAMES, type EngineName } from '../src/browser-engines/browser-engine.ts';
import { engineAlive } from '../src/browser-engines/cdp-engine.ts';
import type { ExplorbotConfig } from '../src/config.ts';
import { startFixture } from '../tests/regression/fixture/server.ts';

const PROBE_TIMEOUT_MS = 15_000;
const { values } = parseArgs({
  options: {
    engine: { type: 'string', default: 'moli' },
    endpoint: { type: 'string' },
    'engine-args': { type: 'string' },
    moli: { type: 'string' },
    out: { type: 'string', default: 'output' },
    'fresh-context': { type: 'boolean', default: false },
  },
});

const results: Probe[] = [];

main();

async function main(): Promise<void> {
  if (!ENGINE_NAMES.includes(values.engine as EngineName)) {
    console.error(`Unknown engine "${values.engine}". Available: ${ENGINE_NAMES.join(', ')}`);
    process.exit(2);
  }

  const fixture = startFixture({ port: 0, variant: 'native', seed: 42 });
  const served = await serve(values.engine, values.endpoint, values['engine-args'], values.moli);
  if (!served) {
    fixture.stop();
    process.exit(1);
  }

  console.log(`engine=${values.engine} endpoint=${served.endpoint} spawn=${Math.round(served.spawnMs)}ms fixture=${fixture.url}`);
  await connect(served.endpoint);

  await capability('browser.newContext', async () => {
    const fresh = await state.browser!.newContext();
    await fresh.close();
    return 'ok';
  });
  await critical('context + page available', async () => {
    state.context = await openContext(state.browser!);
    state.page = state.context.pages()[0] ?? (await state.context.newPage());
    return `${state.context.pages().length} page(s)`;
  });
  if (anyFailure()) return finish(fixture, served);

  const page = state.page!;
  page.setDefaultTimeout(PROBE_TIMEOUT_MS);
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) state.events.navigated++;
  });
  page.on('console', () => state.events.console++);
  page.on('pageerror', () => state.events.pageerror++);
  page.on('dialog', (dialog) => {
    state.events.dialog++;
    dialog.dismiss().catch(() => {});
  });
  page.on('request', () => state.events.request++);
  page.on('response', async (response) => {
    state.events.response++;
    if (response.url().includes('/api/issues')) state.responseText = await response.text().catch((error) => `ERR ${error.message.slice(0, 120)}`);
  });
  state.context.on('page', (popup) => {
    state.popupPage = popup;
    state.events.popup++;
  });

  await critical('goto /login', async () => `status ${(await page.goto(`${fixture.url}/login`, { waitUntil: 'domcontentloaded' }))?.status()}`);
  await critical('page.evaluate (main world)', async () => JSON.stringify(await page.evaluate(() => ({ title: document.title, href: location.href, ua: navigator.userAgent.slice(0, 40) }))));
  await critical('page.title', () => page.title());

  let snapshot = '';
  await critical('ariaSnapshot({ mode: "ai" }) carries refs', async () => {
    snapshot = await page.locator('body').ariaSnapshot({ mode: 'ai' });
    if (!snapshot.includes('[ref=e')) throw new Error(`no [ref=eN] in snapshot: ${snapshot.slice(0, 200)}`);
    return `${snapshot.split('\n').length} lines`;
  });

  await critical('aria-ref=eN locator + click (login → /issues)', async () => {
    const ref = signInRef(snapshot);
    const count = await page.locator(`aria-ref=${ref}`).count();
    if (count !== 1) throw new Error(`aria-ref=${ref} count ${count}`);
    await page.locator('#email').fill('demo@example.com');
    await page.locator('#password').fill('hunter2-fixture');
    await page.locator(`aria-ref=${ref}`).click();
    await page.waitForURL('**/issues', { timeout: PROBE_TIMEOUT_MS });
    return `clicked aria-ref=${ref}`;
  });

  await critical('waitForLoadState domcontentloaded + networkidle', async () => {
    await page.waitForLoadState('domcontentloaded');
    await page.waitForLoadState('networkidle');
    return 'ok';
  });
  await critical('waitForFunction', () => page.waitForFunction(() => document.querySelectorAll('table').length > 0));
  await critical('event framenavigated', () => counted(() => state.events.navigated));
  await critical('event request + response + response.text()', async () => {
    await page.goto(`${fixture.url}/issues`, { waitUntil: 'networkidle' });
    await page.evaluate(() => fetch('/api/issues').then((response) => response.json()));
    if (!state.events.response) throw new Error('no response event');
    for (let i = 0; i < 30 && !state.responseText; i++) await Bun.sleep(100);
    return counted(() => (state.responseText.length ? `${state.events.response} responses, body ${state.responseText.length} chars` : 0));
  });
  await critical('event console + pageerror', async () => {
    await page.evaluate(() => {
      console.log('probe-console');
      setTimeout(() => {
        throw new Error('probe-pageerror');
      }, 0);
    });
    await Bun.sleep(300);
    return counted(() => (state.events.console && state.events.pageerror ? `console=${state.events.console} pageerror=${state.events.pageerror}` : 0));
  });
  await critical('event dialog', async () => {
    page.evaluate(() => alert('probe-dialog')).catch(() => {});
    await Bun.sleep(300);
    return counted(() => state.events.dialog);
  });
  await critical('text and visibility follow a page change', async () => {
    await page.setContent('<style>#menu{display:none}#open:hover #menu{display:block}</style><button onclick="state.textContent=\'after\'">Go</button><p id="state">before</p><div id="open">Open<p id="menu">Item</p></div>');
    await page.locator('button').click();
    const text = await page.locator('#state').innerText();
    if (text !== 'after') throw new Error(`innerText is "${text}" after the click, not "after"`);
    await page.locator('#open').hover();
    if (!(await page.locator('#menu').isVisible())) throw new Error('a menu shown on hover is not visible');
    return text;
  });
  await critical('keyboard press + selectOption + check + goBack', async () => {
    await page.keyboard.press('Tab');
    await page.goto(`${fixture.url}/settings`);
    const selects = await page.locator('select').count();
    if (selects) await page.locator('select').first().selectOption({ index: 1 });
    const boxes = await page.locator('input[type=checkbox]').count();
    if (boxes) await page.locator('input[type=checkbox]').first().check();
    await page.goBack();
    return `selects=${selects} checkboxes=${boxes}`;
  });

  await capability('screenshot viewport', () => pngProbe(page, values.out, 'viewport', 800));
  await capability('screenshot fullPage', () => pngProbe(page, values.out, 'full', 0));
  await capability('coordinate click (page.mouse)', async () => {
    await page.goto(`${fixture.url}/login`);
    await page.setContent('<button id="b" style="width:320px;height:90px;margin:0" onclick="window.__c=(window.__c||0)+1">Go</button>');
    await page.mouse.click(160, 45);
    return String(await page.evaluate(() => (window as any).__c));
  });
  await capability('context.addInitScript', async () => {
    await state.context!.addInitScript(() => {
      (window as any).__probe = 'init';
    });
    await page.goto(`${fixture.url}/login`, { waitUntil: 'domcontentloaded' });
    return String(await page.evaluate(() => (window as any).__probe));
  });
  await capability('context.route', async () => {
    let hits = 0;
    await state.context!.route('**/assets/client.js', (route) => {
      hits++;
      return route.continue();
    });
    await page.reload({ waitUntil: 'networkidle' });
    await state.context!.unroute('**/assets/client.js');
    if (!hits) throw new Error('route handler never called');
    return `hits=${hits}`;
  });
  await capability('storageState round-trip', async () => {
    const state_ = await state.context!.storageState();
    const second = await state.browser!.newContext({ storageState: state_ });
    const secondPage = await second.newPage();
    await secondPage.goto(`${fixture.url}/issues`, { waitUntil: 'domcontentloaded' });
    const url = secondPage.url();
    await second.close();
    if (!url.endsWith('/issues')) throw new Error(`lost session → ${url}`);
    return 'kept session';
  });
  await capability('context.cookies', async () => `${(await state.context!.cookies()).length} cookies`);
  await capability('setViewportSize', async () => {
    await page.setViewportSize({ width: 700, height: 500 });
    const width = await page.evaluate(() => window.innerWidth);
    await page.setViewportSize({ width: 1280, height: 800 });
    return `innerWidth=${width}`;
  });
  await capability('emulateMedia', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    await page.emulateMedia({ colorScheme: null });
    return `dark=${dark}`;
  });
  await capability('iframes (page.frames + frame.evaluate)', async () => {
    await page.goto(`${fixture.url}/settings`, { waitUntil: 'networkidle' });
    await page.locator('iframe[title="Recent activity"]').waitFor();
    const frames = page.frames();
    if (frames.length < 2) throw new Error(`frames=${frames.length}`);
    return `frames=${frames.length} child title="${await frames[1].evaluate(() => document.title)}"`;
  });
  await capability('popup (context page event)', async () => {
    await page.goto(`${fixture.url}/issues`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      window.open('/login', '_blank');
    });
    await Bun.sleep(800);
    if (state.popupPage) await state.popupPage.close().catch(() => {});
    return counted(() => state.events.popup);
  });
  await capability('page.screencast start/stop', async () => {
    let frames = 0;
    await page.goto(`${fixture.url}/issues`, { waitUntil: 'networkidle' });
    const file = join(values.out, 'engine-probe-screencast.webm');
    await (page as any).screencast.start({ path: file, onFrame: () => frames++ });
    await Bun.sleep(1500);
    await (page as any).screencast.stop();
    const size = existsSync(file) ? statSync(file).size : 0;
    if (!size) throw new Error(`no file (frames=${frames})`);
    return `file ${size} bytes, frames=${frames}`;
  });
  await capability('browserContext.tracing', async () => {
    const file = join(values.out, 'engine-probe-trace.zip');
    await state.context!.tracing.start({ screenshots: false, snapshots: false });
    await state.context!.tracing.group('probe');
    await page.goto(`${fixture.url}/login`, { waitUntil: 'domcontentloaded' });
    await state.context!.tracing.groupEnd();
    await state.context!.tracing.stop({ path: file });
    if (!existsSync(file)) throw new Error('no file');
    return `${statSync(file).size} bytes`;
  });
  await capability('CDP session Network.setCookie', async () => {
    const cdp = await state.context!.newCDPSession(page);
    await cdp.send('Network.setCookie', { name: 'probe', value: '1', url: fixture.url });
    await cdp.send('Network.deleteCookies', { name: 'probe', url: fixture.url });
    await cdp.detach();
    return 'ok';
  });
  await capability('browser.close() keeps an attached server alive', async () => {
    if (served.owned) return 'n/a (owned by this run)';
    await state.browser!.close();
    state.browser = undefined;
    if (!(await engineAlive(served.endpoint))) throw new Error('server gone');
    return 'server still answers';
  });

  await finish(fixture, served);
}

async function connect(endpoint: string): Promise<void> {
  await record('critical', values.engine === 'playwright' ? 'chromium.launch' : 'connectOverCDP', async () => {
    const browser = values.engine === 'playwright' ? await chromium.launch({ headless: true }) : await chromium.connectOverCDP({ endpointURL: endpoint });
    state.browser = browser;
    return `contexts=${browser.contexts().length} version=${browser.version()}`;
  });
}

async function openContext(browser: Browser): Promise<BrowserContext> {
  const fresh = browser.contexts()[0];
  const startupPageless = values.engine === 'lightpanda';
  if (fresh && !values['fresh-context'] && !startupPageless) return fresh;
  return browser.newContext({ viewport: { width: 1280, height: 800 } });
}

async function finish(fixture: { stop: () => void }, served: Served): Promise<void> {
  await state.browser?.close().catch(() => {});
  await served.stop();
  let gone = true;
  let detail = 'not owned';
  if (served.owned) {
    gone = !(await engineAlive(served.endpoint));
    detail = gone ? `nothing answers at ${served.endpoint}` : `still answers at ${served.endpoint}`;
  }
  results.push({ group: 'capability', name: 'owned engine process is gone after stop', status: gone ? 'pass' : 'fail', ms: 0, detail });
  fixture.stop();

  const failed = results.filter((probe) => probe.group === 'critical' && probe.status === 'fail').length;
  const lines = [`# Engine probe: ${values.engine}`, '', `Endpoint: ${served.endpoint} (spawn ${Math.round(served.spawnMs)} ms)`, '', '| Probe | Status | ms | Detail |', '|---|---|---:|---|'];
  for (const probe of results) {
    const name = probe.group === 'critical' ? `**${probe.name}**` : probe.name;
    lines.push(`| ${name} | ${probe.status === 'pass' ? '✅' : '❌'} | ${probe.ms} | ${probe.detail.replaceAll('|', '\\|').slice(0, 160)} |`);
  }
  lines.push('', `Critical failures: ${failed}`, '');
  mkdirSync(values.out, { recursive: true });
  const report = join(values.out, `engine-probe-${values.engine}.md`);
  writeFileSync(report, lines.join('\n'), 'utf8');
  console.log(`\n${lines.join('\n')}`);
  console.log(`report: ${report}`);
  process.exit(failed ? 1 : 0);
}

async function serve(engine: string, endpoint: string | undefined, engineArgs: string | undefined, binary: string | undefined): Promise<Served | undefined> {
  let args: string[] | undefined;
  if (engineArgs) args = engineArgs.split(' ').filter(Boolean);
  const config = { defaultEngine: engine as EngineName, engine: { [engine]: { endpoint, binary, args } } } as ExplorbotConfig;
  const browserEngine = createBrowserEngine(config);

  const started = performance.now();
  let resolved: string | null = null;
  if (browserEngine.name !== 'playwright') {
    try {
      resolved = await browserEngine.resolveEndpoint();
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  let url = 'launched';
  if (resolved) url = resolved;
  return { endpoint: url, owned: browserEngine.owned, spawnMs: performance.now() - started, stop: () => browserEngine.stop() };
}

async function critical(name: string, run: () => Promise<unknown>): Promise<void> {
  await record('critical', name, run);
}

async function capability(name: string, run: () => Promise<unknown>): Promise<void> {
  await record('capability', name, run);
}

async function record(group: Probe['group'], name: string, run: () => Promise<unknown>): Promise<void> {
  const started = performance.now();
  const task = run();
  task.catch(() => {});
  let status: Probe['status'] = 'pass';
  let detail = '';
  try {
    detail = String(
      (await Promise.race([
        task,
        Bun.sleep(PROBE_TIMEOUT_MS).then(() => {
          throw new Error(`timeout after ${PROBE_TIMEOUT_MS}ms`);
        }),
      ])) ?? ''
    );
  } catch (error) {
    status = 'fail';
    detail = (error instanceof Error ? error.message : String(error)).split('\n')[0];
  }
  const ms = Math.round(performance.now() - started);
  results.push({ group, name, status, ms, detail });
  console.log(`${status === 'pass' ? '✅' : '❌'} [${group}] ${name} (${ms}ms) ${detail.slice(0, 140)}`);
}

function anyFailure(): boolean {
  return results.some((probe) => probe.status === 'fail');
}

async function counted(count: () => number | string | false): Promise<string> {
  const value = count();
  if (!value) throw new Error('no event arrived');
  return String(value);
}

function signInRef(snapshot: string): string {
  const line = snapshot.split('\n').find((text) => /button.*"Sign in"/.test(text) && text.includes('[ref=e'));
  const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
  if (!ref) throw new Error('No ref for the Sign in button');
  return ref;
}

async function pngProbe(page: Page, out: string, name: string, minHeight: number): Promise<string> {
  const file = join(out, `engine-probe-${name}.png`);
  mkdirSync(out, { recursive: true });
  await page.screenshot({ path: file, fullPage: name === 'full' });
  if (!existsSync(file)) throw new Error('No file');
  const buffer = Buffer.from(await Bun.file(file).arrayBuffer());
  if (buffer.subarray(1, 4).toString() !== 'PNG') throw new Error(`Not a PNG (${buffer.length} bytes)`);
  const height = buffer.readUInt32BE(20);
  if (minHeight && height < minHeight) throw new Error(`Height ${height} < ${minHeight}`);
  return `${buffer.length} bytes, ${buffer.readUInt32BE(16)}x${height}`;
}

const state: ProbeState = { browser: undefined, context: undefined, page: undefined, events: { navigated: 0, console: 0, pageerror: 0, dialog: 0, request: 0, response: 0, popup: 0 }, responseText: '', popupPage: undefined };

interface Probe {
  group: 'critical' | 'capability';
  name: string;
  status: 'pass' | 'fail';
  ms: number;
  detail: string;
}

interface Served {
  endpoint: string;
  owned: boolean;
  spawnMs: number;
  stop: () => Promise<void>;
}

interface ProbeState {
  browser: Browser | undefined;
  context: BrowserContext | undefined;
  page: Page | undefined;
  events: { navigated: number; console: number; pageerror: number; dialog: number; request: number; response: number; popup: number };
  responseText: string;
  popupPage: Page | undefined;
}
