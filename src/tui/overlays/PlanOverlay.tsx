import { useKeyboard } from '@opentui/react';
import React, { useState } from 'react';
import { useTui } from '../store.ts';
import { testIcon, theme, windowStart } from '../theme.ts';
import { TestView } from '../components/TestView.tsx';
import { Dialog } from './Dialog.tsx';
import type { OverlayProps } from './index.tsx';

const ROWS = 26;

export function PlanOverlay({ bridge, close, run, open }: OverlayProps) {
  const plan = useTui(bridge.store, (state) => state.plan);
  const phase = useTui(bridge.store, (state) => state.phase);
  const [selected, setSelected] = useState(0);
  const tests = plan?.tests || [];
  const current = tests[Math.max(0, Math.min(selected, tests.length - 1))];

  const runCommand = (command: string) => {
    close();
    run(command);
  };

  const keys: Record<string, () => void> = {
    up: () => setSelected(Math.max(0, selected - 1)),
    down: () => setSelected(Math.max(0, Math.min(tests.length - 1, selected + 1))),
    pageup: () => setSelected(Math.max(0, selected - 10)),
    pagedown: () => setSelected(Math.max(0, Math.min(tests.length - 1, selected + 10))),
    space: () => {
      if (!current) return;
      bridge.toggleTest(current.index);
    },
    return: () => {
      if (!current?.enabled) return;
      close();
      bridge.runTest(current.index);
    },
    a: () => runCommand('/test *'),
    n: () => runCommand('/test'),
    s: () => runCommand('/plan:save'),
    p: () => open({ type: 'artifacts', kind: 'plans' }),
  };

  useKeyboard((key) => {
    if (!plan && key.name !== 'p') return;
    const handler = keys[key.name];
    if (!handler || key.ctrl) return;
    key.preventDefault();
    handler();
  });

  if (!plan) {
    return (
      <Dialog title="Plan" footer="p browse saved plans · esc close" width={80} height={10}>
        <text fg={theme.dim}>No plan in this session yet.</text>
        <text fg={theme.dim}>Run /plan [feature] to propose tests for the current page, or press p to load a saved plan.</text>
      </Dialog>
    );
  }

  const start = windowStart(selected, tests.length, ROWS);
  const done = tests.filter((test) => test.result).length;
  let busy = '';
  if (phase !== 'idle') busy = ' · runs are queued while busy';

  return (
    <Dialog title={`Plan · ${plan.title} · ${done}/${tests.length} done`} footer={`enter run test · space enable/disable · a run all pending · n run next · s save · p saved plans${busy}`} width={150} height={38}>
      <box flexDirection="row" flexGrow={1}>
        <box width="55%" flexDirection="column" flexShrink={0} paddingRight={1}>
          {tests.slice(start, start + ROWS).map((test) => {
            const icon = testIcon(test);
            let bg = theme.panel;
            if (test === current) bg = theme.selection;
            let fg = theme.text;
            if (!test.enabled) fg = theme.muted;
            return (
              <box key={test.index} flexDirection="row" backgroundColor={bg} flexShrink={0}>
                <text fg={icon.color} width={2} flexShrink={0}>
                  {icon.icon}
                </text>
                <text fg={theme.muted} width={10} flexShrink={0}>
                  {test.priority}
                </text>
                <text fg={fg} wrapMode="none" flexGrow={1}>
                  {test.scenario}
                </text>
              </box>
            );
          })}
        </box>
        <scrollbox flexGrow={1} border={['left']} borderColor={theme.border} paddingLeft={1}>
          {current && <TestView test={current} />}
        </scrollbox>
      </box>
    </Dialog>
  );
}
