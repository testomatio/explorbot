import { useSyncExternalStore } from 'react';
import stripAnsi from 'strip-ansi';
import type { Connection } from '../commands/config-command.ts';
import type { TaggedLogEntry } from '../utils/logger.ts';

const MAX_LOGS = 800;
const MERGE_WINDOW_MS = 1500;
const MERGED_LINES = { step: 8, substep: 6 };

export class TuiStore {
  private state: TuiState = {
    logs: [],
    page: null,
    phase: 'idle',
    operation: null,
    activity: null,
    ask: null,
    queue: [],
    plan: null,
    artifacts: [],
    models: {},
    connections: [],
    tokens: 0,
    sidebar: true,
    overlay: null,
    notice: null,
    screenshot: null,
    peek: null,
  };
  private listeners = new Set<() => void>();
  private logSeq = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = () => this.state;

  set(patch: Partial<TuiState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  appendLogs(entries: LogInput[]): void {
    const items = entries.map((entry) => ({
      id: ++this.logSeq,
      type: entry.type,
      content: stripAnsi(String(entry.content ?? '')),
      timestamp: entry.timestamp?.getTime() || Date.now(),
      maxLines: entry.maxLines,
      emphasize: entry.emphasize,
      collapsed: 0,
    }));
    this.set({ logs: mergeLogs(this.state.logs, items) });
  }

  clearLogs(): void {
    this.set({ logs: [] });
  }
}

export function useTui<T>(store: TuiStore, select: (state: TuiState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.get()));
}

export function mergeLogs(previous: LogItem[], incoming: LogItem[]): LogItem[] {
  const result = [...previous];
  for (const item of incoming) {
    const last = result[result.length - 1];
    if (!last) {
      result.push(item);
      continue;
    }
    const close = Math.abs(last.timestamp - item.timestamp) < MERGE_WINDOW_MS;
    if (close && last.type === item.type && last.content === item.content) continue;
    const mergeable = item.type === 'step' || item.type === 'substep';
    if (!mergeable || !close || last.type !== item.type) {
      result.push(item);
      continue;
    }
    const limit = MERGED_LINES[item.type as keyof typeof MERGED_LINES];
    const lines = [...nonEmptyLines(last.content), ...nonEmptyLines(item.content)];
    const overflow = Math.max(0, lines.length - limit);
    result[result.length - 1] = { ...last, content: lines.slice(-limit).join('\n'), timestamp: item.timestamp, collapsed: last.collapsed + overflow };
  }
  return result.slice(-MAX_LOGS);
}

export function expectationStatus(test: PlanTestView, expectation: string): string | null {
  let status: string | null = null;
  for (const note of test.notes) {
    if (note.message === expectation && note.status) status = note.status;
  }
  return status;
}

function nonEmptyLines(content: string): string[] {
  return content.split('\n').filter((line) => line.length > 0);
}

export type Phase = 'idle' | 'running' | 'asking' | 'stopping';

export type Overlay = { type: 'palette' } | { type: 'models' } | { type: 'artifacts'; kind?: string } | { type: 'plan' } | { type: 'help' } | { type: 'session' };

type LogInput = Pick<TaggedLogEntry, 'content' | 'timestamp' | 'maxLines' | 'emphasize'> & { type: string };

export interface LogItem {
  id: number;
  type: string;
  content: string;
  timestamp: number;
  maxLines?: number;
  emphasize?: boolean;
  collapsed: number;
}

export interface PageInfo {
  url: string;
  path?: string;
  title?: string;
  h1?: string;
  region?: string;
}

export interface PlanTestView {
  index: number;
  scenario: string;
  status: string;
  result: string | null;
  priority: string;
  enabled: boolean;
  expected: string[];
  steps: string[];
  notes: { message: string; status: string | null }[];
}

export interface PlanView {
  title: string;
  url?: string;
  tests: PlanTestView[];
}

export interface SessionArtifact {
  kind: string;
  path: string;
  title: string;
  at: number;
}

export type Peek = { type: 'test'; index: number } | { type: 'artifact'; kind: string; path: string; title: string };

export interface TuiState {
  logs: LogItem[];
  page: PageInfo | null;
  phase: Phase;
  operation: { label: string; startedAt: number } | null;
  activity: string | null;
  ask: string | null;
  queue: string[];
  plan: PlanView | null;
  artifacts: SessionArtifact[];
  models: Record<string, string>;
  connections: Connection[];
  tokens: number;
  sidebar: boolean;
  overlay: Overlay | null;
  notice: string | null;
  screenshot: string | null;
  peek: Peek | null;
}
