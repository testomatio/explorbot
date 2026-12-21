import React, { useMemo } from 'react';
import type { Overlay } from '../store.ts';
import { theme } from '../theme.ts';
import { Dialog, FilterList, type ListItem } from './Dialog.tsx';
import type { OverlayProps } from './index.tsx';

const ACTIONS: { label: string; detail: string; overlay?: Overlay; action?: string }[] = [
  { label: 'Current plan', detail: 'review tests, toggle, run one or all  ctrl+e', overlay: { type: 'plan' } },
  { label: 'Browse plans', detail: 'saved test plans  ctrl+r', overlay: { type: 'artifacts', kind: 'plans' } },
  { label: 'Browse generated tests', detail: 'CodeceptJS tests written by Historian', overlay: { type: 'artifacts', kind: 'tests' } },
  { label: 'Browse reports', detail: 'session analyst reports', overlay: { type: 'artifacts', kind: 'reports' } },
  { label: 'Browse research', detail: 'cached page research', overlay: { type: 'artifacts', kind: 'research' } },
  { label: 'Browse knowledge', detail: 'facts given to agents', overlay: { type: 'artifacts', kind: 'knowledge' } },
  { label: 'Browse experience', detail: 'lessons learned per page', overlay: { type: 'artifacts', kind: 'experience' } },
  { label: 'Switch model', detail: 'pick provider from models.json  ctrl+o', overlay: { type: 'models' } },
  { label: 'Session stats', detail: 'tokens, tests, models', overlay: { type: 'session' } },
  { label: 'Toggle sidebar', detail: 'ctrl+b', action: 'sidebar' },
  { label: 'Clear log', detail: 'ctrl+l', action: 'clear' },
  { label: 'Help', detail: 'keys and tips  f1', overlay: { type: 'help' } },
  { label: 'Quit', detail: 'save session and exit', action: 'exit' },
];

export function Palette({ bridge, close, insert, open, act }: OverlayProps) {
  const items = useMemo<ListItem[]>(() => {
    const actions = ACTIONS.map((entry) => ({ key: `a:${entry.label}`, label: entry.label, detail: entry.detail, color: theme.accent2, labelWidth: 28 as const, value: entry }));
    const commands = bridge.commands().map((command) => ({ key: `c:${command.name}`, label: command.name, detail: command.description, color: theme.accent, labelWidth: 28 as const, value: command }));
    return [...actions, ...commands];
  }, [bridge]);

  const choose = (item: ListItem) => {
    const entry = item.value as (typeof ACTIONS)[number] & { name?: string };
    if (entry.overlay) {
      open(entry.overlay);
      return;
    }
    if (entry.action) {
      close();
      act(entry.action);
      return;
    }
    close();
    insert(`${entry.name} `);
  };

  return (
    <Dialog title="Commands" footer="enter choose · esc close · commands are inserted into the prompt" width={100} height={28}>
      <FilterList items={items} rows={20} placeholder="search actions and /commands" onSubmit={choose} />
    </Dialog>
  );
}
