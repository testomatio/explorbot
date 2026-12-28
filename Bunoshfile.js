// Bunosh CLI required to execute tasks from this file
// Get it here => https://buno.sh
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const highlight = require('cli-highlight').highlight;
import matter from 'gray-matter';
import yaml from 'js-yaml';
import { chromium } from 'playwright';
import { assertBasicRun, assertBlockedRun, assertControlRun, assertNavigatedRun, assertSeededRun, status } from './tests/regression/lib/assertions.ts';
import { readSessionAnalysis } from './tests/regression/lib/artifacts.ts';
import { DISCUSSION_CATEGORY, DISCUSSION_MUTATION, DISCUSSION_QUERY, prNumberFromEvent, repoOwnerAndName } from './tests/regression/lib/github.ts';
import { REPORT_MARKER, buildReport, fmtDuration } from './tests/regression/lib/report.ts';
import { SIGN_IN_OTP, startFixture } from './tests/regression/fixture/server.ts';
import { parsePlansFromMarkdown } from './src/utils/test-plan-markdown.ts';
import { htmlCombinedSnapshot, htmlTextSnapshot, minifyHtml } from './src/utils/html.js';
import { analyzeDemoCandidates, createDemoVideo } from './.claude/skills/demo-video/demo-video.ts';
import { ConfigParser, EXPLORBOT_ENV_VARS, PROVIDERS } from './src/config.ts';

const { shell, writeToFile, task, stopOnFail, ai } = global.bunosh;

const CLI = resolve('bin/explorbot-cli.ts');
const REG_ROOT = resolve('tests/regression');
const SLOW_START_MS = 12000;
const BASIC_SCENARIO = { name: 'basic', path: '/issues', knowledge: 'login.md', fixture: {}, maxTests: 5, timeoutSec: 900, run(runDir) { return shell`timeout ${this.timeoutSec} bun ${CLI} explore ${this.path} --headless --max-tests ${this.maxTests} -p ${runDir}`; }, assert(runDir, stdout) { return assertBasicRun(runDir, stdout, this.minPassed); } };
const SLOW_SCENARIO = { ...BASIC_SCENARIO, name: 'slow', fixture: { slowStartMs: SLOW_START_MS }, maxTests: 1, minPassed: 1 };
const GATED_SCENARIO = { ...BASIC_SCENARIO, name: 'gated', path: '/workspace', knowledge: 'workspace.md', maxTests: 1, minPassed: 1 };
const GATED_NO_AUTH_SCENARIO = { ...GATED_SCENARIO, name: 'gated-no-auth', knowledge: null, timeoutSec: 180, assert: (_runDir, stdout, finished) => assertBlockedRun(stdout, finished, 180) };
const STAGED_LOGIN_SCENARIO = { name: 'staged-login', path: '/account', knowledge: 'staged-login.md', fixture: {}, run(runDir) { return shell`timeout 300 bun ${CLI} navigate ${this.path} --headless -p ${runDir}`; }, assert: (_runDir, stdout, finished) => assertNavigatedRun(stdout, finished) };
const SCENARIO_ORDER = ['basic', 'experience', 'slow', 'gated', 'staged-login', 'gated-no-auth'];
const HISTORY_RUNS = 5;
const SUMMARY_FILE = 'records.json';
const RUNS = join(REG_ROOT, '.runs');
const BENCH = join(REG_ROOT, '.bench');
const SLOT_ENV = { base: 'BENCH_MODEL', agentic: 'BENCH_AGENTIC_MODEL', vision: 'BENCH_VISION_MODEL' };
const SEEDS = join(REG_ROOT, 'seeds');
const CONFIG_TEMPLATE = join(REG_ROOT, 'fixture', 'explorbot.config.js');
const VAULT_PLAN = join(SEEDS, 'vault-plan.md');
const VALID_VARIANTS = ['native', 'aria', 'plain', 'random'];
const VERDICT_SCORE = 'verdict_review';
const records = [];

// input/output
const { say, ask, yell } = global.bunosh;

/**
 * Create a worktree with a new branch for a feature
 * @param {string} [name] - Feature branch name
 */
export async function worktreeCreate(name = '') {
  const worktreeName = name || (await ask('What is feature name?'));

  const newDir = `../explorbot-${worktreeName}`;

  const added = await shell`git worktree add -b ${worktreeName} ${newDir} main`;
  if (added.hasFailed) return;

  await shell`ln -s ${process.cwd()}/node_modules .`.cwd(newDir);

  say(`Created worktree for feature ${worktreeName}`);
  say(`cd ${newDir}`)
}

/**
 * Open an existing branch as a worktree
 * @param {string} [branch] - Name of the existing branch to open
 */
export async function worktreeFetch(branch = '') {
  const branchName = branch || (await ask('Which branch to open as worktree?'));

  const newDir = `../explorbot-${branchName}`;

  await shell`git fetch origin ${branchName}`;

  const added = await shell`git worktree add ${newDir} ${branchName}`;
  if (added.hasFailed) return;

  await shell`ln -s ${process.cwd()}/node_modules .`.cwd(newDir);

  say(`Opened branch ${branchName} as worktree`);

  say(`cd ${newDir}`)
}

/**
 * Remove a worktree when its feature is merged
 * @param {string} [worktree] - Name or path fragment of the worktree to remove
 */
export async function worktreeDelete(worktree = '') {
  const worktrees = await shell`git worktree list --porcelain`;
  const entries = parseWorktrees(worktrees.output).filter((entry) => entry.path !== process.cwd());

  if (entries.length === 0) {
    say('No worktrees found');
    return;
  }

  const name = worktree || (await ask('Select worktree to delete', entries.map((entry) => entry.branch || entry.path)));

  const found = entries.find((entry) => entry.branch?.includes(name) || entry.path.includes(name));
  if (!found) {
    yell(`Worktree ${name} not found`);
    return;
  }

  await shell`git worktree remove ${found.path} --force`;

  say(`Deleted worktree ${found.branch || found.path} in ${found.path}`);
}

function parseWorktrees(output) {
  const entries = [];

  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) entries.push({ path: line.slice('worktree '.length) });
    if (line.startsWith('branch ')) entries[entries.length - 1].branch = line.slice('branch refs/heads/'.length);
  }

  return entries;
}

const ENV_DOCS = [
  { path: 'docs/workflow/agentic-usage.md', withRequired: true },
  { path: 'docs/reference/commands.md', withRequired: false },
];

/**
 * Regenerate generated docs: provider blocks from models.json, EXPLORBOT_* tables from src/config.ts
 * @param {object} options
 * @param {boolean} [options.check=false] - Fail if the docs are stale instead of rewriting them (for CI/release)
 */
export async function docsSync(options = { check: false }) {
  stopOnFail();

  await task('docs/basics/providers.md', () => syncProviderDocs(options.check));

  for (const doc of ENV_DOCS) {
    await task(doc.path, () => syncEnvDoc(doc, options.check));
  }
}

function syncProviderDocs(check) {
  const path = 'docs/basics/providers.md';
  const original = readFileSync(resolve(path), 'utf8');
  let updated = original;

  const models = JSON.parse(readFileSync(resolve('models.json'), 'utf8'));
  for (const [provider, roles] of Object.entries(models)) {
    const config = Object.entries(roles)
      .map(([role, id]) => {
        if (role === 'decisionModel') return `    decisionModel: { provider: '${provider}', model: '${id}' },`;
        if (role === 'toolChoice') return `    toolChoice: '${id}',`;
        if (role === 'reasoning') return `    reasoning: { ${Object.entries(id).map(([slot, effort]) => `${slot}: '${effort}'`).join(', ')} },`;
        return `    ${role}: ${provider}('${id}'),`;
      })
      .join('\n');
    let block = `\`\`\`javascript\nexport default {\n  ai: {\n${config}\n  },\n};\n\`\`\``;

    const missing = ['model', 'visionModel', 'agenticModel'].filter((role) => !roles[role]);
    if (missing.length) {
      const list = missing.map((role) => `\`${role}\``).join(' and ');
      block += `\n\n> [!NOTE]\n> This provider currently doesn't serve ${list}, which is required for Explorbot to run at optimal cost and speed.\n> It is recommended to pair it with another AI provider.`;
    }

    updated = updated.replace(new RegExp(`(<!-- START provider:${provider} -->)[\\s\\S]*?(<!-- END provider:${provider} -->)`), (_m, start, end) => `${start}\n${block}\n${end}`);
  }

  return applyGenerated(path, original, updated, check);
}

function syncEnvDoc({ path, withRequired }, check) {
  const original = readFileSync(resolve(path), 'utf8');

  let header = '| Variable | Meaning |\n|---|---|';
  if (withRequired) header = '| Variable | Required | Meaning |\n|---|---|---|';

  const rows = EXPLORBOT_ENV_VARS.map((v) => {
    if (!withRequired) return `| \`${v.name}\` | ${v.description} |`;
    if (v.required) return `| \`${v.name}\` | yes | ${v.description} |`;
    return `| \`${v.name}\` | no | ${v.description} |`;
  }).join('\n');

  const updated = original.replace(/(<!-- START env -->)[\s\S]*?(<!-- END env -->)/, (_m, start, end) => `${start}\n${header}\n${rows}\n${end}`);

  return applyGenerated(path, original, updated, check);
}

function applyGenerated(path, original, updated, check) {
  if (updated === original) return 'already current';
  if (check) throw new Error('stale — run `bunosh docs:sync` and commit');

  writeFileSync(resolve(path), updated);
  return 'regenerated';
}

/**
 * List demo-worthy segments from an Explorbot session log
 * @param {string} log - Path to explorbot.log
 * @param {object} options
 * @param {string} [options.screencasts=output/screencasts] - Directory with .webm screencasts
 * @param {string} [options.duration=30] - Target video duration in seconds
 */
export async function demoAnalyze(log = 'output/explorbot.log', options = { screencasts: 'output/screencasts', duration: 30 }) {
  const candidates = await analyzeDemoCandidates({ log, screencasts: options.screencasts, duration: options.duration });
  if (!candidates.length) {
    yell('No demo-worthy segments found');
    return;
  }
  for (const [i, c] of candidates.entries()) {
    say(`#${i + 1} [${c.score}] ${c.scenario}`);
    say(`   ${c.webm}`);
    say(`   window ${c.windowStart}s → ${c.windowEnd}s, speed ${c.speed}x → ${c.outDur}s, ${c.visualSteps} steps (unique ${c.uniqueSteps}, ${c.successNotes} success notes)`);
  }
}

/**
 * Generate a demo video from an Explorbot run: browser screencast + terminal replaying real logs
 * @param {string} scenario - Scenario name substring to pick a test (empty = best segment)
 * @param {object} options
 * @param {string} [options.log=output/explorbot.log] - Path to explorbot.log
 * @param {string} [options.screencasts=output/screencasts] - Directory with .webm screencasts
 * @param {string} [options.duration=30] - Target duration in seconds (max 1.25x speedup)
 * @param {string} [options.size=landscape] - landscape | square | vertical | WxH
 * @param {string} [options.output] - Output MP4 path
 * @param {string} [options.appTitle] - Browser window title (default: app host from log)
 * @param {string} [options.terminalTheme=dark] - dark | light
 * @param {string} [options.bgImage=auto] - auto | gradient | none | path | URL
 */
export async function demoVideo(scenario = '', options = { log: 'output/explorbot.log', screencasts: 'output/screencasts', duration: 30, size: 'landscape', output: '', appTitle: '', terminalTheme: 'dark', bgImage: 'auto' }) {
  const summary = await createDemoVideo({ scenario, ...options });
  say(`Video: ${summary.output}`);
  say(`Scenario: ${summary.scenario} (${summary.outDur}s @ ${summary.speed}x)`);
  say(`Background: ${summary.background}`);
  for (const warning of summary.warnings) {
    say(`⚠ ${warning}`);
  }
  if (!summary.check.ok) {
    yell(`Output check failed: ${summary.check.issues.join('; ')}`);
    return;
  }
  say(`Check frames: ${summary.frames.map((f) => f.split('/').pop()).join(', ')}`);
}

/**
 * Print HTML combined file for the given file name
 * @param {file} fileName
 */
export async function htmlCombined(fileName) {
  const html = fs.readFileSync(fileName, 'utf8');
  const combinedHtml = await minifyHtml(htmlCombinedSnapshot(html));
  console.log('----------');
  console.log(highlight(combinedHtml, { language: 'markdown' }));
}

export async function htmlAiText(fileName) {
  const html = fs.readFileSync(fileName, 'utf8');
  if (!html) {
    throw new Error('HTML file not found');
  }
  say(`Transforming HTML to markdown... ${html.length} characters`);
  const combinedHtml = await minifyHtml(htmlCombinedSnapshot(html));
  if (!combinedHtml) {
    throw new Error('HTML has no semantic elements');
  }
  console.log(combinedHtml);
  const result = await ai(`Transform into markdown. Identify headers, footers, asides, special application parts and main contant.
    Content should be in markdown format. If it is content: tables must be tables, lists must be lists.
    Navigation elements should be represented as standalone blocks after the content.
    Do not summarize content, just transform it into markdown.
    It is important to list all the content text
    If it is link it must be linked
    You can summarize footers/navigation/aside elements.
    But main conteint should be kept as text and formatted as markdown based on its current markup.

    Break down into sections:

    ## Content Area

    ## Navigation Area

    ## Footer & External Links Area

    Here is HTML:

    ${combinedHtml}
  `);
  console.log(highlight(result.output, { language: 'markdown' }));
}

/**
 * Open a page with Playwright and render accessibility tree in YAML format
 * @param {string} url - URL to open
 */
export async function htmlAccessibility(filename) {
  let targetUrl = filename;

  targetUrl = 'file://' + process.cwd() + '/' + filename;

  say(`Opening ${targetUrl} and analyzing accessibility tree...`);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  try {
    await page.goto(targetUrl, { waitUntil: 'networkidle' });

    const accessibilityTree = await page.accessibility.snapshot();

    console.log(accessibilityTree);

    // const yamlOutput = yaml.dump(accessibilityTree, {
    //   indent: 2,
    //   lineWidth: 120,
    //   noRefs: true
    // });

    // console.log('----------');
    // console.log(highlight(yamlOutput, { language: 'yaml' }));
  } catch (error) {
    yell(`Error analyzing page: ${error.message}`);
  } finally {
    await browser.close();
  }
}

/**
 * Regression scenario A: fresh explore of the Trackly fixture with real AI.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionBasic(options = { variant: 'native', seed: 42 }) {
  await gateBasicScenario(options, BASIC_SCENARIO);
}

/**
 * Regression scenario C: explore a start page that renders client-side long after load.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionSlow(options = { variant: 'native', seed: 42 }) {
  await gateBasicScenario(options, SLOW_SCENARIO);
}

/**
 * Regression scenario D: explore a page that shows a sign-in form at its own URL instead of redirecting.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionGated(options = { variant: 'native', seed: 42 }) {
  await gateBasicScenario(options, GATED_SCENARIO);
}

/**
 * Regression scenario E: the Navigator reaches a page behind a sign-in split over three pages: email, password, one-time code.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionStagedLogin(options = { variant: 'native', seed: 42 }) {
  await gateBasicScenario(options, STAGED_LOGIN_SCENARIO);
}

/**
 * Regression scenario F: the same sign-in page as scenario D with no credentials. Explorbot must give up on its own before the timeout, handing the blocker to Captain at most once.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionGatedNoAuth(options = { variant: 'native', seed: 42 }) {
  await gateBasicScenario(options, GATED_NO_AUTH_SCENARIO);
}

/**
 * Regression scenario B: experience reuse. Control run must fail without seeds; seeded run must pass.
 * @param {object} options
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function regressionExperience(options = { variant: 'native', seed: 42 }) {
  if (!(await requireKey())) return;
  const variant = validateVariant(options.variant);
  if (!variant) return;
  const result = await runExperienceScenario(variant, Number(options.seed) || 42);
  writeReportFiles();
  await gate('Scenario experience: control', result.controlPassed, 'control run passed without seeds — vault gate is broken');
  await gate('Scenario experience: seeded', result.seededPassed, 'seeded run failed to pass');
}

/**
 * Run all regression scenarios in parallel.
 * @param {object} options
 * @param {string} [options.variant=native]
 * @param {number} [options.seed=42]
 */
export async function regressionAll(options = { variant: 'native', seed: 42 }) {
  await Promise.all([regressionBasic(options), regressionExperience(options), regressionSlow(options), regressionGated(options), regressionStagedLogin(options), regressionGatedNoAuth(options)]);
}

/**
 * Informational variant matrix. Runs a scenario across variants without gating on assertion outcomes.
 * @param {object} options
 * @param {string} [options.scenario=basic] - basic|experience
 * @param {string} [options.variants=native,aria,plain] - comma-separated variant list
 * @param {number} [options.seed=42]
 */
export async function regressionVariants(options = { scenario: 'basic', variants: 'native,aria,plain', seed: 42 }) {
  if (!(await requireKey())) return;
  const seed = Number(options.seed) || 42;
  const scenario = options.scenario || 'basic';
  const variants = String(options.variants || 'native,aria,plain').split(',').map((v) => v.trim()).filter(Boolean);
  for (const variant of variants) {
    if (!VALID_VARIANTS.includes(variant)) {
      yell(`Skipping invalid variant: ${variant}`);
      continue;
    }
    if (scenario === 'experience') await runExperienceScenario(variant, seed);
    else await runBasicScenario(variant, seed);
  }
  writeReportFiles();
}

/**
 * Merge the records of every scenario job, compare durations with the last runs, and post the report as a sticky PR comment or a GitHub Discussion.
 */
export async function regressionReport() {
  const current = loadRecords();
  if (!current.length) {
    say('No regression records found; nothing to post.');
    return;
  }
  const history = await loadHistory();
  writeReportFiles(current, history);
  writeFileSync(join(RUNS, SUMMARY_FILE), JSON.stringify(current.map(({ analysis, ...rest }) => rest)));
  const reportPath = join(RUNS, 'report.md');
  const event = process.env.GITHUB_EVENT_NAME;
  if (event === 'pull_request') {
    await postPrComment(reportPath);
    return;
  }
  if (event === 'workflow_dispatch') {
    await postDiscussion(reportPath);
    return;
  }
  say(`Not in a PR or dispatch context. Report is at ${reportPath}`);
}

/**
 * Browser engine probe: runs a fixed checklist against a browser engine and reports which
 * Explorbot features that engine can carry. Explorbot drives Moli and Lightpanda through the
 * Playwright API over CDP, and each of them implements a different subset of it (screenshots,
 * screencast, storage state, iframes...). This is how we know which switches to turn off:
 *
 * - run it when adding an engine or after bumping an engine version
 * - it starts the fixture app and the engine (or attaches to --endpoint), then tries every
 *   navigation, ARIA-ref, event and recording API Explorbot relies on
 * - output is a pass/fail table in the terminal and output/engine-probe-<engine>.md
 * - the required probes decide go/no-go: the process exits 1 when one of them fails
 * - the capability probes fill the engine capabilities table in docs/web-testing/engines.md
 *   and the capabilities constants in src/browser-engines/capabilities.ts
 *
 * With --engine playwright it doubles as the baseline and runs on Chromium.
 * @param {object} options
 * @param {string} [options.engine=moli] - playwright|moli|lightpanda
 * @param {string} [options.endpoint] - attach to a running engine instead of starting one
 * @param {string} [options.binary] - engine binary, overrides MOLI_PATH / LIGHTPANDA_PATH
 * @param {string} [options.args] - engine serve arguments, space separated (moli default: --realtime)
 */
export async function engineProbe(options = { engine: 'moli', endpoint: '', args: '', binary: '' }) {
  const args = ['scripts/engine-probe.ts', '--engine', options.engine];
  if (options.endpoint) args.push('--endpoint', options.endpoint);
  if (options.binary) args.push('--moli', options.binary);
  if (options.args) args.push(`--engine-args=${options.args}`);
  await task(`engine:probe (${options.engine})`, () => shell`bun ${args}`);
}

/**
 * Serve the Trackly fixture app for manual inspection.
 * @param {object} options
 * @param {number} [options.port=8899]
 * @param {string} [options.variant=native] - native|aria|plain|random
 * @param {number} [options.seed=42]
 */
export async function regressionServe(options = { port: 8899, variant: 'native', seed: 42 }) {
  const variant = validateVariant(options.variant);
  if (!variant) return;
  const fixture = startFixture({ port: Number(options.port) || 8899, variant, seed: Number(options.seed) || 42 });
  say(`Trackly fixture running at ${fixture.url} (variant=${variant}, seed=${options.seed}).`);
  say('Append ?variant=aria&seed=7 to any page to preview another variant. Press Ctrl+C to stop.');
  await new Promise(() => {});
}

/**
 * No-AI sanity check of the fixture, seeds, and variant rendering.
 */
export async function regressionSmoke() {
  const fixture = startFixture({ port: 0, variant: 'native', seed: 42 });
  const base = fixture.url;

  const anon = await fetch(`${base}/issues`, { redirect: 'manual' });
  await check('anonymous /issues redirects to /login', anon.status === 302 && anon.headers.get('location') === '/login');

  const badLogin = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: 'x@y.z', password: 'nope' }) });
  await check('wrong credentials rejected', badLogin.status === 401);

  const goodLogin = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: 'demo@example.com', password: 'hunter2-fixture' }) });
  const setCookie = goodLogin.headers.get('set-cookie') || '';
  await check('valid credentials set session and redirect', goodLogin.status === 302 && setCookie.includes('trackly_session'));
  const cookie = setCookie.split(';')[0];

  const issues = await (await fetch(`${base}/issues`, { headers: { cookie } })).text();
  await check('authed issue list renders', issues.includes('<table') && issues.includes('New Issue'));
  await check('issue list has no inline create form (drawer only opens on demand)', issues.includes('href="/issues?new=1"') && !issues.includes('id="new-issue-drawer"'));
  const newRedirect = await fetch(`${base}/issues/new`, { headers: { cookie }, redirect: 'manual' });
  await check('legacy /issues/new redirects to the drawer', newRedirect.status === 302 && newRedirect.headers.get('location') === '/issues?new=1');
  const opened = await (await fetch(`${base}/issues?new=1`, { headers: { cookie } })).text();
  await check('drawer opens on ?new=1 with the create form', opened.includes('id="new-issue-drawer"') && opened.includes('name="title"') && opened.includes('action="/issues/new"'));

  const created = await fetch(`${base}/api/issues`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Smoke issue' }) });
  await check('API creates an issue', created.status === 201);
  const apiList = await (await fetch(`${base}/api/issues`, { headers: { cookie } })).json();
  const smokeIssue = apiList.find((i) => i.title === 'Smoke issue');
  await check('API lists the created issue', Boolean(smokeIssue));
  const deleted = await fetch(`${base}/api/issues/${smokeIssue?.id}`, { method: 'DELETE', headers: { cookie } });
  await check('API deletes an issue', deleted.status === 204);
  const invalid = await fetch(`${base}/api/issues`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ title: '' }) });
  await check('API rejects empty title with 422', invalid.status === 422);
  const openapi = await fetch(`${base}/api/openapi.json`);
  await check('OpenAPI document is served', openapi.status === 200);

  const vaultWrong = await (await fetch(`${base}/vault/unlock`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ code: 'WRONG' }) })).text();
  await check('vault rejects wrong code', vaultWrong.includes('Invalid access code') && !vaultWrong.includes('Vault unlocked'));
  const vaultRight = await (await fetch(`${base}/vault/unlock`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ code: 'K7-9284-XRAY-TANGO' }) })).text();
  await check('vault unlocks with correct code', vaultRight.includes('Vault unlocked') && vaultRight.includes('Secret documents'));
  fixture.stop();

  const plans = parsePlansFromMarkdown(VAULT_PLAN);
  await check('seed plan parses to one test at /vault', plans.length === 1 && plans[0].tests.length === 1 && plans[0].tests[0].startUrl === '/vault');
  await check('seed plan does not leak the access code', !readFileSync(VAULT_PLAN, 'utf-8').includes('K7-9284'));
  const slowFixture = startFixture({ port: 0, variant: 'native', seed: 42, slowStartMs: SLOW_START_MS });
  const slowLogin = await fetch(`${slowFixture.url}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: 'demo@example.com', password: 'hunter2-fixture' }) });
  const slowCookie = (slowLogin.headers.get('set-cookie') || '').split(';')[0];
  const shellPage = await (await fetch(`${slowFixture.url}/issues`, { headers: { cookie: slowCookie } })).text();
  await check('slow start serves an empty shell first', shellPage.includes('id="app"') && !shellPage.includes('<table'));
  const started = await (await fetch(`${slowFixture.url}/issues`, { headers: { cookie: `${slowCookie}; trackly_started=1` } })).text();
  await check('slow start renders the issue list once started', started.includes('<table'));
  slowFixture.stop();

  const gatedFixture = startFixture({ port: 0, variant: 'native', seed: 42 });
  const gateResponse = await fetch(`${gatedFixture.url}/workspace`, { redirect: 'manual' });
  const gatePage = await gateResponse.text();
  await check('anonymous /workspace shows the sign-in form without redirecting', gateResponse.status === 200 && gatePage.includes('type="password"') && gatePage.includes('action="/workspace"'));
  const gatedLogin = await fetch(`${gatedFixture.url}/workspace`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: 'demo@example.com', password: 'hunter2-fixture' }) });
  const gatedCookie = (gatedLogin.headers.get('set-cookie') || '').split(';')[0];
  await check('signing in at /workspace stays on /workspace', gatedLogin.status === 302 && gatedLogin.headers.get('location') === '/workspace');
  const workspace = await (await fetch(`${gatedFixture.url}/workspace`, { headers: { cookie: gatedCookie } })).text();
  await check('signed-in /workspace renders the issue list', workspace.includes('<table') && !workspace.includes('type="password"'));
  gatedFixture.stop();

  const stagedFixture = startFixture({ port: 0, variant: 'native', seed: 42 });
  const stagedPost = (path, fields, cookie = '') => fetch(`${stagedFixture.url}${path}`, { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams(fields) });
  const cookieOf = (response) => (response.headers.get('set-cookie') || '').split(';')[0];
  const stagedAnon = await fetch(`${stagedFixture.url}/account`, { redirect: 'manual' });
  await check('anonymous /account redirects to /signin', stagedAnon.status === 302 && stagedAnon.headers.get('location') === '/signin');
  const skippedToPassword = await fetch(`${stagedFixture.url}/signin/password`, { redirect: 'manual' });
  await check('password stage needs the email stage', skippedToPassword.headers.get('location') === '/signin');
  const skippedToOtp = await fetch(`${stagedFixture.url}/signin/otp`, { redirect: 'manual' });
  await check('code stage needs the password stage', skippedToOtp.headers.get('location') === '/signin');
  const emailStage = await stagedPost('/signin', { email: 'demo@example.com' });
  const emailCookie = cookieOf(emailStage);
  await check('email stage leads to the password stage', emailStage.headers.get('location') === '/signin/password');
  const badPassword = await stagedPost('/signin/password', { password: 'nope' }, emailCookie);
  await check('password stage rejects a wrong password', badPassword.status === 401);
  const passwordStage = await stagedPost('/signin/password', { password: 'hunter2-fixture' }, emailCookie);
  const pendingCookie = cookieOf(passwordStage);
  await check('password stage leads to the code stage', passwordStage.headers.get('location') === '/signin/otp');
  const pendingAccount = await fetch(`${stagedFixture.url}/account`, { redirect: 'manual', headers: { cookie: pendingCookie } });
  await check('password alone does not open /account', pendingAccount.headers.get('location') === '/signin');
  const badCode = await stagedPost('/signin/otp', { code: '000000' }, pendingCookie);
  await check('code stage rejects a wrong code', badCode.status === 401);
  const codeStage = await stagedPost('/signin/otp', { code: SIGN_IN_OTP }, pendingCookie);
  await check('code stage leads to /account', codeStage.headers.get('location') === '/account');
  const account = await (await fetch(`${stagedFixture.url}/account`, { headers: { cookie: cookieOf(codeStage) } })).text();
  await check('signed-in /account renders', account.includes('<h1>Account</h1>'));
  stagedFixture.stop();
  const stagedKnowledge = matter(readFileSync(join(SEEDS, 'knowledge', 'staged-login.md'), 'utf-8'));
  await check('staged sign-in knowledge targets /signin/* and carries the code', stagedKnowledge.data.url === '/signin/*' && stagedKnowledge.content.includes(SIGN_IN_OTP));

  const workspaceKnowledge = matter(readFileSync(join(SEEDS, 'knowledge', 'workspace.md'), 'utf-8'));
  await check('workspace knowledge targets /workspace', workspaceKnowledge.data.url === '/workspace');

  const knowledge = matter(readFileSync(join(SEEDS, 'knowledge', 'login.md'), 'utf-8'));
  await check('login knowledge targets /login', knowledge.data.url === '/login');
  const vaultKnowledge = matter(readFileSync(join(SEEDS, 'knowledge', 'vault.md'), 'utf-8'));
  await check('vault knowledge targets /vault and carries the code', vaultKnowledge.data.url === '/vault' && vaultKnowledge.content.includes('K7-9284-XRAY-TANGO'));
  const experience = matter(readFileSync(join(SEEDS, 'experience', 'vault.md'), 'utf-8'));
  await check('vault experience targets /vault', experience.data.url === '/vault');

  await checkVariants();
}

/**
 * Benchmark an AI model in one slot against the regression scenario.
 * Records per-request cost, tokens and latency; archives each run under tests/regression/.bench.
 * Unswapped slots use the provider's models from models.json; with no model, all slots do.
 * @param {string} [model] - Model id at the provider, e.g. inception/mercury-2.5 or @cf/zai-org/glm-4.7-flash
 * @param {object} options
 * @param {number} [options.runs=2] - Runs per model
 * @param {string} [options.slot=base] - Slot to swap: base|agentic|vision
 * @param {string} [options.provider=openrouter] - Provider from models.json, e.g. openrouter, cloudflare
 * @param {string} [options.variant=native] - Widget variant: native|aria|plain|random
 * @param {number} [options.seed=42] - RNG seed for the random variant
 */
export async function benchModel(model = '', options = { runs: 2, slot: 'base', provider: 'openrouter', variant: 'native', seed: 42 }) {
  const provider = options.provider || 'openrouter';
  if (!(await requireKey(provider))) return;
  const slug = model || ConfigParser.recommendedModels()[provider]?.model;
  if (!slug) {
    yell(`No model given and no recommended model for "${provider}"`);
    return;
  }
  const variant = validateVariant(options.variant);
  if (!variant) return;
  const slotVar = SLOT_ENV[options.slot || 'base'];
  if (!slotVar) {
    yell(`Invalid slot "${options.slot}". Use one of: ${Object.keys(SLOT_ENV).join(', ')}`);
    return;
  }
  const seed = Number(options.seed) || 42;
  const runs = Number(options.runs) || 2;
  let label = `${slug} (${options.slot || 'base'})`;
  if (!model) label = `${provider} recommended`;
  process.env.BENCH_PROVIDER = provider;
  mkdirSync(BENCH, { recursive: true });

  for (let run = 1; run <= runs; run++) {
    const dir = join(BENCH, `${benchSlug(label)}-${run}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    if (model) process.env[slotVar] = `${provider}/${slug}`;
    process.env.USAGE_FILE = join(dir, 'usage.jsonl');
    say(`Benchmarking ${label} — run ${run}/${runs} (${variant})`);

    const index = records.length;
    const treeBefore = srcFingerprint();
    await runBasicScenario(variant, seed);
    const treeAfter = srcFingerprint();
    if (treeBefore !== treeAfter) yell(`src/ changed during run ${run} — this run is not comparable to the others`);
    const record = records[index] || {};

    const runDir = join(RUNS, dirName('basic', variant, seed));
    if (existsSync(runDir)) cpSync(runDir, join(dir, 'run'), { recursive: true });
    writeFileSync(join(dir, 'meta.json'), JSON.stringify({ model: slug, provider, label, slot: options.slot || 'base', run, variant, seed, tree: treeAfter, treeStable: treeBefore === treeAfter, passed: record.passed, durationSec: record.durationSec, details: record.details }, null, 2));
  }

  delete process.env[slotVar];
  delete process.env.BENCH_PROVIDER;
  delete process.env.USAGE_FILE;
  await benchReport();
}

/**
 * Label the verdict of a test in Langfuse: was the result Explorbot reported right?
 * @param {string} session - Session name of the test, e.g. BaseUgly76
 * @param {string} label - correct | false_pass | false_fail | unclear
 * @param {string} [comment] - Why, for whoever reads the label later
 */
export async function score(session, label, comment = '') {
  const configs = await langfuse('/api/public/score-configs?limit=100');
  const config = configs.data.find((c) => c.name === VERDICT_SCORE && !c.isArchived);
  if (!config) {
    yell(`No ${VERDICT_SCORE} score config in Langfuse`);
    return;
  }
  const labels = config.categories.map((c) => c.label);
  if (!labels.includes(label)) {
    yell(`Unknown label "${label}". Use one of: ${labels.join(', ')}`);
    return;
  }
  const traces = await langfuse(`/api/public/traces?${new URLSearchParams({ sessionId: session, fields: 'core', limit: '100' })}`);
  const tests = traces.data.filter((t) => t.name?.startsWith('test:'));
  if (!tests.length) {
    yell(`No test trace found for session ${session}`);
    return;
  }
  for (const trace of tests) {
    await langfuse('/api/public/scores', { id: `${trace.id}-${VERDICT_SCORE}`, traceId: trace.id, name: VERDICT_SCORE, value: label, comment: comment || undefined, configId: config.id });
    say(`${label} → ${trace.name}`);
    say(`${traces.host}${trace.htmlPath}`);
  }
}

/**
 * Aggregate archived benchmark runs into a comparison table.
 */
export async function benchReport() {
  if (!existsSync(BENCH)) {
    say('No benchmark runs found. Run bench:model first.');
    return;
  }
  const byModel = new Map();
  for (const entry of fs.readdirSync(BENCH).sort()) {
    const metaPath = join(BENCH, entry, 'meta.json');
    if (!existsSync(metaPath)) continue;
    const meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
    const key = meta.label || meta.model;
    if (!byModel.has(key)) byModel.set(key, []);
    byModel.get(key).push({ ...meta, usage: readUsage(join(BENCH, entry, 'usage.jsonl'), meta.model) });
  }

  const lines = ['<!-- explorbot-bench-report -->', '# Explorbot Model Benchmark', '', 'Scenario: regression basic (explore /issues, --max-tests 5) on the Trackly fixture.', 'All figures are per run unless noted; only the base (reading) slot is swapped.', 'Compare $/test when run counts or planned-test counts differ — $/run scales with how much work a model chose to do.', 'Gen tok/s counts reasoning tokens; Content tok/s excludes them — a model that reasons heavily looks fast on the first and ordinary on the second.', '', '| Model | Gates | Tests passed | Tests run | Duration | Slot calls | Mean call | Gen tok/s | Content tok/s | Input | Cached | Output | Reasoning | Slot $/run | Slot $/test | Session $/run |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const [model, runList] of byModel) {
    const gates = runList.filter((r) => r.passed).length;
    const avg = Math.round(runList.reduce((sum, r) => sum + (r.durationSec || 0), 0) / runList.length);
    const perRun = (key, scope) => runList.reduce((total, r) => total + r.usage[scope][key], 0) / runList.length;
    const executed = testsRun(runList);
    const costPerTest = (perRun('cost', 'slot') * runList.length) / Math.max(executed, 1);
    lines.push(`| \`${model}\` | ${gates}/${runList.length} | ${testsPassed(runList)} | ${executed} | ${fmtDuration(avg)} | ${Math.round(perRun('calls', 'slot'))} | ${meanCallMs(runList)}ms | ${throughput(runList)} | ${contentThroughput(runList)} | ${Math.round(perRun('prompt', 'slot'))} | ${cachePercent(perRun('cached', 'slot'), perRun('prompt', 'slot'))} | ${Math.round(perRun('completion', 'slot'))} | ${Math.round(perRun('reasoning', 'slot'))} | $${perRun('cost', 'slot').toFixed(4)} | $${costPerTest.toFixed(4)} | $${perRun('cost', 'session').toFixed(4)} |`);
  }

  lines.push('', '## Gate details');
  for (const [model, runList] of byModel) {
    lines.push('', `### \`${model}\``);
    for (const run of runList) {
      lines.push(`- run ${run.run} — ${status(run.passed)} (${fmtDuration(run.durationSec)}, mean latency ${run.usage.slot.meanMs}ms)`);
      for (const detail of run.details || []) lines.push(`  - ${detail}`);
    }
  }

  const markdown = `${lines.join('\n')}\n`;
  writeFileSync(join(BENCH, 'report.md'), markdown);
  console.log(markdown);
  say(`Benchmark report written to ${join(BENCH, 'report.md')}`);
}

async function langfuse(path, body) {
  const host = process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST || 'https://cloud.langfuse.com';
  const request = { headers: { 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`)}` } };
  if (body) {
    request.method = 'POST';
    request.body = JSON.stringify(body);
  }
  const response = await fetch(`${host}${path}`, request);
  if (!response.ok) throw new Error(`Langfuse ${response.status}: ${await response.text()}`);
  return { host, ...(await response.json()) };
}

async function gateBasicScenario(options, scenario) {
  if (!(await requireKey())) return;
  const variant = validateVariant(options.variant);
  if (!variant) return;
  const passed = await runBasicScenario(variant, Number(options.seed) || 42, scenario);
  writeReportFiles();
  await gate(`Scenario ${scenario.name} (${variant})`, passed, `${scenario.name} (${variant}) failed`);
}

async function runBasicScenario(variant, seed, scenario = BASIC_SCENARIO) {
  const label = `${scenario.name} (${variant})`;
  const fixture = startFixture({ variant, seed, ...scenario.fixture });
  const runDir = prepareRunDir(dirName(scenario.name, variant, seed));
  if (scenario.knowledge) cpSync(join(SEEDS, 'knowledge', scenario.knowledge), join(runDir, 'knowledge', scenario.knowledge));
  const started = Date.now();
  const res = await scenario.run(runDir).env(runEnv(fixture.url));
  fixture.stop();
  const outcome = scenario.assert(runDir, String(res.output || ''), !res.hasFailed);
  recordRun(runDir, { scenario: scenario.name, label, kind: 'gate', passed: outcome.passed, durationSec: elapsed(started), details: outcome.details, analysis: readSessionAnalysis(runDir) });
  reportRun(label, outcome);
  return outcome.passed;
}

async function runExperienceScenario(variant, seed) {
  const controlFixture = startFixture({ variant, seed });
  const controlDir = prepareRunDir(dirName('exp-control', variant, seed));
  const controlStart = Date.now();
  const controlRes = await shell`timeout 720 bun ${CLI} test ${VAULT_PLAN} all --headless -p ${controlDir}`.env(runEnv(controlFixture.url));
  controlFixture.stop();
  const control = assertControlRun(controlDir, !controlRes.hasFailed);
  recordRun(controlDir, { scenario: 'experience', label: 'experience: control', kind: 'control', passed: control.passed, durationSec: elapsed(controlStart), details: control.details });
  reportRun('experience: control', control);

  const fixture = startFixture({ variant, seed });
  const runDir = prepareRunDir(dirName('exp-seeded', variant, seed));
  cpSync(join(SEEDS, 'experience'), join(runDir, 'experience'), { recursive: true });
  cpSync(join(SEEDS, 'knowledge', 'vault.md'), join(runDir, 'knowledge', 'vault.md'));
  const started = Date.now();
  await shell`timeout 720 bun ${CLI} test ${VAULT_PLAN} all --headless -p ${runDir}`.env(runEnv(fixture.url));
  fixture.stop();
  const seeded = assertSeededRun(runDir);
  recordRun(runDir, { scenario: 'experience', label: 'experience: seeded', kind: 'gate', passed: seeded.passed, durationSec: elapsed(started), details: seeded.details });
  reportRun('experience: seeded', seeded);
  return { controlPassed: control.passed, seededPassed: seeded.passed };
}


function srcFingerprint() {
  const files = fs.readdirSync('src', { recursive: true }).filter((f) => String(f).endsWith('.ts'));
  const stamps = files.map((f) => `${f}:${fs.statSync(join('src', String(f))).mtimeMs}`);
  return createHash('sha1').update(stamps.sort().join('\n')).digest('hex').slice(0, 12);
}

function benchSlug(model) {
  return model
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}

function readUsage(file, model) {
  const empty = { calls: 0, prompt: 0, cached: 0, completion: 0, reasoning: 0, cost: 0, ms: 0, meanMs: 0 };
  const result = { slot: { ...empty }, session: { ...empty } };
  if (!existsSync(file)) return result;
  const needle = model.split('/').pop().split(':')[0];
  let slotMs = 0;
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    accumulate(result.session, row);
    if (!String(row.model || '').includes(needle)) continue;
    accumulate(result.slot, row);
    slotMs += row.ms || 0;
  }
  if (result.slot.calls) result.slot.meanMs = Math.round(slotMs / result.slot.calls);
  return result;
}

function accumulate(bucket, row) {
  bucket.calls += 1;
  bucket.prompt += row.prompt || 0;
  bucket.cached += row.cached || 0;
  bucket.completion += row.completion || 0;
  bucket.reasoning += row.reasoning || 0;
  bucket.cost += row.cost || 0;
  bucket.ms += row.ms || 0;
}

function testsRun(runList) {
  return runList.reduce((total, run) => total + testCounts(run).total, 0);
}

function testCounts(run) {
  const line = (run.details || []).find((d) => d.startsWith('tests passed:')) || '';
  const match = line.match(/\((\d+) passed, (\d+) failed/);
  if (!match) return { passed: 0, total: 0 };
  return { passed: Number(match[1]), total: Number(match[1]) + Number(match[2]) };
}

function testsPassed(runList) {
  const totals = runList.map((run) => {
    const counts = testCounts(run);
    if (!counts.total) return '?';
    return `${counts.passed}/${counts.total}`;
  });
  return totals.join(', ');
}

function meanCallMs(runList) {
  const totalMs = runList.reduce((sum, r) => sum + r.usage.slot.ms, 0);
  const calls = runList.reduce((sum, r) => sum + r.usage.slot.calls, 0);
  if (!calls) return 0;
  return Math.round(totalMs / calls);
}

function throughput(runList) {
  const totalMs = runList.reduce((sum, r) => sum + r.usage.slot.ms, 0);
  const out = runList.reduce((sum, r) => sum + r.usage.slot.completion, 0);
  if (!totalMs) return 0;
  return Math.round(out / (totalMs / 1000));
}

function contentThroughput(runList) {
  const totalMs = runList.reduce((sum, r) => sum + r.usage.slot.ms, 0);
  const content = runList.reduce((sum, r) => sum + r.usage.slot.completion - r.usage.slot.reasoning, 0);
  if (!totalMs) return 0;
  return Math.round(content / (totalMs / 1000));
}

function cachePercent(cached, prompt) {
  if (!prompt) return '0%';
  return `${Math.round((cached / prompt) * 100)}%`;
}

function prepareRunDir(name) {
  const dir = join(RUNS, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'knowledge'), { recursive: true });
  mkdirSync(join(dir, 'experience'), { recursive: true });
  cpSync(CONFIG_TEMPLATE, join(dir, 'explorbot.config.js'));
  return dir;
}

function recordRun(runDir, record) {
  records.push(record);
  writeFileSync(join(runDir, 'record.json'), JSON.stringify(record));
}

function loadRecords() {
  if (!existsSync(RUNS)) return [];
  const loaded = readdirSync(RUNS)
    .sort()
    .map((dir) => join(RUNS, dir, 'record.json'))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, 'utf-8')));
  return loaded.sort((a, b) => SCENARIO_ORDER.indexOf(a.scenario) - SCENARIO_ORDER.indexOf(b.scenario));
}

async function loadHistory() {
  const repo = process.env.GITHUB_REPOSITORY;
  const runId = process.env.GITHUB_RUN_ID;
  if (!repo || !runId) return [];
  const runs = await shell`gh run list -R ${repo} --workflow regression.yml --status completed --limit 30 --json databaseId --jq ${'.[].databaseId'}`;
  const ids = String(runs.output || '')
    .split('\n')
    .map((id) => id.trim())
    .filter((id) => id && id !== runId);
  const history = [];
  for (const id of ids) {
    if (history.length >= HISTORY_RUNS) break;
    const dir = join(RUNS, 'history', id);
    const download = await shell`gh run download ${id} -R ${repo} -n regression-summary -D ${dir}`;
    if (download.hasFailed) continue;
    history.push(JSON.parse(readFileSync(join(dir, SUMMARY_FILE), 'utf-8')));
  }
  return history;
}

function writeReportFiles(list = records, history = []) {
  mkdirSync(RUNS, { recursive: true });
  const markdown = buildReport(list, history);
  writeFileSync(join(RUNS, 'report.md'), markdown);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) writeFileSync(summaryPath, `${markdown}\n`, { flag: 'a' });
}

function reportRun(label, outcome) {
  say(`${label}: ${status(outcome.passed)}`);
  for (const detail of outcome.details) say(`  ${detail}`);
}

async function gate(name, passed, failureMessage) {
  await task(name, async () => {
    if (passed) return;
    throw new Error(failureMessage);
  });
}

async function requireKey(provider = 'openrouter') {
  const envKey = PROVIDERS[provider]?.envKey;
  if (!envKey) {
    yell(`Unknown provider "${provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`);
    return false;
  }
  const present = Boolean(process.env[envKey]);
  await gate(`${envKey} present`, present, `${envKey} is not set`);
  return present;
}

function validateVariant(value) {
  if (VALID_VARIANTS.includes(value)) return value;
  yell(`Invalid variant "${value}". Use one of: ${VALID_VARIANTS.join(', ')}`);
  return null;
}

function dirName(base, variant, seed) {
  if (variant === 'random') return `${base}-random-s${seed}`;
  return `${base}-${variant}`;
}

function elapsed(startMs) {
  return Math.round((Date.now() - startMs) / 1000);
}

function runEnv(url) {
  return { ...process.env, APP_URL: url, NO_COLOR: '1', EXPLORBOT_NO_BANNER: '1' };
}

async function check(name, ok) {
  await gate(name, ok, `${name} — failed`);
}

async function checkVariants() {
  for (const variant of ['native', 'aria', 'plain']) {
    const fixture = startFixture({ port: 0, variant, seed: 42 });
    const login = await fetch(`${fixture.url}/login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ email: 'demo@example.com', password: 'hunter2-fixture' }) });
    const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
    const html = await (await fetch(`${fixture.url}/issues?new=1`, { headers: { cookie } })).text();
    fixture.stop();
    if (variant === 'native') await check('native variant renders semantic select', html.includes('multiple') && !html.includes('data-widget="multiselect"'));
    if (variant === 'aria') await check('aria variant renders combobox roles and hidden inputs', html.includes('role="combobox"') && html.includes('data-hidden-inputs'));
    if (variant === 'plain') await check('plain variant renders bare widgets with hidden inputs', html.includes('data-widget="multiselect"') && !html.includes('role="combobox"') && html.includes('data-hidden-inputs'));
  }
}

function escapeIssueRefs(text) {
  return text.replace(/#(?=\d)/g, '\\#');
}

function writeCommentBody(reportPath) {
  const escaped = escapeIssueRefs(readFileSync(reportPath, 'utf-8'));
  const bodyPath = join(RUNS, 'report.comment.md');
  writeFileSync(bodyPath, escaped);
  return bodyPath;
}

async function postPrComment(reportPath) {
  const pr = prNumberFromEvent();
  const repo = process.env.GITHUB_REPOSITORY;
  if (!pr || !repo) {
    say('No pull request number available; skipping comment.');
    return;
  }
  const bodyPath = writeCommentBody(reportPath);
  const filter = `[.[] | select(.body | contains("${REPORT_MARKER}"))][0].id`;
  const existing = await shell`gh api repos/${repo}/issues/${pr}/comments --paginate --jq ${filter}`;
  const id = String(existing.output || '').trim();
  if (id && id !== 'null') {
    await shell`gh api -X PATCH repos/${repo}/issues/comments/${id} -F body=@${bodyPath}`;
    return;
  }
  await shell`gh api -X POST repos/${repo}/issues/${pr}/comments -F body=@${bodyPath}`;
}

async function postDiscussion(reportPath) {
  const info = repoOwnerAndName();
  if (!info) {
    say('No repository info available; skipping discussion.');
    return;
  }
  const query = await shell`gh api graphql -f query=${DISCUSSION_QUERY} -F owner=${info.owner} -F name=${info.name}`;
  const data = JSON.parse(String(query.output || '{}'));
  const repoId = data?.data?.repository?.id;
  const category = data?.data?.repository?.discussionCategories?.nodes?.find((n) => n.name === DISCUSSION_CATEGORY);
  if (!repoId || !category) {
    say(`No "${DISCUSSION_CATEGORY}" discussion category found; skipping discussion.`);
    return;
  }
  const sha7 = (process.env.GITHUB_SHA || 'local').slice(0, 7);
  const date = new Date().toISOString().slice(0, 10);
  const title = `Regression ${date} — ${sha7}`;
  const bodyPath = writeCommentBody(reportPath);
  await shell`gh api graphql -f query=${DISCUSSION_MUTATION} -F repo=${repoId} -F cat=${category.id} -F title=${title} -F body=@${bodyPath}`;
}
