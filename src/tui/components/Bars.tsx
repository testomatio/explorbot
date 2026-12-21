import React from 'react';
import { type TuiStore, useTui } from '../store.ts';
import { PHASES, SPINNER, sailFrame, theme } from '../theme.ts';

const SAIL_MS = 250;
import { truncate } from '../../utils/strings.ts';
import { useNow } from './hooks.ts';

export function Header({ store, session }: { store: TuiStore; session: string }) {
  const page = useTui(store, (state) => state.page);
  const phase = useTui(store, (state) => state.phase);
  return (
    <box height={1} flexDirection="row" paddingLeft={1} paddingRight={1} backgroundColor={theme.panel} flexShrink={0}>
      <text>
        <span fg={theme.accent}>◆ explorbot</span>
        <span fg={theme.muted}>{`  ${session}`}</span>
      </text>
      <box flexGrow={1} />
      {phase !== 'idle' && <Spinner />}
      <text fg={theme.dim}>{truncate(page?.url || '', 70)}</text>
    </box>
  );
}

export function StatusBar({ store }: { store: TuiStore }) {
  const phase = useTui(store, (state) => state.phase);
  const notice = useTui(store, (state) => state.notice);
  const model = useTui(store, (state) => state.models.model || '');
  const info = PHASES[phase];
  let hints = info.hints;
  if (notice) hints = notice;
  let hintColor = theme.dim;
  if (notice) hintColor = theme.warning;
  return (
    <box height={1} flexDirection="row" backgroundColor={theme.panel} flexShrink={0}>
      <text bg={info.color} fg={theme.bg}>
        {info.label}
      </text>
      {phase === 'running' && <Sailing />}
      <text fg={hintColor} wrapMode="none" flexGrow={1} paddingLeft={1}>
        {hints}
      </text>
      <text fg={theme.accent2} paddingRight={1}>
        {model}
      </text>
    </box>
  );
}

function Sailing() {
  const now = useNow(SAIL_MS);
  return (
    <text fg={theme.info} paddingLeft={1} wrapMode="none">
      {sailFrame(Math.floor(now / SAIL_MS))}
    </text>
  );
}

function Spinner() {
  const now = useNow(100);
  return <text fg={theme.accent}>{`${SPINNER[Math.floor(now / 100) % SPINNER.length]} `}</text>;
}
