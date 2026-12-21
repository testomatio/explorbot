import React from 'react';
import { Stats } from '../../stats.ts';
import { useTui } from '../store.ts';
import { formatElapsed } from '../../utils/strings.ts';
import { theme } from '../theme.ts';
import { Connections } from '../components/Connections.tsx';
import { Dialog } from './Dialog.tsx';
import type { OverlayProps } from './index.tsx';

const KEYS: [string, string][] = [
  ['enter', 'run a /command, I.action(), or ask Captain in plain words'],
  ['enter while running', 'queue the instruction; it runs when the current one ends'],
  ['↑ on empty prompt', 'pull back the last queued instruction, then history'],
  ['esc while running', 'interrupt the agent and give it a new instruction'],
  ['esc while answering', 'stop the current test, keep the run going'],
  ['ctrl+s', 'skip the current test and move to the next'],
  ['ctrl+c', 'stop the whole run · when idle, twice to quit'],
  ['tab', 'complete a command or its argument'],
  ['ctrl+p', 'command palette: every action and /command'],
  ['ctrl+e', 'current plan: review, toggle and run tests'],
  ['ctrl+r', 'artifacts: plans, tests, reports, research, knowledge, experience'],
  ['ctrl+o', 'switch provider or model (from models.json)'],
  ['ctrl+b', 'toggle the sidebar'],
  ['ctrl+l', 'clear the log'],
  ['pgup / pgdn', 'scroll the log · mouse wheel works too'],
  ['mouse drag', 'select text, it is copied to the clipboard'],
];

export function Help(_props: OverlayProps) {
  return (
    <Dialog title="Help" width={96} height={KEYS.length + 6}>
      {KEYS.map(([key, description]) => (
        <text key={key}>
          <span fg={theme.accent}>{key.padEnd(22)}</span>
          <span fg={theme.text}>{description}</span>
        </text>
      ))}
    </Dialog>
  );
}

export function SessionStats({ bridge }: OverlayProps) {
  const artifacts = useTui(bridge.store, (state) => state.artifacts);
  const connections = useTui(bridge.store, (state) => state.connections);
  const models = Object.entries(Stats.models).filter(([, usage]) => usage.total > 0);
  return (
    <Dialog title={`Session · ${Stats.sessionName}`} width={110} height={40}>
      <text fg={theme.text}>{`elapsed ${formatElapsed(Date.now() - Stats.startTime)} · tests ${Stats.tests} · plans ${Stats.plans} · researches ${Stats.researches}`}</text>
      <text fg={theme.muted} marginTop={1}>
        CONNECTED
      </text>
      <Connections connections={connections} />
      <text fg={theme.muted} marginTop={1}>
        TOKENS
      </text>
      {models.length === 0 && <text fg={theme.dim}>no AI calls yet</text>}
      {models.map(([model, usage]) => (
        <text key={model}>
          <span fg={theme.text}>{model.padEnd(40)}</span>
          <span fg={theme.dim}>{`in ${Stats.humanizeTokens(usage.input).padEnd(7)} out ${Stats.humanizeTokens(usage.output).padEnd(7)} cached ${Stats.humanizeTokens(usage.cached || 0).padEnd(7)} total ${Stats.humanizeTokens(usage.total)}`}</span>
        </text>
      ))}
      <text fg={theme.muted} marginTop={1}>
        PRODUCED THIS SESSION
      </text>
      {artifacts.length === 0 && <text fg={theme.dim}>nothing yet</text>}
      {artifacts.map((artifact) => (
        <text key={artifact.path} wrapMode="none">
          <span fg={theme.accent2}>{artifact.kind.padEnd(10)}</span>
          <span fg={theme.dim}>{artifact.path}</span>
        </text>
      ))}
    </Dialog>
  );
}
