import type { SyntaxStyle } from '@opentui/core';
import { useTerminalDimensions } from '@opentui/react';
import React from 'react';
import type { SessionBridge } from '../bridge.ts';
import { useTui } from '../store.ts';
import { theme } from '../theme.ts';
import { ArtifactView } from './ArtifactView.tsx';
import { TestView } from './TestView.tsx';

const PANEL_SHARE = 0.45;

export function PeekPanel({ bridge, syntaxStyle }: { bridge: SessionBridge; syntaxStyle: SyntaxStyle }) {
  const store = bridge.store;
  const peek = useTui(store, (state) => state.peek);
  const plan = useTui(store, (state) => state.plan);
  const terminal = useTerminalDimensions();
  if (!peek) return null;

  let title = '';
  let body: React.ReactNode = null;
  if (peek.type === 'test') {
    const test = plan?.tests.find((candidate) => candidate.index === peek.index);
    if (!test) return null;
    title = ` test ${peek.index + 1} `;
    body = <TestView test={test} />;
  }
  if (peek.type === 'artifact') {
    title = ` ${peek.kind} · ${peek.title} `;
    body = <ArtifactView kind={peek.kind} content={bridge.readArtifact({ path: peek.path })} path={peek.path} syntaxStyle={syntaxStyle} />;
  }

  return (
    <box flexDirection="column" border borderStyle="rounded" borderColor={theme.accent2} title={title} titleAlignment="left" height={Math.max(8, Math.floor(terminal.height * PANEL_SHARE))} flexShrink={0}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1} paddingRight={1}>
        <text fg={theme.muted} flexGrow={1}>
          scroll with the mouse wheel · esc closes
        </text>
        <box onMouseUp={() => store.set({ peek: null })}>
          <text fg={theme.accent2}>[× close]</text>
        </box>
      </box>
      <scrollbox flexGrow={1} paddingLeft={1} paddingRight={1}>
        {body}
      </scrollbox>
    </box>
  );
}
