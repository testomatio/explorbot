import path from 'node:path';
import { type ActivityEntry, addActivityListener, removeActivityListener } from '../activity.ts';
import { type ArtifactEntry, ArtifactIndex, type ArtifactKind } from '../artifact-index.ts';
import { type CommandAutocomplete, CommandHandler } from '../command-handler.ts';
import { type Connection, ConfigCommand } from '../commands/config-command.ts';
import { providerChoices } from '../config.ts';
import { executionController } from '../execution-controller.ts';
import type { ExplorBot } from '../explorbot.ts';
import { Stats } from '../stats.ts';
import type { Plan } from '../test-plan.ts';
import { type LogDestination, type TaggedLogEntry, addDestination, registerLogPane, removeDestination, tag, unregisterLogPane } from '../utils/logger.ts';
import { compactErrorMessage } from '../utils/strings.ts';
import { type Overlay, type Phase, type PlanView, type SessionArtifact, type TuiState, type TuiStore, expectationStatus } from './store.ts';

const FLUSH_MS = 80;
const TICK_MS = 1000;
const MAX_ARTIFACTS = 40;
const ARTIFACT_KINDS: Record<string, string> = { research: 'research', report: 'reports', scout: 'docs' };
const PRODUCED_FILES: ArtifactKind[] = ['plans', 'tests'];
const INTERCEPTED: Record<string, Overlay> = {
  '/plan:edit': { type: 'plan' },
  '/status': { type: 'session' },
  '/help': { type: 'help' },
  '/plans': { type: 'artifacts', kind: 'plans' },
  '/plan:load': { type: 'artifacts', kind: 'plans' },
  '/runs': { type: 'artifacts', kind: 'tests' },
  '/learn': { type: 'artifacts', kind: 'knowledge' },
  '/knows': { type: 'artifacts', kind: 'knowledge' },
  '/experience': { type: 'artifacts', kind: 'experience' },
  '/model': { type: 'models' },
};

export class SessionBridge implements LogDestination {
  readonly commandHandler: CommandHandler;
  readonly artifacts: ArtifactIndex;
  private attached = false;
  private pending: TaggedLogEntry[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private pendingAsk: ((value: string | null) => void) | null = null;
  private exitHandler: () => Promise<void> = async () => {};
  private history: string[] = [];
  private announced = new Map<string, string | null>();

  constructor(
    readonly explorBot: ExplorBot,
    readonly store: TuiStore
  ) {
    this.commandHandler = new CommandHandler(explorBot);
    this.artifacts = new ArtifactIndex(explorBot);
  }

  attach(onExit: () => Promise<void>): void {
    this.exitHandler = onExit;
    this.attached = true;
    registerLogPane(this.addLog);
    addDestination(this);
    addActivityListener(this.onActivity);
    executionController.setInputCallback((prompt) => this.ask(prompt));
    this.explorBot.setUserResolve(async () => this.ask('Explorbot needs your input'));
    const state = this.explorBot.stateManager().getCurrentState();
    if (state) this.store.set({ page: { url: state.fullUrl || state.url, path: state.url, title: state.title, h1: state.h1 } });
    this.refresh();
    this.update({ connections: this.connections() });
    this.tickTimer = setInterval(() => this.refresh(), TICK_MS);
  }

  detach(): void {
    this.attached = false;
    unregisterLogPane(this.addLog);
    removeDestination(this);
    removeActivityListener(this.onActivity);
    executionController.clearInputCallback();
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
  }

  async start(): Promise<void> {
    this.begin('Starting browser');
    await this.explorBot.start();
    this.store.set({ operation: { label: 'Opening start page', startedAt: Date.now() } });
    await this.explorBot.visitInitialState().catch((error) => tag('error').log(`Failed to open start page: ${compactErrorMessage(error)}`));
    this.finish();
    await this.drain();
  }

  isEnabled(): boolean {
    return this.attached;
  }

  write(entry: TaggedLogEntry): void {
    if (entry.type !== 'data') return;
    queueMicrotask(() => this.receive(entry));
  }

  async submit(raw: string): Promise<void> {
    const text = raw.trim();
    if (text) this.remember(text);

    if (this.isExit(text)) {
      await this.exitHandler();
      return;
    }

    if (this.pendingAsk) {
      this.answer(text || null);
      return;
    }

    if (!text) return;

    if (this.store.get().phase !== 'idle') {
      this.store.set({ queue: [...this.store.get().queue, text] });
      tag('info').log(`Queued: ${text}`);
      return;
    }

    await this.dispatch(text);
  }

  interrupt(): void {
    if (this.pendingAsk && executionController.isAskingAfterInterrupt()) {
      this.answer('stop');
      return;
    }
    if (this.pendingAsk) {
      this.answer(null);
      return;
    }
    if (this.store.get().phase !== 'running') return;
    tag('warning').log('Interrupting…');
    executionController.interrupt();
  }

  stop(): void {
    const { phase } = this.store.get();
    if (phase === 'idle') return;
    this.store.set({ phase: 'stopping', queue: [] });
    tag('warning').log('Stopping the current run after the running step finishes…');
    executionController.requestStop();
    this.answer(null);
  }

  control(reply: 'skip' | 'pass'): void {
    const { phase } = this.store.get();
    if (phase === 'idle') return;
    tag('info').log(`Marking the current test as ${reply}`);
    if (this.pendingAsk) {
      this.answer(reply);
      return;
    }
    executionController.interrupt(reply);
  }

  answer(value: string | null): void {
    const resolve = this.pendingAsk;
    if (!resolve) return;
    this.pendingAsk = null;
    const { operation } = this.store.get();
    let phase: Phase = 'idle';
    if (operation) phase = 'running';
    if (operation && this.store.get().phase === 'stopping') phase = 'stopping';
    this.store.set({ ask: null, phase });
    if (value) tag('input').log(`› ${value}`);
    resolve(value);
  }

  autocomplete(input: string, cursor: number): CommandAutocomplete {
    try {
      return this.commandHandler.getAutocomplete(input, cursor);
    } catch {
      return { suggestions: [], replaceFrom: cursor, replaceTo: cursor, visible: false };
    }
  }

  commands(): { name: string; description: string; options: string }[] {
    return this.commandHandler.getCommandDescriptions().filter((command) => command.name.startsWith('/'));
  }

  connections(): Connection[] {
    return ConfigCommand.connections(this.explorBot);
  }

  providers() {
    return providerChoices();
  }

  listArtifacts(kind: ArtifactKind): ArtifactEntry[] {
    return this.artifacts.list(kind);
  }

  readArtifact(entry: Pick<ArtifactEntry, 'path'>): string {
    return this.artifacts.read(entry);
  }

  runTest(index: number): void {
    const tests = this.store.get().plan?.tests || [];
    const test = tests[index];
    if (!test?.enabled) return;
    const position = tests.filter((candidate) => candidate.enabled).indexOf(test) + 1;
    this.submit(`/test ${position}`);
  }

  toggleTest(index: number): void {
    const test = this.explorBot.getCurrentPlan()?.tests[index];
    if (!test) return;
    test.enabled = !test.enabled;
    this.refreshPlan();
  }

  dequeue(): string | undefined {
    const queue = [...this.store.get().queue];
    const last = queue.pop();
    this.store.set({ queue });
    return last;
  }

  historyEntries(): string[] {
    return this.history;
  }

  private receive(entry: TaggedLogEntry): void {
    const [kind, payload] = entry.originalArgs || [];
    const data = (payload || {}) as Record<string, any>;
    if (kind === 'state') {
      this.store.set({ page: { url: data.url, path: data.path, title: data.title, h1: data.h1, region: data.region } });
      return;
    }
    if (kind === 'plan' || kind === 'test') {
      this.refreshPlan();
      return;
    }
    if (kind === 'screenshot') {
      this.store.set({ screenshot: data.path });
      return;
    }
    const artifactKind = ARTIFACT_KINDS[kind];
    if (!artifactKind || !data.path) return;
    this.addArtifacts([{ kind: artifactKind, path: data.path, title: path.basename(data.path), at: Date.now() }]);
  }

  private addArtifacts(added: SessionArtifact[]): void {
    const paths = new Set(added.map((artifact) => artifact.path));
    const artifacts = this.store.get().artifacts.filter((artifact) => !paths.has(artifact.path));
    this.update({ artifacts: [...artifacts, ...added].slice(-MAX_ARTIFACTS) });
  }

  private collectProduced(): void {
    const produced = PRODUCED_FILES.flatMap((kind) => this.artifacts.list(kind))
      .filter((entry) => entry.modifiedAt >= Stats.startTime)
      .map((entry) => ({ kind: entry.kind, path: entry.path, title: entry.title, at: entry.modifiedAt }));
    const known = new Map(this.store.get().artifacts.map((artifact) => [artifact.path, artifact.at]));
    const changed = produced.filter((artifact) => known.get(artifact.path) !== artifact.at);
    if (changed.length) this.addArtifacts(changed);
  }

  private async dispatch(text: string): Promise<boolean> {
    const overlay = INTERCEPTED[text.toLowerCase()];
    if (overlay) {
      this.store.set({ overlay });
      return false;
    }

    if (text.toLowerCase() === '/add-rule') {
      tag('warning').log('Usage: /add-rule <agent> <rule-name> <rule text>');
      return false;
    }

    await this.run(text);
    return true;
  }

  private async run(text: string): Promise<void> {
    tag('input').log(`› ${text}`);
    this.begin(text);
    await this.commandHandler.executeCommand(text).catch((error) => {
      if (error?.name === 'AbortError') {
        tag('info').log('Operation cancelled');
        return;
      }
      tag('error').log(compactErrorMessage(error));
    });
    this.finish();
    await this.drain();
  }

  private async drain(): Promise<void> {
    let queue = this.store.get().queue;
    while (queue.length) {
      const [next, ...rest] = queue;
      this.store.set({ queue: rest });
      if (await this.dispatch(next)) return;
      queue = this.store.get().queue;
    }
  }

  private begin(label: string): void {
    executionController.startExecution();
    this.store.set({ phase: 'running', operation: { label, startedAt: Date.now() } });
  }

  private finish(): void {
    this.answer(null);
    this.store.set({ phase: 'idle', operation: null, ask: null, activity: null });
    this.refresh();
    this.collectProduced();
    this.update({ connections: this.connections() });
  }

  private ask(prompt: string): Promise<string | null> {
    this.answer(null);
    let phase: Phase = 'asking';
    if (this.store.get().phase === 'stopping') phase = 'stopping';
    this.store.set({ ask: prompt, phase });
    return new Promise((resolve) => {
      this.pendingAsk = resolve;
    });
  }

  private isExit(text: string): boolean {
    const command = text.toLowerCase();
    if (['/exit', '/quit'].includes(command)) return true;
    return !this.pendingAsk && ['exit', 'quit'].includes(command);
  }

  private remember(text: string): void {
    if (this.history[this.history.length - 1] === text) return;
    this.history.push(text);
  }

  private refresh(): void {
    const tokens = Object.values(Stats.models).reduce((sum, usage) => sum + usage.total, 0);
    this.update({ tokens, models: this.explorBot.getProvider().getConfiguredModels() });
    this.refreshPlan();
  }

  private refreshPlan(): void {
    const plan = planView(this.explorBot.getCurrentPlan());
    this.update({ plan });
    if (plan) this.announceOutcomes(plan);
  }

  private announceOutcomes(plan: PlanView): void {
    const entries: { type: string; content: string }[] = [];
    for (const test of plan.tests) {
      const key = `${plan.title}#${test.index}`;
      if (!this.announced.has(key)) {
        if (test.status !== 'in_progress' || !test.expected.length) continue;
        this.announced.set(key, null);
        entries.push({ type: 'outcomes', content: [`Expected outcomes · ${test.scenario}`, ...test.expected].join('\n') });
      }
      for (const expectation of test.expected) {
        const status = expectationStatus(test, expectation);
        const outcomeKey = `${key}|${expectation}`;
        if (!status || this.announced.get(outcomeKey) === status) continue;
        this.announced.set(outcomeKey, status);
        entries.push({ type: `outcome-${status}`, content: expectation });
      }
    }
    if (entries.length) this.store.appendLogs(entries);
  }

  private update(patch: Partial<TuiState>): void {
    const current = this.store.get();
    const changed = Object.entries(patch).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(current[key as keyof TuiState]));
    if (!changed.length) return;
    this.store.set(Object.fromEntries(changed));
  }

  private onActivity = (activity: ActivityEntry | null) => {
    this.store.set({ activity: activity?.message || null });
  };

  private addLog = (entry: TaggedLogEntry) => {
    this.pending.push(entry);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const entries = this.pending;
      this.pending = [];
      this.store.appendLogs(entries);
    }, FLUSH_MS);
  };
}

function planView(plan: Plan | undefined): PlanView | null {
  if (!plan) return null;
  return {
    title: plan.title,
    url: plan.url,
    tests: plan.tests.map((test, index) => ({
      index,
      scenario: test.scenario,
      status: test.status,
      result: test.result,
      priority: test.priority,
      enabled: test.enabled,
      expected: test.expected,
      steps: test.plannedSteps,
      notes: Object.values(test.notes).map((note) => ({ message: note.message, status: note.status || null })),
    })),
  };
}
