import { spawnSync } from 'cross-spawn';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tool } from 'ai';
import dedent from 'dedent';
import * as playwright from 'playwright';
import type { Browser } from 'playwright';
import { z } from 'zod';
import { ActionResult } from '../../../src/action-result.ts';
import { JUDGE_PAGE_CAP, UNDECIDED } from '../../../src/ai/judge.ts';
import { getPreviousResearch } from '../../../src/ai/researcher/cache.ts';
import { actionRule, locatorRule } from '../../../src/ai/rules.ts';
import { createAgentTools, createCodeceptJSTools, createRefTools } from '../../../src/ai/tools.ts';
import { getAliveEndpoint, listInstances } from '../../../src/browser-server.ts';
import { ConfigCommand } from '../../../src/commands/config-command.ts';
import { ConfigMissingError, ConfigParser, EXPLORBOT_ENV_VARS, type ExplorbotConfig, boatEnvName, modelName, modelProvider, outputPath, providerKeyHelp, setBoatEnvPrefix } from '../../../src/config.ts';
import { ExplorBot } from '../../../src/explorbot.ts';
import { findSiteWith, globalDir, listSites } from '../../../src/global-config.ts';
import { Reporter } from '../../../src/reporter.ts';
import type { WebPageState } from '../../../src/state-manager.ts';
import { Stats } from '../../../src/stats.ts';
import { Task, Test } from '../../../src/test-plan.ts';
import { ariaRefSelector, ariaRefSnapshot, describeRef, parseAriaRefs, refIsGone } from '../../../src/utils/aria-ref.ts';
import { compactAriaSnapshot } from '../../../src/utils/aria.ts';
import { browserErrorMessage } from '../../../src/utils/browser-errors.ts';
import { pluralize } from '../../../src/utils/logger.ts';
import { mdq } from '../../../src/utils/markdown-query.ts';
import { Screencast, clearCaption } from '../../../src/utils/screencast.ts';
import { viewSize } from '../../../src/utils/screencast-pointer.ts';
import { safeFilename, truncate } from '../../../src/utils/strings.ts';
import { type ArtifactPaths, type EnvelopeData, type HistoryEntry, type InstanceInfo, STATUS_FILE, STEP_FILES, VIDEO_FILE, readArtifacts, writeArtifacts } from './envelope.ts';
import { isFunctionExpression, takePwValue, toCodeceptWrapper } from './pw-parser.ts';
import { type PwServerDescriptor, readDescriptors, selectDescriptor } from './pw-registry.ts';
import { type SessionRun, commandNumber, commandPosition, commandPositions, latestSessionFile, purposeFile, readSession, recordCommand, sessionFile, sessionsDir } from './session-log.ts';
import { type VideoClip, VideoEditor } from './video/video-editor.ts';
import { type Storyboard, type VideoCheck, VideoProject } from './video/video-project.ts';
import { VideoPreset } from './video/video-preset.ts';
import { VideoRenderer } from './video/video-renderer.ts';
import { VideoEffects } from './video/video-effects.ts';
import { OVERLAY_KINDS, type TimelineStep, VideoTimeline } from './video/video-timeline.ts';

const WITHHELD_TOOLS = ['learnExperience', 'askUser', 'research'];
const ITERATIONS_PER_INSTRUCTION = 2;
const MAX_INSTRUCTION_ITERATIONS = 24;
const CONTEXT_HTML_CAP = 6000;
const MAX_TOOL_ROUNDTRIPS = 5;
const UX_SESSION_COMMANDS = 8;
const AI_AGENT_NAME = 'prima';
const CONNECT_TIMEOUT = 3000;
const MAX_BROWSER_SCALE = 3;
const SCALE_FLAG = '--force-device-scale-factor';
const HISTORY_TITLE_CAP = 90;
const HISTORY_DETAIL_CAP = 160;
const requireLib = createRequire(import.meta.url);

const VOLATILE_COLUMNS = ['CSS', 'XPath', 'Coordinates', 'eidx'];
const UNACCOUNTED: Record<string, string> = { open: 'the run ended without confirming this one — the actions above are everything that ran' };

function dropVolatileColumns(markdown: string): string {
  return mdq(markdown)
    .query('table')
    .replaceEach((table) => {
      const rows = table.toJson();
      if (!rows.length) return table.text();

      const columns = Object.keys(rows[0]).filter((name) => !VOLATILE_COLUMNS.includes(name));
      if (!columns.length) return table.text();

      const header = `| ${columns.join(' | ')} |`;
      const divider = `|${columns.map(() => '------').join('|')}|`;
      const body = rows.map((row) => `| ${columns.map((name) => row[name] || '-').join(' | ')} |`);
      return [header, divider, ...body, ''].join('\n');
    })
    .toString();
}

function cap(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n[...truncated; ${text.length - max} chars omitted...]`;
}

export class Prima {
  private options: PrimaOptions;
  private bot: ExplorBot;
  private artifactsDir?: string;
  private hash?: string;
  private sessionUrl?: string;
  private attached: string | null = null;
  private session: SessionRun | null = null;
  private screencast: Screencast | null = null;
  private recordingStopped: Promise<boolean> | null = null;
  private recordingStartedAt = 0;
  private timeline: VideoTimeline | null = null;

  constructor(options: PrimaOptions = {}) {
    this.options = options;
    this.bot = new ExplorBot({
      config: options.config,
      path: options.path,
      baseUrl: this.configBaseUrl(),
      instance: options.instance,
      headless: true,
      optionalAi: true,
      reporter: { enabled: false },
    });
  }

  static applyEnv(): void {
    setBoatEnvPrefix('PRIMA_CLI_');
    for (const { name } of EXPLORBOT_ENV_VARS) {
      const value = process.env[boatEnvName(name)];
      if (!value) continue;
      process.env[name] = value;
    }
  }

  async start(): Promise<void> {
    let discovery: Discovery | undefined;
    if (!this.options.endpoint) {
      discovery = await this.discover();
      this.adoptSessionUrl(discovery);
    }

    const config = await this.loadConfig();
    await this.resolveBrowser(config, discovery);
    await this.bot.start();
    this.bot.agentResearcher().disable();

    if (!this.options.url) return;
    if (this.bot.getCurrentState()) return;
    await this.bot.visit(this.options.url);
  }

  async stop(): Promise<void> {
    await this.bot.stop();
  }

  async pw(expression: string): Promise<EnvelopeData> {
    const command = `pw ${expression}`;
    const validation = isFunctionExpression(expression);
    if (!validation.valid) return this.toolFailureEnvelope(command, validation.error!);

    const previousState = await this.baselineState();
    let result: ActionResult | null = null;
    let returnedValue: unknown;
    let executionError: unknown = null;

    try {
      const executed = await this.bot.getExplorer().action().execute(toCodeceptWrapper(expression), { verbatim: true });
      result = executed.actionResult;
      returnedValue = executed.lastValue;
    } catch (error) {
      executionError = error;
    }
    await this.finishRecording();
    await clearCaption(this.bot.getExplorer()?.page);

    if (executionError) return this.failureEnvelope(command, executionError, previousState);

    result ||= await this.capturedResult(previousState);
    const envelope = await this.successEnvelope(command, [expression], result, previousState);
    envelope.value = takePwValue(returnedValue);
    return envelope;
  }

  async do(instructions: string[], label?: string): Promise<EnvelopeData> {
    const command = label || `do ${instructions.map((instruction) => `"${instruction}"`).join(' ')}`;
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    const provider = this.bot.getProvider();
    const previousState = await this.baselineState();
    const conversation = provider.startConversation(this.instructionSystemPrompt(), AI_AGENT_NAME);
    const task = new Task(instructions.join('; '), previousState?.url || '');
    const deps = { explorer: this.bot.getExplorer(), stateManager: this.bot.stateManager(), ai: provider };
    const ledger: LedgerEntry[] = instructions.map((text) => ({ text, status: 'open', proof: '' }));
    const descent = { markup: false };
    const tools = { ...createCodeceptJSTools(deps, task), ...createRefTools(deps, task), ...this.testerTools(deps), context: this.contextTool(descent), completed: this.completedTool(), blocked: this.blockedTool() };
    conversation.addUserText(await this.instructionPrompt(instructions, await this.capturedResult(previousState)));

    const used: string[] = [];
    const trace: Array<{ label: string; ok: boolean; proof: string }> = [];
    let failure: { code: string; message: string } | null = null;
    let aiError: unknown = null;
    let narration = '';
    let nudged = false;
    let contextHash = this.bot.stateManager().getCurrentState()?.hash;

    for (let iteration = 1; iteration <= Math.min(instructions.length * ITERATIONS_PER_INSTRUCTION + 2, MAX_INSTRUCTION_ITERATIONS); iteration++) {
      const state = this.bot.stateManager().getCurrentState();
      if (iteration > 1 && state && state.hash !== contextHash) {
        contextHash = state.hash;
        conversation.addUserText(await this.pageContext(ActionResult.fromState(state)));
      }

      if (iteration > 1) {
        conversation.addUserText(dedent`
          <progress>
          ${this.ledgerProgress(ledger)}
          </progress>

          Call completed() now for every open instruction the page already shows is satisfied, before you act again.
        `);
      }

      const invoked = await provider.invokeConversation(conversation, tools, { maxToolRoundtrips: MAX_TOOL_ROUNDTRIPS, agentName: AI_AGENT_NAME }).catch((error: unknown) => {
        aiError = error;
        return null;
      });
      if (!invoked) break;

      const executions = invoked.toolExecutions || [];
      if (!executions.length) {
        narration = invoked.response?.text?.trim() || '';
        const unreported = this.openInstructions(ledger);
        if (!unreported || nudged) break;
        nudged = true;
        let reminder = 'Do not act again on anything you have already carried out.';
        if (!trace.length) reminder = 'Nothing has been carried out yet: text in a reply is never executed, only tool calls are. Act with tools.';
        conversation.addUserText(dedent`
          These instructions are still unreported:
          ${unreported}

          Report each one with completed() or blocked(). ${reminder}
        `);
        continue;
      }

      const acted = used.length;
      for (const execution of executions) {
        const output = execution.output || {};

        if (this.applyLedgerReport(execution, ledger, trace)) continue;

        if (output.action === 'verify' && !output.inexpressible) {
          const claim = execution.input?.assertion || 'verification';
          let passed = execution.wasSuccessful;
          if (output.alreadyVerified) passed = output.verifications?.[claim] === true;
          trace.push({ label: `verify: ${claim}`, ok: passed, proof: output.code || '' });
          continue;
        }

        const consoleErrors = (output.pageDiff?.consoleErrors || []).map((error: string) => `Console error: ${error}`);
        if (!execution.wasSuccessful) {
          failure = { code: output.code || '', message: output.message || 'action failed' };
          trace.push({ label: output.code || execution.toolName || 'action', ok: false, proof: [output.message, ...consoleErrors].filter(Boolean).join('\n') });
          await this.writeStepFiles(trace.length, output.code || execution.toolName || 'action', '');
          continue;
        }

        const codes = this.executedCodes(output.code);
        used.push(...codes);
        trace.push({ label: codes.join('; ') || execution.toolName || 'action', ok: true, proof: [output.undone, ...consoleErrors].filter(Boolean).join('\n') });
        await this.writeStepFiles(trace.length, codes.join(' ') || execution.toolName || 'action', output.pageDiff?.ariaChanges || '');
        failure = null;
      }

      if (used.length > acted && invoked.response?.text?.trim()) await this.judgeUnreportedInstructions(ledger, trace);

      if (ledger.every((entry) => entry.status !== 'open')) break;
    }
    await this.finishRecording();

    if (aiError) {
      const envelope = await this.failureEnvelope(command, aiError, previousState);
      envelope.verdict = { status: 'inconclusive', reason: `the model call failed after ${trace.length} steps` };
      return envelope;
    }

    if (trace.length && ledger.some((entry) => entry.status === 'open')) {
      await this.judgeUnreportedInstructions(ledger, trace);
    }

    if (trace.length && ledger.some((entry) => entry.status === 'open')) {
      await this.settleLedger(conversation, provider, ledger, trace);
    }

    const unfinished = ledger.filter((entry) => entry.status !== 'done');
    const steps = [...trace, ...ledger.filter((entry) => entry.status === 'open').map((entry) => ({ label: entry.text, ok: false, unconfirmed: true, proof: UNACCOUNTED.open }))];

    if (failure && unfinished.length) {
      const envelope = await this.failureEnvelope(command, failure.message, previousState);
      envelope.steps = steps;
      envelope.stepFiles = this.statusDir();
      envelope.verdict = { status: 'failed', reason: `step ${trace.findLastIndex((step) => !step.ok) + 1} failed, ${unfinished.length} of ${ledger.length} instructions not done` };
      return envelope;
    }

    if (!trace.length && unfinished.length === ledger.length) {
      let reason = 'No action was performed for these instructions on the current page.';
      if (narration) reason += `\nThe model replied with text instead of calling a tool:\n${narration}`;
      const envelope = await this.failureEnvelope(command, reason, previousState);
      envelope.verdict = { status: 'inconclusive', reason: 'no action was performed' };
      return envelope;
    }

    const result = await this.capturedResult(this.bot.stateManager().getCurrentState());
    const envelope = await this.successEnvelope(command, used, result, previousState);
    envelope.steps = steps;
    envelope.stepFiles = this.statusDir();
    // the step log already reports every action and what it changed
    envelope.used = undefined;
    envelope.changes = undefined;
    envelope.verdict = { status: 'passed' };
    const open = ledger.filter((entry) => entry.status === 'open').length;
    if (open) envelope.verdict = { status: 'inconclusive', reason: `${open} of ${ledger.length} instructions unconfirmed` };

    const blocked = ledger.filter((entry) => entry.status === 'blocked');
    if (blocked.length) {
      envelope.ok = false;
      envelope.failure = { error: blocked.map((entry) => `blocked: ${entry.text}${entry.proof ? ` — ${entry.proof}` : ''}`).join('\n') };
      envelope.verdict = { status: 'failed', reason: `${blocked.length} of ${ledger.length} instructions blocked` };
    }
    return envelope;
  }

  private openInstructions(ledger: LedgerEntry[]): string {
    return ledger
      .map((entry, index) => ({ entry, number: index + 1 }))
      .filter(({ entry }) => entry.status === 'open')
      .map(({ entry, number }) => `${number}. ${entry.text}`)
      .join('\n');
  }

  private applyLedgerReport(execution: any, ledger: LedgerEntry[], trace: Array<{ label: string; ok: boolean; proof: string }>): boolean {
    const action = execution.output?.action;

    if (action === 'completed') {
      const closed: string[] = [];
      for (const number of execution.input?.numbers || []) {
        const entry = ledger[number - 1];
        if (entry?.status !== 'open') continue;
        entry.status = 'done';
        entry.proof = execution.input?.proof || '';
        closed.push(entry.text);
      }
      // one report carries one proof, however many instructions it closed
      if (closed.length) trace.push({ label: `done: ${closed.join('; ')}`, ok: true, proof: execution.input?.proof || '' });
      return true;
    }

    if (action !== 'blocked') return false;

    const entry = ledger[(execution.input?.instruction || 0) - 1];
    if (entry?.status === 'open') {
      entry.status = 'blocked';
      entry.proof = execution.input?.reason || '';
      trace.push({ label: `blocked: ${entry.text}`, ok: false, proof: entry.proof });
    }
    return true;
  }

  private async judgeUnreportedInstructions(ledger: LedgerEntry[], trace: Array<{ label: string; ok: boolean; proof: string }>): Promise<void> {
    const judge = this.bot.judge?.();
    if (!judge) return;

    const current = this.bot.stateManager().getCurrentState();
    let page = '';
    if (current) page = ((await this.refAriaSnapshot(ActionResult.fromState(current))) || '').slice(0, JUDGE_PAGE_CAP);
    const actions = trace
      .map((step) => {
        if (!step.ok) return `FAIL ${step.label}`;
        return ['ok', step.label, step.proof].filter(Boolean).join(' ');
      })
      .join('\n');
    const state = { actions, finalUrl: current?.url || '', finalPage: page };

    const open = ledger.filter((entry) => entry.status === 'open');
    const decisions = await Promise.all(open.map((entry) => judge.decide(`The actions that ran and the final page show this instruction was carried out: ${entry.text}`, null, state)));

    open.forEach((entry, index) => {
      if (decisions[index].rejected) return;
      entry.status = 'done';
      entry.proof = 'judged from the actions that ran and the final page';
      trace.push({ label: `done: ${entry.text}`, ok: true, proof: entry.proof });
    });
  }

  private async settleLedger(conversation: any, provider: any, ledger: LedgerEntry[], trace: Array<{ label: string; ok: boolean; proof: string }>): Promise<void> {
    conversation.addUserText(dedent`
      The run is over and these instructions were never reported:

      ${this.openInstructions(ledger)}

      Judge each one against what you saw at the time it was due, not against the page as it stands now — later
      instructions have moved it on, and something you confirmed earlier stays confirmed even if it is gone.
      completed() for those, blocked() for the ones the page could not do. Report every one — nothing else runs after this.
    `);

    let settleError: unknown = null;
    const invoked = await provider.invokeConversation(conversation, { completed: this.completedTool(), blocked: this.blockedTool() }, { maxToolRoundtrips: 2, toolChoice: 'required', agentName: AI_AGENT_NAME }).catch((error: unknown) => {
      settleError = error;
      return null;
    });

    const stillOpen = ledger.filter((entry) => entry.status === 'open').length;
    for (const execution of invoked?.toolExecutions || []) {
      this.applyLedgerReport(execution, ledger, trace);
    }

    let unsettled = '';
    if (settleError) unsettled = browserErrorMessage(settleError);
    if (invoked && ledger.filter((entry) => entry.status === 'open').length === stillOpen) unsettled = 'the model was asked to report every remaining instruction and reported none';
    if (unsettled) trace.push({ label: 'settling which instructions were satisfied', ok: false, proof: unsettled });
  }

  private ledgerProgress(ledger: LedgerEntry[]): string {
    return ledger
      .map((entry, index) => {
        const head = `${index + 1}. ${entry.status} — ${entry.text}`;
        if (entry.status === 'open') return head;
        return `${head} (${entry.proof})`;
      })
      .join('\n');
  }

  async check(scenario: string, expected: string[] = []): Promise<EnvelopeData> {
    const command = `check ${scenario}`;
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    let outcomes = expected;
    if (!outcomes.length) outcomes = await this.scenarioOutcomes(scenario);
    const preparation = await this.preparationSteps(scenario, outcomes);
    let prepared: EnvelopeData | null = null;
    if (preparation.length) {
      prepared = await this.do(preparation, command);
      if (!prepared.ok) {
        prepared.failure = { error: `the check never ran, because preparing the page for it failed:\n${prepared.failure?.error || ''}` };
        return prepared;
      }
    }

    const previousState = await this.baselineState();
    const test = new Test(scenario, 'normal', outcomes, previousState?.url || this.options.url || '');
    const tester = this.bot.agentTester();

    const states: Array<{ url: string; aria: string }> = [];
    const visited = new Map<string, number>();
    const timeline: Array<{ time: number; state: number }> = [];
    const trackState = (state?: WebPageState | null) => {
      if (!state?.hash) return;
      let number = visited.get(state.hash);
      if (!number) {
        number = visited.size + 1;
        visited.set(state.hash, number);
        states.push({ url: state.url, aria: '' });
      }
      timeline.push({ time: performance.now(), state: number });
      if (!state.ariaSnapshot) return;
      // the latest capture of a state replaces an earlier one, so values typed into it show up
      const aria = path.join(this.statusDir(), `state-${number}.aria.yml`);
      mkdirSync(this.statusDir(), { recursive: true });
      writeFileSync(aria, state.ariaSnapshot, 'utf-8');
      states[number - 1].aria = aria;
    };
    trackState(previousState);
    const stopTracking = this.bot.stateManager().onStateChange((transition) => trackState(transition.toState));

    await tester.test(test, { startOnCurrentPage: true }).finally(stopTracking);

    const notes = Object.values(test.notes || {}) as Array<{ message: string; status?: string; log?: string; observation?: boolean; startTime: number }>;
    const result = await this.capturedResult(this.bot.stateManager().getCurrentState(), { screenshot: this.visionEnabled() });
    const envelope = await this.reportEnvelope(command, result, previousState, {});
    const repeats = new Map<string, { message: string; ok: boolean; count: number; proof: string; state?: number; at?: number; observed: string[] }>();
    const starts: Array<{ time: number; key: string }> = [];
    for (const [endedAt, step] of Object.entries(test.steps || {})) {
      const ok = step.status !== 'failed';
      const state = timeline.findLast((entry) => entry.time <= Number.parseFloat(endedAt))?.state;
      const key = `${ok} ${state} ${step.text}`;
      const startedAt = Number.parseFloat(endedAt) - (step.duration || 0);
      let proof = '';
      if (!ok) proof = step.error || '';
      const repeat = repeats.get(key);
      let at = repeat?.at;
      if (!repeat && this.recordingStartedAt) at = (startedAt - this.recordingStartedAt) / 1000;
      repeats.set(key, { message: step.text, ok, count: (repeat?.count || 0) + 1, proof, state, at, observed: repeat?.observed || [] });
      starts.push({ time: startedAt, key });
    }

    const observations: string[] = [];
    for (const note of notes.filter((note) => note.observation)) {
      const owner = starts.findLast((start) => start.time <= note.startTime);
      if (!owner) {
        observations.push(note.message);
        continue;
      }
      repeats.get(owner.key)?.observed.push(note.message);
    }

    const preparedSteps = (prepared?.steps || []).map((step) => ({ ...step, label: `prepare: ${step.label}` }));
    envelope.steps = [
      ...preparedSteps,
      ...[...repeats.values()].map(({ message, ok, count, proof, state, at, observed }) => {
        let label = message;
        if (count > 1) label += ` (×${count})`;
        return { label, ok, proof: [proof, ...observed].filter(Boolean).join('\n'), state, at };
      }),
    ];
    if (prepared?.stepFiles) envelope.stepFiles = prepared.stepFiles;
    if (states.length) envelope.states = states;

    envelope.expectations = await this.bot.agentPilot().settleExpectations(test, result);

    if (!result.screenshot || !this.visionEnabled()) {
      envelope.warning = 'These outcomes were settled from the run log alone — no screenshot backed them. Set ai.visionModel, or check anything visual with prima ask.';
    }

    const unreached = envelope.expectations.filter((expectation) => expectation.failed);
    const contradicted = envelope.expectations.filter((expectation) => expectation.contradicted);
    const unverified = envelope.expectations.filter((expectation) => expectation.status === 'unverified');
    const nothingVerified = unverified.length === envelope.expectations.length;
    envelope.ok = !unreached.length && !contradicted.length && !nothingVerified;

    const problems = [...unreached.map((expectation) => `not reached: ${expectation.text}`), ...contradicted.map((expectation) => `the picture and the run disagree about: ${expectation.text}`)];
    if (nothingVerified) problems.push(...unverified.map((expectation) => `not verified: ${expectation.text}`));
    if (problems.length) envelope.failure = { error: problems.join('\n') };

    const total = envelope.expectations.length;
    envelope.verdict = { status: 'passed' };
    if (unverified.length) envelope.verdict.reason = `${total - unverified.length} of ${total} outcomes verified, ${unverified.length} not verified`;
    if (nothingVerified) envelope.verdict = { status: 'inconclusive', reason: 'no outcome could be verified' };
    if (unreached.length || contradicted.length) envelope.verdict = { status: 'failed', reason: `${unreached.length + contradicted.length} of ${total} outcomes failed` };

    if (!test.hasFinished || test.isSkipped) {
      const stopped = notes.at(-1)?.message || 'no steps were recorded';
      envelope.ok = false;
      envelope.failure = { error: `the run did not complete, so it established nothing about the app: ${stopped}` };
      envelope.verdict = { status: 'inconclusive', reason: `the run stopped after step ${envelope.steps.length} without finishing: ${stopped}` };
    }

    if (observations.length) envelope.pageIssues = observations;
    return envelope;
  }

  async ask(question: string): Promise<EnvelopeData> {
    const command = `ask ${question}`;
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    const previousState = this.bot.stateManager().getCurrentState();
    const result = await this.capturedResult(previousState, { screenshot: this.visionEnabled() });
    return this.reportEnvelope(command, result, previousState, { answer: await this.answer(question, result) });
  }

  async state(): Promise<EnvelopeData> {
    const previousState = this.bot.stateManager().getCurrentState();
    const result = await this.capturedResult(previousState, { screenshot: true });
    return this.reportEnvelope('state', result, previousState, { overlay: result.overlay.describe() || 'none' });
  }

  async verify(assertion: string): Promise<EnvelopeData> {
    const command = `verify ${assertion}`;
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    const previousState = this.bot.stateManager().getCurrentState();
    const result = await this.capturedResult(previousState);
    const verification = await this.bot.agentNavigator().verifyState(assertion, result);
    const outcome: Partial<EnvelopeData> = { assertions: verification.results || [] };

    if (verification.inexpressible) {
      const question = `Judging only from the screenshot, is this true of the page: "${assertion}"? Answer true, false or undetermined, and say what settles it.`;
      const seen = await this.visionAnswer(question, await this.capturedResult(previousState, { screenshot: this.visionEnabled() }));
      if (seen) outcome.answer = `No assertion could express this claim, so it was judged from a screenshot instead.\n\n${seen}`;
    }

    const envelope = await this.reportEnvelope(command, result, previousState, outcome);
    if (outcome.assertions?.length && !verification.verified) envelope.ok = false;
    if (verification.judged?.answered && verification.judged.rejected) envelope.ok = false;
    return envelope;
  }

  async research(opts: { data?: boolean; deep?: boolean; fresh?: boolean } = {}): Promise<EnvelopeData> {
    const flags = [opts.data && '--data', opts.deep && '--deep', opts.fresh && '--fresh'].filter(Boolean);
    const command = ['research', ...flags].join(' ');
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    const researcher = this.bot.agentResearcher();
    researcher.enable();

    const previousState = this.bot.stateManager().getCurrentState();
    const result = await this.capturedResult(previousState);
    const uiMap = await researcher.research(result, { screenshot: true, data: opts.data, deep: opts.deep, force: opts.fresh });
    return this.reportEnvelope(command, result, previousState, { research: dropVolatileColumns(uiMap) });
  }

  async ux(focus?: string): Promise<EnvelopeData> {
    const command = ['ux', focus].filter(Boolean).join(' ');
    const guard = await this.aiGuard(command);
    if (guard) return guard;

    const previousState = await this.baselineState();
    let clicked: string[] = [];
    if (focus) {
      const shown = await this.showFocus(focus, previousState);
      if (!shown) return this.failureEnvelope(command, `Could not show "${focus}": it is not on this page and no single click from here leads to it, so no review was made.`, previousState);
      clicked = shown;
    }

    const result = await this.capturedResult(this.bot.stateManager().getCurrentState());
    let auditFocus = focus;
    if (result.overlay.isOpen && result.overlay.describe() !== previousState?.overlay?.describe()) auditFocus = undefined;
    const answer = await this.bot.agentQuartermaster().auditUx(result, { focus: auditFocus, commands: this.sessionCommandsOn(result.url) });
    const envelope = await this.reportEnvelope(command, result, previousState, { answer });
    if (clicked.length) envelope.steps = clicked.map((code) => ({ label: code, ok: true, proof: '' }));
    if (!this.visionEnabled()) envelope.warning = 'No screenshot backed this review, so visual checks were skipped. Set ai.visionModel to include them.';
    return envelope;
  }

  async go(target: string): Promise<EnvelopeData> {
    const command = `go ${target}`;
    const code = `I.amOnPage('${target}')`;
    const isUrl = this.isUrlTarget(target);

    if (!isUrl) {
      const guard = await this.aiGuard(command);
      if (guard) return guard;
    }

    const previousState = this.bot.stateManager().getCurrentState();

    if (!isUrl) {
      const judged = await this.judgedGo(target, previousState);
      if (judged) return judged;
    }

    let navigationError: unknown = null;
    let arrived = true;

    try {
      arrived = await this.bot.agentNavigator().visit(target, { recover: !this.aiUnavailable() });
    } catch (error) {
      navigationError = error;
    }

    if (navigationError) return this.failureEnvelope(command, navigationError, previousState);

    const used: string[] = [];
    if (isUrl) used.push(code);
    const result = await this.capturedResult(this.bot.stateManager().getCurrentState());
    const envelope = await this.successEnvelope(command, used, result, previousState);
    if (arrived) return envelope;

    envelope.page.redirectedFrom = target;
    envelope.ok = false;
    envelope.failure = { error: `${target} was not reached: the page redirected to ${result.url} and no AI model is available to recover (log in, follow knowledge)` };
    return envelope;
  }

  async browserCheck(): Promise<string> {
    const config = await this.loadConfig();
    const scale = this.requestedScale();
    let discovery = await this.discover();
    if (!discovery.match && (this.pwSessionTitle() || !discovery.candidates.length)) {
      this.openPlaywrightSession(scale);
      discovery = await this.discover();
    }
    const { match, candidates, browser } = discovery;
    let picture = '';
    if (scale && match) picture = await this.pictureLine(browser, scale);
    await browser?.close().catch(() => {});
    if (!match) throw this.missingSessionError(candidates);
    let ai = 'none, only pw and state work until a provider API key is exported';
    if (config.ai?.model) ai = `${modelProvider(config.ai.model)} ${modelName(config.ai.model)}`;
    return [`browser: ${this.attachmentLabel(match)} at ${match.endpoint}`, picture, `ai: ${ai}`].filter(Boolean).join('\n');
  }

  async browserStop(): Promise<string> {
    if (this.playwrightCli(['close']).status) throw new Error('playwright-cli close failed, see its output above.');
    return 'browser: playwright-cli session closed';
  }

  async browserClear(): Promise<string> {
    const dir = this.profileDir();
    if (!existsSync(dir)) return `browser: no profile kept for this directory (${dir})`;
    this.playwrightCli(['close']);
    rmSync(dir, { recursive: true, force: true });
    return `browser: profile removed (${dir})`;
  }

  async config(json?: boolean): Promise<string> {
    const config = await this.loadRecordedConfig();
    const parser = ConfigParser.getInstance();

    return ConfigCommand.render(config, { configPath: parser.getConfigPath(), siteConfigPath: parser.getSiteConfigPath(), root: parser.getProjectRoot(), json });
  }

  record(envelope: EnvelopeData, durationMs: number): void {
    const { purpose } = this.options;
    if (purpose) {
      const file = purposeFile(purpose);
      envelope.purpose = { text: purpose, number: commandNumber(readSession(file).tests.length + 1) };
      recordCommand(file, { key: purpose, endpoint: purpose, title: purpose }, envelope, durationMs);
    }
    if (envelope.status && existsSync(this.statusDir(envelope.status))) {
      writeFileSync(path.join(this.statusDir(envelope.status), STATUS_FILE), JSON.stringify({ page: envelope.page, envelope }), 'utf-8');
    }
    if (!this.session) return;
    recordCommand(sessionFile(this.session.key), this.session, envelope, durationMs);
  }

  async startVideo(): Promise<void> {
    const { blur = [] } = this.options;
    if (!this.options.video && blur.length) throw new Error('--blur changes a recording: add --video');
    if (!this.options.video) return;
    if (!this.options.purpose) throw new Error('--video records into a purpose: add --purpose "<what these commands are for>", then join the recordings with prima video --purpose "<the same text>"');
    VideoEditor.requireFfmpeg();

    const page = this.bot.getExplorer().page;
    if (!page) return;
    mkdirSync(this.statusDir(), { recursive: true });
    const screencast = new Screencast(page, path.join(this.statusDir(), VIDEO_FILE));
    await screencast.stop().catch(() => {});
    await screencast.start({}, true, blur, this.bot.getConfig().playwright?.spinnerSelectors);
    this.screencast = screencast;
    this.recordingStartedAt = performance.now();
    this.timeline = new VideoTimeline();
    this.timeline.start(this.recordingStartedAt);
  }

  async stopVideo(envelope: EnvelopeData): Promise<void> {
    if (!this.screencast) return;
    const stopped = await this.finishRecording();
    const missed = await this.screencast.missedBlur();
    if (missed.length) envelope.warning = [envelope.warning, `--blur ${missed.map((selector) => `"${selector}"`).join(', ')} matched nothing on the page the recording ended on: check what it should hide before the next take`].filter(Boolean).join('\n');
    if (!stopped || !envelope.artifacts) return;
    envelope.artifacts.video = this.screencast.path;
  }

  async video(edits: VideoEdits = {}): Promise<string> {
    const { purpose } = this.options;
    if (!purpose) return 'prima video joins the recordings of one purpose: pass --purpose "<the text the commands ran with>"';
    await this.loadRecordedConfig();

    const commands = readSession(purposeFile(purpose)).tests.map((test, index) => ({ number: commandNumber(index + 1), title: test.title, passed: test.status === 'passed', file: test.artifacts?.[0] || '' }));
    const recorded = commands.filter((command) => command.file && existsSync(command.file));
    if (edits.list) {
      if (!commands.length) return `No command was run with --purpose "${purpose}".`;
      return commands
        .map((command) => {
          let status = 'FAILED';
          if (command.passed) status = 'passed';
          let video = 'no video';
          if (recorded.includes(command)) video = 'video   ';
          const line = [`#${command.number}`, status, video, command.title].join('  ');
          if (!recorded.includes(command)) return line;
          const timeline = VideoTimeline.load(path.dirname(command.file));
          const lines = [line, ...(timeline?.steps || []).flatMap((step, index) => this.timelineLines(step, index + 1))];
          if (timeline?.loading.length) lines.push(`    loading, cut unless --keep-loading: ${timeline.loading.map(seconds).join(', ')}`);
          return lines.join('\n');
        })
        .join('\n');
    }

    const overlays = edits.overlay || [];
    const unknown = overlays.filter((kind) => !OVERLAY_KINDS.includes(kind));
    if (unknown.length) return `Unknown overlay ${unknown.join(', ')}: use ${OVERLAY_KINDS.join(', ')}`;

    const picks = this.numbered(edits.steps);
    let selected = recorded.filter((command) => command.passed);
    const missing: string[] = [];
    let order = edits.only || [];
    if (!order.length && picks.size) order = [...picks.keys()].map((key) => key.toString(16));
    if (order.length) {
      selected = [];
      for (const number of commandPositions(order).map(commandNumber)) {
        const command = recorded.find((candidate) => candidate.number === number);
        if (command) selected.push(command);
        if (!command) missing.push(number);
      }
    }
    if (missing.length) return `No recording for ${missing.map((number) => `#${number}`).join(', ')} under purpose "${purpose}". prima video --purpose "${purpose}" --list shows what was recorded.`;
    if (!selected.length) return `No successful recording under purpose "${purpose}". Run do or check with --purpose "${purpose}" --video first.`;

    let preset = VideoPreset.load('montage');
    let project: VideoProject | null = null;
    if (edits.style) {
      project = new VideoProject(purposeFile(purpose, `-${safeFilename(edits.style)}`), VideoPreset.styled(edits.style));
      preset = project.preset;
    }
    const { settings } = preset;
    const effects = new VideoEffects(edits, settings);
    if (!project && effects.styled.length) return `${effects.styled.join(', ')} ${pluralize(effects.styled.length, 'needs', 'need')} a styled video: add --style presentation`;
    const captions = this.captions(edits.caption);
    const stepTime = Number.parseFloat(edits.stepTime || '');
    const uncut: string[] = [];
    const clips: VideoClip[] = [];
    for (const command of selected) {
      const key = Number.parseInt(command.number, 16);
      const clip: VideoClip = { number: command.number, title: command.title, file: command.file };
      const texts = captions.get(key) || new Map<number, string>();
      const captionedSteps = [...texts.keys()].filter((step) => step > 0);
      clip.caption = texts.get(0);
      effects.applyToCommand(clip);
      if (stepTime > 0) clip.stepTime = stepTime;
      clips.push(clip);
      const timeline = VideoTimeline.load(path.dirname(command.file));
      if (timeline?.loading.length && !edits.keepLoading) clip.loading = timeline.loading;
      const bySteps = picks.has(key) || captionedSteps.length > 0 || effects.cutsSteps(command.number);
      if (!edits.style && !bySteps && !clip.stepTime && !overlays.length) {
        if (timeline) clip.segments = [{ start: timeline.idleStart(settings), end: Number.POSITIVE_INFINITY }];
        continue;
      }
      if (!timeline?.steps.length) {
        if (bySteps) return `#${command.number} was recorded without step times, so its steps cannot be picked, captioned or edited. Record it again with --video.`;
        uncut.push(`  #${command.number} ${command.title}`);
        continue;
      }
      try {
        clip.segments = timeline.segments(picks.get(key) || '', overlays, settings);
      } catch (error) {
        return `#${command.number}: ${(error as Error).message}`;
      }
      for (const segment of clip.segments) {
        const step = captionedSteps.filter((captioned) => captioned <= (segment.step || 0)).sort((a, b) => b - a)[0];
        if (step) segment.caption = texts.get(step);
      }
    }

    effects.apply(clips);
    const editor = new VideoEditor(settings);
    if (project) return this.styledVideo(purpose, project, editor, edits, clips, uncut);
    const output = purposeFile(purpose, '.webm');
    const { used, still } = editor.render(clips, output);
    return this.videoSummary(purpose, output, used, still, uncut);
  }

  async report(): Promise<string> {
    await this.loadRecordedConfig();

    let file = latestSessionFile();
    if (this.options.pwSession) file = sessionFile(this.options.pwSession);
    if (this.options.purpose) file = purposeFile(this.options.purpose);
    if (!file || !existsSync(file)) return `No prima session was recorded under ${sessionsDir()}. Commands are recorded as they run.`;

    const session = readSession(file);
    if (!session.tests.length) return `No commands are recorded in ${file}`;

    Stats.sessionName = path.basename(file, '.jsonl');
    process.env.TESTOMATIO_TITLE = session.title;
    const reporter = new Reporter({ html: true, markdown: true });

    // the report pipes narrate themselves on console.log; prima prints the paths itself
    const speak = console.log;
    console.log = () => {};
    try {
      for (const test of session.tests) await reporter.reportTestData(test.status, test);
      await reporter.finishRun();
    } finally {
      console.log = speak;
    }

    return [
      `${session.tests.length} ${pluralize(session.tests.length, 'command')} from ${file}`,
      `html:     ${outputPath('reports', `${Stats.sessionLabel()}.html`)}`,
      `markdown: ${outputPath('reports', `${Stats.sessionLabel()}-tests.md`)}`,
      `upload:   TESTOMATIO=<apiKey> npx @testomatio/reporter replay ${file}`,
    ].join('\n');
  }

  async instanceInfo(): Promise<InstanceInfo> {
    const name = this.instanceName();
    const others = listInstances()
      .filter((instance) => instance.name !== name)
      .map((instance) => ({ name: instance.name, tabs: 0 }));

    const info: InstanceInfo = { name, tabs: this.tabCount(), others };
    if (this.attached) info.attached = this.attached;
    return info;
  }

  async toolFailureEnvelope(command: string, error: unknown): Promise<EnvelopeData> {
    const state = this.bot.getCurrentState();
    const instance = await this.instanceInfo().catch(() => ({ name: this.instanceName(), tabs: 0, others: [] }));
    const failure: EnvelopeData['failure'] = { error: `tool: ${browserErrorMessage(error)}` };
    if (error instanceof ConfigMissingError) failure.error = browserErrorMessage(error);
    if (state?.ariaSnapshot) failure.compactAria = compactAriaSnapshot(state.ariaSnapshot, true);

    return {
      ok: false,
      command,
      page: { url: state?.url || '', title: state?.title || '', state: state?.hash || '', visits: 0 },
      failure,
      instance,
    };
  }

  private async loadConfig(): Promise<ExplorbotConfig> {
    return ConfigParser.getInstance().loadConfig({ config: this.options.config, path: this.options.path, baseUrl: this.configBaseUrl() });
  }

  private timelineLines(step: TimelineStep, number: number): string[] {
    let status = 'ok  ';
    if (!step.ok) status = 'FAIL';
    let element = '       ';
    if (step.target) element = 'element';
    const line = `    ${String(number).padStart(3)}  ${status}  ${seconds([step.start, step.end])}  ${element}  ${truncate(step.label, HISTORY_DETAIL_CAP)}`;
    const errors = step.events.filter((event) => event.error).map((event) => `           ! ${truncate(event.text, HISTORY_DETAIL_CAP)}`);
    const quiet = step.events.length - errors.length;
    if (quiet) errors.push(`           ${quiet} more console ${pluralize(quiet, 'message')} and requests`);
    return [line, ...errors];
  }

  private finishRecording(): Promise<boolean> {
    const screencast = this.screencast;
    if (!screencast) return Promise.resolve(false);
    this.recordingStopped ||= screencast
      .stop()
      .then(
        () => true,
        () => false
      )
      .then((stopped) => {
        this.timeline?.save(path.dirname(screencast.path), screencast.marks, screencast.loadingSpans());
        return stopped;
      });
    return this.recordingStopped;
  }

  private async styledVideo(purpose: string, project: VideoProject, editor: VideoEditor, edits: VideoEdits, clips: VideoClip[], uncut: string[]): Promise<string> {
    const renderer = new VideoRenderer();
    renderer.locate();
    VideoEditor.requireFfmpeg();
    const checks = this.recordedChecks(purpose, edits.evidence);
    const output = purposeFile(purpose, '.webm');
    const { used, still } = editor.byMotion(clips);
    const summary = this.videoSummary(purpose, output, used, still, uncut);
    if (!used.length) return summary;

    const storyboard = project.write({ title: edits.title || purpose, subtitle: edits.subtitle || '', end: edits.end || [] }, used, checks, editor);
    if (edits.frames?.length) return ['frames:', ...(await renderer.pictures(project, storyboard, edits.frames, editor)).map((file) => `  ${file}`)].join('\n');
    await renderer.render(project, storyboard, output, editor);
    const sheet = path.join(project.dir, 'sheet.jpg');
    editor.sheet(output, sheet);

    return [
      summary,
      `evidence: ${checks.length} ${pluralize(checks.length, 'check')}, ${storyboard.passed} passed`,
      ...this.marginNotes(storyboard, project.preset),
      `scenes:   ${storyboard.scenes.map(({ scene, at, seconds }) => `${scene} ${at.toFixed(1)}-${(at + seconds).toFixed(1)}s`).join(', ')}`,
      `sheet:    ${sheet}`,
      `project:  ${project.dir}`,
      '',
      'To improve the video, read STYLE.md there, edit preset.json, style.css and scenes/*.js, then run the same command again: it keeps your edits.',
      'Add --frames 4s,50% to the command to draw only these moments, as pictures in frames/ of the project.',
    ].join('\n');
  }

  private marginNotes({ clips }: Storyboard, preset: VideoPreset): string[] {
    const notes = clips.flatMap(({ number, width, height }) => {
      if (Math.abs(width / height - preset.ratio) < 0.01) return [];
      return [`  #${number} ${width}x${height}`];
    });
    if (!notes.length) return [];
    const { width, height } = preset.settings.canvas;
    return [`not the shape of the ${width}x${height} frame, so unless recording.crop in preset.json cuts them they have empty margins:`, ...notes, `To fill the frame, run playwright-cli resize ${width} ${height} and record them again.`];
  }

  private videoSummary(purpose: string, output: string, used: VideoClip[], still: VideoClip[], uncut: string[]): string {
    const lines: string[] = [];
    if (used.length) lines.push(`video: ${output}`, `joined ${used.length} ${pluralize(used.length, 'command')}:`, ...used.map((clip) => `  #${clip.number} ${clip.title}`));
    if (!used.length) lines.push(`No video written: nothing moved on screen in any selected recording of purpose "${purpose}".`);
    if (still.length) lines.push('left out, nothing moved on screen:', ...still.map((clip) => `  #${clip.number} ${clip.title}`));
    if (uncut.length) lines.push('joined whole, recorded without step times:', ...uncut);
    const loading = used.filter((clip) => clip.loading?.length);
    if (loading.length) lines.push('cut where the page only showed it was loading (--keep-loading keeps it):', ...loading.map((clip) => `  #${clip.number} ${clip.loading!.map(seconds).join(', ')}`));
    return lines.join('\n');
  }

  private recordedChecks(purpose: string, evidence: string[] = []): VideoCheck[] {
    const wanted = commandPositions(evidence);
    const found = new Set<number>();
    const latest = new Map<string, VideoCheck>();
    readSession(purposeFile(purpose)).tests.forEach((test, index) => {
      if (wanted.length && !wanted.includes(index + 1)) return;
      for (const { text, status, evidence } of this.readStatus(test.rid)?.envelope?.expectations || []) {
        latest.set(text, { number: commandNumber(index + 1), text, status, evidence });
        found.add(index + 1);
      }
    });
    const missing = wanted.filter((number) => !found.has(number));
    if (missing.length) throw new Error(`No check results for ${missing.map((number) => `#${commandNumber(number)}`).join(', ')} under purpose "${purpose}"`);
    return [...latest.values()];
  }

  private numbered(values: string[] = []): Map<number, string> {
    const byNumber = new Map<number, string>();
    for (const value of values) {
      const separator = value.indexOf('=');
      if (separator < 0) throw new Error(`"${value}" must be <number>=<value>, e.g. 0002=2`);
      byNumber.set(commandPosition(value.slice(0, separator)), value.slice(separator + 1));
    }
    return byNumber;
  }

  private captions(values: string[] = []): Map<number, Map<number, string>> {
    const byCommand = new Map<number, Map<number, string>>();
    for (const value of values) {
      const separator = value.indexOf('=');
      if (separator < 0) throw new Error(`"${value}" must be <number>=<text>, e.g. 0002="Add to cart" or 0002.3="Add to cart"`);
      const place = VideoEffects.place(`--caption ${value}`, value.slice(0, separator), false);
      const command = commandPosition(place.command);
      const step = place.steps?.[0] || 0;
      const text = value.slice(separator + 1);
      const texts = byCommand.get(command) || new Map<number, string>();
      byCommand.set(command, texts.set(step, text));
    }
    return byCommand;
  }

  private async loadRecordedConfig(): Promise<ExplorbotConfig> {
    const [site] = listSites();
    if (site && !this.configBaseUrl()) this.sessionUrl = site.url;
    return this.loadConfig();
  }

  private configBaseUrl(): string | undefined {
    const url = this.options.baseUrl || this.options.url || this.sessionUrl;
    if (!url) return undefined;
    if (!URL.canParse(url)) return undefined;
    return url;
  }

  private adoptSessionUrl(discovery: Discovery): void {
    if (this.options.baseUrl || this.options.url) return;

    const url = discovery.browser?.contexts()[0]?.pages()[0]?.url();
    if (!url?.startsWith('http')) return;
    this.sessionUrl = new URL(url).origin;
    this.bot.getOptions().baseUrl = this.sessionUrl;
  }

  private async resolveBrowser(config: ExplorbotConfig, discovered?: Discovery): Promise<void> {
    if (this.options.endpoint) {
      const endpoint = this.options.endpoint;
      const browserName = config.playwright.browser || 'chromium';
      const known = readDescriptors().find((descriptor) => descriptor.endpoint === endpoint);
      if (await this.attachToEndpoint({ file: '', title: '', endpoint, workspaceDir: '', browserName, playwrightLib: known?.playwrightLib || '' })) return;
      throw new Error(dedent`
        No browser answered at ${endpoint}.
        Check the endpoint of the running session, or drop --endpoint to let prima pick
        the playwright-cli session itself.
      `);
    }

    const { match, candidates, browser } = discovered || (await this.discover());
    if (match && (await this.attachToEndpoint(match, browser))) return;

    if (!match && candidates.length) throw this.missingSessionError(candidates);

    if (await this.connectOwnInstance()) return;

    throw this.missingSessionError(candidates);
  }

  private missingSessionError(candidates: PwServerDescriptor[]): Error {
    if (candidates.length) {
      const titles = candidates.map((candidate) => candidate.title).join(', ');
      return new Error(dedent`
        Several playwright-cli sessions are open: ${titles}
        Pick one with --pw-session <title>.
      `);
    }

    return new Error(dedent`
      No playwright-cli session is open for prima to drive.
      Start one first:
        playwright-cli open ${this.options.url || '<url>'}
      Prima attaches to this workspace session by default and never launches a browser itself.
    `);
  }

  private openPlaywrightSession(scale: number): void {
    const args = ['open'];
    if (!this.options.incognito) args.push(`--profile=${this.profileDir()}`);
    if (scale) args.push(`--config=${this.scaledConfig(scale)}`);
    const url = this.options.url || this.configBaseUrl();
    if (url) args.push(url);
    this.playwrightCli(args);
  }

  private requestedScale(): number {
    if (!this.options.scale) return 0;
    const scale = Number(this.options.scale);
    if (!(scale >= 1 && scale <= MAX_BROWSER_SCALE)) throw new Error(`--scale takes a number from 1 to ${MAX_BROWSER_SCALE}, such as 2`);
    return scale;
  }

  // playwright-cli reads one config: the one of this directory, with the scale added
  private scaledConfig(scale: number): string {
    const own = path.join(process.cwd(), '.playwright', 'cli.config.json');
    let config: any = {};
    if (existsSync(own)) config = JSON.parse(readFileSync(own, 'utf-8'));
    config.browser ||= {};
    config.browser.launchOptions ||= {};
    const args: string[] = (config.browser.launchOptions.args || []).filter((arg: string) => !arg.startsWith(SCALE_FLAG));
    config.browser.launchOptions.args = [...args, `${SCALE_FLAG}=${scale}`];
    const file = path.join(globalDir(), 'playwright', `${path.basename(this.profileDir())}-scale.json`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(config, null, 2), 'utf-8');
    return file;
  }

  private async pictureLine(browser: Browser | undefined, scale: number): Promise<string> {
    const page: any = browser?.contexts()[0]?.pages()[0];
    if (!page) return '';
    const frame = await Screencast.frameSize(page);
    const view = await viewSize(page);
    if (!frame || !view?.width) return '';
    const drawn = Math.round((frame.width / view.width) * 100) / 100;
    if (Math.abs(drawn - scale) > 0.01) throw new Error(`the open browser draws ${drawn} device pixels per page pixel, not ${scale}: run prima-cli browser stop, then prima-cli browser start --scale ${scale}`);
    return `picture: ${drawn} device pixels per page pixel, so a ${view.width}x${view.height} page records at ${frame.width}x${frame.height} and stays sharp in a styled video up to --zoom ${drawn}`;
  }

  private profileDir(): string {
    const dir = path.resolve(this.options.path || '.');
    const hash = createHash('sha1').update(dir).digest('hex').slice(0, 8);
    const session = this.pwSessionTitle() || 'default';
    return path.join(globalDir(), 'profiles', safeFilename(`${path.basename(dir)}-${session}-${hash}`));
  }

  private playwrightCli(command: string[]) {
    const args = [...command];
    const title = this.pwSessionTitle();
    if (title) args.unshift(`-s=${title}`);

    const stdio: any = ['ignore', 'ignore', 'inherit'];
    const local = spawnSync('playwright-cli', args, { stdio });
    if (!local.error) return local;
    const fallback = spawnSync('npx', ['-y', '@playwright/cli', ...args], { stdio });
    if (!fallback.error) return fallback;
    throw new Error(`failed to launch playwright-cli (${fallback.error.message}); is it installed and on PATH?`);
  }

  private pwSessionTitle(): string | undefined {
    return this.options.pwSession ?? process.env.PLAYWRIGHT_CLI_SESSION;
  }

  private async discover(descriptors = readDescriptors()): Promise<Discovery> {
    const opts = { title: this.pwSessionTitle() };

    const alive = new Map<PwServerDescriptor, Browser>();
    for (const candidate of selectDescriptor(descriptors, opts).candidates) {
      const browser = await this.connectDescriptor(candidate);
      if (browser) alive.set(candidate, browser);
    }

    const selected = selectDescriptor([...alive.keys()], opts);
    const discovery: Discovery = { match: selected.match, candidates: selected.candidates };
    if (selected.match) discovery.browser = alive.get(selected.match);

    for (const [descriptor, browser] of alive) {
      if (descriptor === selected.match) continue;
      await browser.close().catch(() => {});
    }

    return discovery;
  }

  private async attachToEndpoint(descriptor: PwServerDescriptor, probed?: Browser): Promise<boolean> {
    const browser = probed || (await this.connectDescriptor(descriptor));
    if (!browser) return false;

    this.bot.attachBrowser(browser);
    this.attached = this.attachmentLabel(descriptor);
    this.session = { key: descriptor.title || this.instanceName(), endpoint: descriptor.endpoint, title: `prima session "${descriptor.title || this.instanceName()}"` };
    return true;
  }

  private async connectDescriptor(descriptor: PwServerDescriptor): Promise<Browser | null> {
    const connected = await this.connectWith(this.descriptorLib(descriptor), descriptor);
    if (connected) return connected;
    return this.connectWith(playwright, descriptor);
  }

  private async connectWith(lib: any, descriptor: PwServerDescriptor): Promise<Browser | null> {
    const launcher = lib?.[descriptor.browserName];
    if (!launcher?.connect) return null;
    return launcher.connect(descriptor.endpoint, { timeout: CONNECT_TIMEOUT }).catch(() => null);
  }

  private descriptorLib(descriptor: PwServerDescriptor): any {
    if (!descriptor.playwrightLib) return null;
    try {
      return requireLib(descriptor.playwrightLib);
    } catch {
      return null;
    }
  }

  private attachmentLabel(descriptor: PwServerDescriptor): string {
    if (!descriptor.title) return `endpoint ${descriptor.endpoint}`;
    if (!descriptor.workspaceDir) return `playwright-cli session "${descriptor.title}"`;
    return `playwright-cli session "${descriptor.title}", workspace ${descriptor.workspaceDir}`;
  }

  private async connectOwnInstance(): Promise<boolean> {
    const endpoint = await getAliveEndpoint(this.instanceName());
    if (!endpoint) return false;
    this.session = { key: this.instanceName(), endpoint, title: `prima instance "${this.instanceName()}"` };
    return true;
  }

  private isUrlTarget(target: string): boolean {
    const value = target.trim();
    if (value.startsWith('/')) return true;
    return URL.canParse(value);
  }

  private aiUnavailable(): string | null {
    try {
      if (this.bot.getProvider?.()) return null;
    } catch (error) {
      return browserErrorMessage(error);
    }
    return this.bot.aiFailureReason?.() || 'no AI model is configured';
  }

  private async aiGuard(command: string): Promise<EnvelopeData | null> {
    const reason = this.aiUnavailable();
    if (!reason) return null;
    const message = `this command needs an AI model and none is usable: ${reason}. Drive the browser directly with playwright-cli or prima pw, or export one provider API key:\n${providerKeyHelp().join('\n')}`;
    return this.toolFailureEnvelope(command, message);
  }

  private instructionSystemPrompt(): string {
    return dedent`
      <role>
      You are a web automation engineer performing high-level instructions on the page that is already open in the browser.
      </role>

      <approach>
      1. Read the page context and carry out the instructions in the order they are listed.
      2. Interact with the page only through the provided tools.
      3. Pick the smallest interaction that fulfills an instruction, then move to the next one.
      4. After the page changes, work from the updated context you are given, not from the earlier one.
      5. Account for every instruction: completed() as soon as one is satisfied, blocked() when the page cannot do what it asks.
      </approach>

      <ledger>
      Instructions are numbered and those numbers never change. Report by number.
      Saying in your reply that something is done does not report it — only completed() does. Nothing you write is read as a report.
      Report an instruction the moment the page shows it is satisfied, before moving on. Waiting until later is how work gets repeated.
      An instruction you have reported is finished. Never act on it again, and never report it twice.
      After each turn you are shown every instruction with its state. Act only on the ones still open — repeating an action that already
      landed can undo it, since a control that opened something will close it again.
      Reaching for blocked() after a couple of honest attempts costs less than a third attempt that fails the same way.
      </ledger>

      <scope>
      Do only what the instructions ask. An action that looks helpful but was not asked for is out of scope — report it as something you noticed, never perform it.
      Continuing past the last instruction is a failure, even when the next step seems obvious.
      An instruction worded as a condition — do X if Y appears — is satisfied the moment you can see Y is absent. Say so and move on. Never search for something the page does not show.
      </scope>

      <pace>
      Work in as few turns as you can. When the next actions are already determined by what you can see, ask for them together in one turn rather than one at a time — each turn costs a full round trip.
      Only stop to look again when what you find changes what you would do next.
      A batch may not run past an instruction that inspects the page — settle that one first, because the actions after it destroy the state it would have read.
      </pace>

      <proof>
      An instruction is done only when a change on the page shows it. After each action read the reported change and decide which part of it proves the instruction.
      That part is what completed() takes as its proof. Do not restate the action as if it were the outcome.
      How much of the page moved is not evidence of whether it happened — a change confined to one region proves an instruction as well as one that redraws everything.
      An instruction that only inspects the page is satisfied by what you can see, including seeing that something is absent — those need no action at all.
      </proof>

      <targets>
      The page context lists every element with a ref, like [ref=e14]. To click one, pass that ref to clickRef — a ref names one
      exact element, so it cannot match several by mistake and costs nothing to resolve. This is the cheapest way to act.
      Use click() with a role and name for anything clickRef cannot take, and narrow with the container it sits in when a name
      appears more than once, rather than guessing at an id or a class.
      A ref is not part of the page: it is no attribute, id or class, and no I.* command or locator takes one. clickRef is a tool
      you call on its own, so it cannot be written inside the code of another tool. Fill fields by their role and name, without a
      container: the context shows roles, not the classes a container selector would need.
      Refs belong to the context you were given. Use the ones in your newest context, never one you invented or remembered from
      an older page. When the element an instruction needs is missing from that context, call context() and act on what it returns.
      </targets>

      ${locatorRule}

      ${actionRule}

      <targets_first>
      Everything above about composing locators applies to click() and the other locator tools. It does not apply when the
      element carries a ref: pass that ref to clickRef instead and compose nothing. Reach for a locator only for elements
      that have no ref, or when a ref has stopped resolving.
      </targets_first>
    `;
  }

  private async instructionPrompt(instructions: string[], result: ActionResult): Promise<string> {
    const list = instructions.map((instruction, index) => `${index + 1}. ${instruction}`).join('\n');
    return dedent`
      <instructions>
      ${list}
      </instructions>

      ${await this.pageContext(result)}
    `;
  }

  private testerTools(deps: any): any {
    const researcher = this.bot.agentResearcher?.();
    const navigator = this.bot.agentNavigator?.();
    if (!researcher || !navigator) return {};

    const tools = createAgentTools({ ...deps, researcher, navigator, withExperience: false });
    for (const name of WITHHELD_TOOLS) delete tools[name];
    return tools;
  }

  private completedTool(): any {
    return tool({
      description: dedent`
        Report the instructions you have just satisfied, by their number. Report several together when one turn satisfied several.
        A reported instruction is finished — you will not be asked for it again and must not act on it again.
      `,
      inputSchema: z.object({
        numbers: z.array(z.coerce.number()).describe('Numbers of the instructions now satisfied, as they are numbered in the instruction list'),
        proof: z.string().describe('What on the page shows they are satisfied'),
      }),
      execute: async () => ({ success: true, action: 'completed' }),
    });
  }

  private blockedTool(): any {
    return tool({
      description: dedent`
        Report one instruction that cannot be carried out on this page, by its number. Reach for this instead of trying the same thing again.
        The rest of the sequence continues without it.
      `,
      inputSchema: z.object({
        instruction: z.coerce.number().describe('Number of the instruction that cannot be carried out'),
        reason: z.string().describe('What stopped it — what you looked for and what the page showed instead'),
      }),
      execute: async () => ({ success: true, action: 'blocked' }),
    });
  }

  private contextTool(descent: { markup: boolean }): any {
    let refreshed = false;
    return tool({
      description: dedent`
        Look at the page again when the refs you hold no longer resolve, or when the element an instruction needs is not in the context you were given.
        The first call returns the page as it is now, with fresh refs that replace every ref you were holding.
        A later call on the same page drops to the raw markup, for elements the accessibility tree does not describe.
        Do not call it to confirm an action worked — the change is already reported back to you.
      `,
      inputSchema: z.object({
        reason: z.string().describe('Which element you cannot reach and what you already tried'),
      }),
      execute: async () => {
        const result = await this.capturedResult(this.bot.stateManager().getCurrentState());
        if (!refreshed) {
          refreshed = true;
          return { success: true, context: await this.pageContext(result) };
        }
        descent.markup = true;
        return { success: true, context: cap(await result.simplifiedHtml(), CONTEXT_HTML_CAP) };
      },
    });
  }

  private async preparationSteps(scenario: string, outcomes: string[]): Promise<string[]> {
    const result = await this.capturedResult(await this.baselineState());
    const page = compactAriaSnapshot(result.ariaSnapshot, true).slice(0, JUDGE_PAGE_CAP);

    const judge = this.bot.judge?.();
    if (judge) {
      const question = 'Before this scenario can start, the current page needs actions the scenario does not perform itself: reaching the page where it starts, or setting up a precondition it relies on.';
      const needed = await judge.decide(question, null, { scenario, outcomes, url: result.url, page });
      if (needed.rejected) return [];
    }

    const prompt = dedent`
      <scenario>
      ${scenario}
      </scenario>

      <expected_outcomes>
      ${outcomes.map((outcome) => `- ${outcome}`).join('\n')}
      </expected_outcomes>

      <page>
      url: ${result.url}
      ${page}
      </page>

      A check of this scenario runs next, starting from the current page. Decide whether the page must be prepared first.
      Preparation is only what the scenario assumes but does not do: reaching the page where it starts when this is a different one,
      or setting up a precondition it relies on. Never include the actions the scenario describes — the check performs and judges those.
      List the preparation as short imperative instructions, in order. Return an empty list when the scenario can start here.
    `;
    const schema = z.object({ steps: z.array(z.string()).describe('preparation instructions, in order; empty when none are needed') });
    const provider = this.bot.getProvider();
    const response = await provider.generateObject([{ role: 'user', content: prompt }], schema, provider.getAgenticModel?.(AI_AGENT_NAME), { agentName: AI_AGENT_NAME }).catch(() => null);
    return response?.object?.steps || [];
  }

  private async scenarioOutcomes(scenario: string): Promise<string[]> {
    const prompt = dedent`
      <scenario>
      ${scenario}
      </scenario>

      Split this scenario into the outcomes it asks to confirm: each a separate observable result, in order, in the scenario's own words.
      Leave out the actions that lead to them. Return the scenario itself as the only outcome when it names none.
    `;
    const schema = z.object({ outcomes: z.array(z.string()).describe('observable outcomes, in order') });
    const response = await this.bot
      .getProvider()
      .generateObject([{ role: 'user', content: prompt }], schema, undefined, { agentName: AI_AGENT_NAME })
      .catch(() => null);
    const outcomes = response?.object?.outcomes?.filter(Boolean);
    if (!outcomes?.length) return [scenario];
    return outcomes;
  }

  private async pageContext(result: ActionResult): Promise<string> {
    const experience = this.bot.experienceTracker?.()?.renderExperienceTocFor?.(result) || '';
    const knowledge = this.bot.knowledgeTracker?.()?.renderRelevantContext(result) || '';
    const map = getPreviousResearch(result.baseHash);
    let uiMap = '';
    if (map) {
      uiMap = dedent`
        <page_ui_map>
        A map of this page recorded by an earlier research run. It names parts the accessibility
        tree does not, and can be out of date — the tree is what the page holds now.
        ${map}
        </page_ui_map>
      `;
    }

    return dedent`
      <page url="${result.url}" title="${result.title}">
      ${compactAriaSnapshot(await this.refAriaSnapshot(result), true, (value) => this.offloadValue(value))}
      </page>

      ${knowledge}

      ${uiMap}

      ${experience}
    `;
  }

  private offloadValue(value: string): string | undefined {
    const dir = this.statusDir();
    const name = `value-${createHash('sha1').update(value).digest('hex').slice(0, 8)}.txt`;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, name), value, 'utf-8');
    } catch {
      return undefined;
    }
    return path.join(path.basename(dir), name);
  }

  private async refAriaSnapshot(result: ActionResult): Promise<string | null> {
    const snapshot = await Promise.resolve(this.bot.getExplorer()?.withPage?.(ariaRefSnapshot)).catch(() => null);
    return snapshot || result.ariaSnapshot;
  }

  private async judgedGo(target: string, previousState: WebPageState | null): Promise<EnvelopeData | null> {
    if (!previousState) return null;
    const judge = this.bot.judge?.();
    if (!judge) return null;

    const refs = parseAriaRefs((await this.refAriaSnapshot(ActionResult.fromState(previousState))) || '').filter((entry) => entry.name);
    const labels = refs.map((entry) => `${entry.role} named "${entry.name}"`);
    const pick = await judge.decide(`Which listed control leads to: ${target}`, [...labels, UNDECIDED], { target });
    if (!pick.value) return null;

    const code = await this.clickRef(refs[labels.indexOf(pick.value)].ref, `go to ${target}`);
    if (!code) return null;

    const newState = this.bot.stateManager().getCurrentState();
    if (!newState) return null;
    if (newState.hash === previousState.hash && newState.url === previousState.url) return null;

    const page = ((await this.refAriaSnapshot(ActionResult.fromState(newState))) || '').slice(0, JUDGE_PAGE_CAP);
    const arrived = await judge.decide(`The page now shows: ${target}`, null, { target, page });
    if (arrived.rejected) return null;

    return this.successEnvelope(`go ${target}`, [code], await this.capturedResult(newState), previousState);
  }

  private async showFocus(focus: string, state: WebPageState | null): Promise<string[] | null> {
    if (!state) return null;
    const snapshot = (await this.refAriaSnapshot(ActionResult.fromState(state))) || '';
    const refs = parseAriaRefs(snapshot).filter((entry) => entry.name);
    const schema = z.object({
      shown: z.boolean().describe('whether the page already shows the area'),
      ref: z.enum(['none', ...refs.map((entry) => entry.ref)]).describe('when it is not shown, the one control whose click leads to it, or none'),
    });
    const prompt = dedent`
      A UX review needs this area on screen: ${focus}
      Say whether the page already shows it. If not, pick the one control whose single click opens, reveals or navigates to it.
      Its label may differ from how the area was named: judge by what the control leads to.
      Answer none when no control plausibly leads there.

      <page_aria>
      ${snapshot.slice(0, JUDGE_PAGE_CAP)}
      </page_aria>
    `;
    const response = await this.bot
      .getProvider()
      .generateObject([{ role: 'user', content: prompt }], schema, undefined, { agentName: AI_AGENT_NAME })
      .catch(() => null);
    if (response?.object?.shown) return [];
    const ref = response?.object?.ref;
    if (!ref || ref === 'none') return null;
    const code = await this.clickRef(ref, `show ${focus}`);
    if (!code) return null;
    return [code];
  }

  private async clickRef(ref: string, purpose: string): Promise<string | null> {
    const explorer = this.bot.getExplorer();
    if (await refIsGone(explorer, ref)) return null;

    const named = await describeRef(explorer, ref);
    const run = `I.usePlaywrightTo(${JSON.stringify(purpose)}, async ({ page }) => page.locator(${JSON.stringify(ariaRefSelector(ref))}).click())`;
    if (!(await explorer.action().attempt(run, purpose))) return null;
    if (named) return `I.click(${JSON.stringify(named)})`;
    return run;
  }

  private sessionCommandsOn(url: string): string[] {
    if (!this.session) return [];
    const { tests } = readSession(sessionFile(this.session.key));
    return tests
      .filter((test) => test.description?.split('\n')[0] === `page: ${url}` && !test.title.startsWith('ux'))
      .map((test) => test.title)
      .slice(-UX_SESSION_COMMANDS);
  }

  private executedCodes(code: unknown): string[] {
    if (typeof code !== 'string') return [];
    return code
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('//'));
  }

  private visionEnabled(): boolean {
    if (this.options.noVision) return false;
    if (Stats.visionDisabled) return false;
    return this.bot.getProvider().hasVision?.() === true;
  }

  private async answer(question: string, result: ActionResult): Promise<string> {
    const seen = await this.visionAnswer(question, result);
    if (seen) return seen;

    const described = await this.textAnswer(question, result);
    if (this.options.noVision) return described;
    return `${described}\n\n(vision was unavailable, answered from page structure)`;
  }

  private async visionAnswer(question: string, result: ActionResult): Promise<string | null> {
    if (!this.visionEnabled()) return null;
    return this.bot.agentResearcher().answerQuestionAboutScreenshot(result, question);
  }

  private async textAnswer(question: string, result: ActionResult): Promise<string> {
    const provider = this.bot.getProvider();
    const summary = await this.bot.agentResearcher().summary(result);
    const prompt = dedent`
      Answer the question about the web page described below.
      Rely only on the page summary and the accessibility tree given here.
      When the answer is not present in them, say which part of the page would be needed instead of guessing.
      Keep the answer under five sentences.

      <question>
      ${question}
      </question>

      <page_summary>
      ${summary}
      </page_summary>

      <page_aria>
      ${compactAriaSnapshot(result.ariaSnapshot, true)}
      </page_aria>
    `;

    const response = await provider.chat([{ role: 'user', content: prompt }], provider.getModelForAgent?.(AI_AGENT_NAME), { agentName: AI_AGENT_NAME });
    return response?.text || '';
  }

  private async successEnvelope(command: string, used: string[], result: ActionResult, previousState: WebPageState | null): Promise<EnvelopeData> {
    const changes = await this.pageChanges(result, previousState, used[0]);
    return {
      ok: true,
      command,
      used,
      page: this.pageBlock(result, previousState),
      changes,
      ...(await this.envelopeTail(result)),
    };
  }

  private async failureEnvelope(command: string, error: unknown, previousState: WebPageState | null): Promise<EnvelopeData> {
    const result = await this.capturedResult(previousState);
    const failure: EnvelopeData['failure'] = { error: browserErrorMessage(error) };
    if (result.ariaSnapshot) failure.compactAria = compactAriaSnapshot(result.ariaSnapshot, true);

    return {
      ok: false,
      command,
      page: this.pageBlock(result, previousState),
      failure,
      ...(await this.envelopeTail(result)),
    };
  }

  private async reportEnvelope(command: string, result: ActionResult, previousState: WebPageState | null, outcome: Partial<EnvelopeData>): Promise<EnvelopeData> {
    return {
      ok: true,
      command,
      page: this.pageBlock(result, previousState),
      ...outcome,
      ...(await this.envelopeTail(result)),
    };
  }

  private async envelopeTail(result: ActionResult): Promise<Pick<EnvelopeData, 'instance' | 'status' | 'artifacts'>> {
    const { hash, artifacts } = await this.saveStatus(result);
    return { instance: await this.instanceInfo(), status: hash, artifacts };
  }

  private async capturedResult(previousState: WebPageState | null, opts: { screenshot?: boolean } = {}): Promise<ActionResult> {
    const captured = await this.bot
      .getExplorer()
      ?.capture(opts)
      .catch(() => null);
    if (captured) return captured;
    if (previousState) return ActionResult.fromState(previousState);
    return new ActionResult({ url: '' });
  }

  private pageBlock(result: ActionResult, previousState: WebPageState | null): EnvelopeData['page'] {
    return {
      url: result.url,
      previousUrl: previousState?.url,
      title: result.title,
      state: result.getStateHash(),
      visits: this.bot.stateManager().getVisitCount(result.url),
    };
  }

  private async baselineState(): Promise<WebPageState | null> {
    const existing = this.bot.stateManager?.()?.getCurrentState();
    if (existing) return existing;

    const result = await Promise.resolve(this.bot.getExplorer?.()?.capture?.()).catch(() => null);
    if (!result) return null;
    return this.bot.stateManager?.()?.updateState(result) ?? null;
  }

  private async pageChanges(result: ActionResult, previousState: WebPageState | null, code: string): Promise<string> {
    if (!previousState) return 'no snapshot was captured before this command, so nothing could be compared';
    const toolResult = await result.toToolResult(ActionResult.fromState(previousState), code);
    const pageDiff = toolResult.pageDiff;
    if (!pageDiff?.urlChanged) return pageDiff?.ariaChanges || 'no change';

    const lines = [`left ${previousState.url} for ${result.url}`];
    for (const message of pageDiff.messages ?? []) lines.push(`- ${message}`);
    return lines.join('\n');
  }

  async status(hash: string): Promise<EnvelopeData> {
    if (!this.artifactsDir) {
      const site = findSiteWith(path.join('output', 'prima', hash)) || listSites()[0];
      if (site && !this.configBaseUrl()) this.sessionUrl = site.url;
      await this.loadConfig();
    }

    const dir = this.statusDir(hash);
    const saved = this.readStatus(hash);
    if (!saved) return this.toolFailureEnvelope(`status ${hash}`, `No command was recorded under ${dir}. Every envelope prints its own hash on the Instance line.`);

    if (saved.envelope) return { ...saved.envelope, artifacts: readArtifacts(dir) };
    return {
      ok: true,
      command: `status ${hash}`,
      page: saved.page,
      instance: await this.instanceInfo(),
      artifacts: readArtifacts(dir),
    };
  }

  async purposeStatus(): Promise<EnvelopeData> {
    const { purpose } = this.options;
    const command = `status --purpose ${purpose}`;
    if (!purpose) return this.toolFailureEnvelope('status', 'status takes the hash of one command, or --purpose "<text>" for the current page and every command run with that purpose');

    const startError = await this.start()
      .then(() => null)
      .catch((error: unknown) => error);
    let envelope: EnvelopeData | undefined;
    if (startError) {
      await this.loadRecordedConfig();
      envelope = await this.toolFailureEnvelope(command, `no page to show: ${browserErrorMessage(startError)}`);
    }
    envelope ||= { ...(await this.state()), command };

    const commands = readSession(purposeFile(purpose)).tests.map((test, index) => {
      const entry: HistoryEntry = { number: commandNumber(index + 1), verdict: test.meta?.verdict || test.status, title: truncate(test.title, HISTORY_TITLE_CAP), hash: test.rid };
      if (entry.verdict === 'passed') return entry;
      const failed = test.steps?.find((step: any) => step.status === 'failed');
      let detail = test.error?.message || '';
      if (failed) detail = `${failed.title} — ${failed.error || ''}`;
      if (detail) entry.detail = truncate(detail.split('\n')[0], HISTORY_DETAIL_CAP);
      return entry;
    });
    envelope.history = { purpose, commands };
    return envelope;
  }

  private async saveStatus(result: ActionResult): Promise<{ hash: string; artifacts: ArtifactPaths }> {
    const hash = this.statusHash();
    const artifacts = await this.writeSnapshot(result);
    writeFileSync(path.join(this.statusDir(hash), STATUS_FILE), JSON.stringify({ page: this.pageBlock(result, null) }), 'utf-8');
    return { hash, artifacts };
  }

  private async writeStepFiles(index: number, label: string, diff: string): Promise<void> {
    const state = this.bot.stateManager().getCurrentState();
    if (!state) return;

    const dir = this.statusDir();
    mkdirSync(dir, { recursive: true });
    const stem = path.join(dir, `${index}-${safeFilename(label.slice(0, 60))}`);
    const result = ActionResult.fromState(state);

    writeFileSync(`${stem}.${STEP_FILES.aria}`, result.ariaSnapshot ?? '', 'utf-8');
    writeFileSync(`${stem}.${STEP_FILES.html}`, await result.combinedHtml(), 'utf-8');
    if (diff) writeFileSync(`${stem}.${STEP_FILES.diff}`, diff, 'utf-8');
  }

  private async writeSnapshot(result: ActionResult): Promise<ArtifactPaths> {
    return writeArtifacts(this.statusDir(), {
      aria: result.ariaSnapshot,
      html: await result.combinedHtml(),
      screenshot: result.screenshot,
      requests: this.bot.requestStore().getCapturedRequests(),
    });
  }

  private statusHash(): string {
    this.hash ||= createHash('sha1')
      .update(`${this.options.path || process.cwd()}-${Date.now()}`)
      .digest('hex')
      .slice(0, 15);
    return this.hash;
  }

  private statusDir(hash = this.statusHash()): string {
    this.artifactsDir ||= outputPath('prima');
    return path.join(this.artifactsDir, hash);
  }

  private readStatus(hash = ''): any {
    const statusFile = path.join(this.statusDir(hash), STATUS_FILE);
    if (!existsSync(statusFile)) return null;
    return JSON.parse(readFileSync(statusFile, 'utf-8'));
  }

  private tabCount(): number {
    const page = this.bot.getExplorer()?.page;
    if (!page) return 0;
    return page.context().pages().length;
  }

  private instanceName(): string {
    return this.options.instance || 'default';
  }
}

function seconds([start, end]: [number, number]): string {
  return `@${start.toFixed(1)}-${end.toFixed(1)}s`;
}

interface Discovery {
  match?: PwServerDescriptor;
  candidates: PwServerDescriptor[];
  browser?: Browser;
}

interface LedgerEntry {
  text: string;
  status: 'open' | 'done' | 'blocked';
  proof: string;
}

export interface VideoEdits {
  list?: boolean;
  only?: string[];
  caption?: string[];
  speed?: string[];
  hold?: string[];
  zoom?: string[];
  focus?: string[];
  transition?: string[];
  steps?: string[];
  stepTime?: string;
  overlay?: string[];
  keepLoading?: boolean;
  style?: string;
  title?: string;
  subtitle?: string;
  end?: string[];
  evidence?: string[];
  frames?: string[];
}

export interface PrimaOptions {
  config?: string;
  path?: string;
  instance?: string;
  incognito?: boolean;
  ephemeral?: boolean;
  framework?: 'codeceptjs' | 'playwright';
  noVision?: boolean;
  url?: string;
  baseUrl?: string;
  endpoint?: string;
  pwSession?: string;
  purpose?: string;
  video?: boolean;
  blur?: string[];
  scale?: string;
}
