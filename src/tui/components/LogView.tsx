import type { ScrollBoxRenderable, SyntaxStyle } from '@opentui/core';
import { useTerminalDimensions } from '@opentui/react';
import React, { type RefObject } from 'react';
import type { Connection } from '../../commands/config-command.ts';
import { type LogItem, type TuiStore, useTui } from '../store.ts';
import { SIDEBAR_MIN_COLUMNS, SIDEBAR_WIDTH, theme } from '../theme.ts';
import { Connections } from './Connections.tsx';

const MULTILINE_LIMIT = 60;

const ROWS: Record<string, { icon: string; fg: string; indent: number }> = {
  info: { icon: '◉', fg: theme.text, indent: 0 },
  success: { icon: '✓', fg: theme.success, indent: 0 },
  error: { icon: '✗', fg: theme.error, indent: 0 },
  warning: { icon: '!', fg: theme.warning, indent: 0 },
  input: { icon: '', fg: theme.input, indent: 0 },
  step: { icon: '', fg: theme.info, indent: 3 },
  substep: { icon: '›', fg: theme.dim, indent: 2 },
  operation: { icon: '·', fg: theme.muted, indent: 2 },
  debug: { icon: '*', fg: theme.muted, indent: 0 },
  'outcome-passed': { icon: '✓', fg: theme.success, indent: 2 },
  'outcome-failed': { icon: '✗', fg: theme.error, indent: 2 },
};

export function LogView({ store, syntaxStyle, scrollRef }: { store: TuiStore; syntaxStyle: SyntaxStyle; scrollRef: RefObject<ScrollBoxRenderable | null> }) {
  const logs = useTui(store, (state) => state.logs);
  const connections = useTui(store, (state) => state.connections);
  const sidebar = useTui(store, (state) => state.sidebar);
  const terminal = useTerminalDimensions();
  const width = terminal.width - 6;
  let welcomeConnections = connections;
  if (sidebar && terminal.width >= SIDEBAR_MIN_COLUMNS) welcomeConnections = [];
  return (
    <scrollbox ref={scrollRef} stickyScroll stickyStart="bottom" viewportCulling flexGrow={1} paddingLeft={1} paddingRight={1} scrollbarOptions={{ trackOptions: { foregroundColor: theme.muted, backgroundColor: theme.bg } }}>
      <Welcome connections={welcomeConnections} width={width} />
      {logs.map((item) => (
        <LogRow key={item.id} item={item} syntaxStyle={syntaxStyle} />
      ))}
    </scrollbox>
  );
}

const LogRow = React.memo(function LogRow({ item, syntaxStyle }: { item: LogItem; syntaxStyle: SyntaxStyle }) {
  if (item.type === 'html' || item.type === 'data') return null;
  if (item.type === 'multiline' || item.type === 'details') return <MarkdownBlock item={item} syntaxStyle={syntaxStyle} />;
  if (item.type === 'outcomes') return <OutcomesBlock item={item} />;

  const row = ROWS[item.type] || ROWS.info;
  let marginTop = 0;
  let marginBottom = 0;
  if (item.type === 'input') marginTop = 1;
  if (item.emphasize) {
    marginTop = 1;
    marginBottom = 1;
  }
  return (
    <box flexDirection="row" paddingLeft={row.indent} marginTop={marginTop} marginBottom={marginBottom} flexShrink={0}>
      {row.icon && (
        <text fg={row.fg} width={2} flexShrink={0}>
          {row.icon}
        </text>
      )}
      <box flexDirection="column" flexGrow={1}>
        {item.collapsed > 0 && <text fg={theme.muted}>{`… ${item.collapsed} earlier lines`}</text>}
        <text fg={row.fg} wrapMode="word" selectable>
          {item.content}
        </text>
      </box>
    </box>
  );
});

const STARTERS: [string, string][] = [
  ['/research', 'describe the current page and its UI'],
  ['/plan [focus]', 'propose test scenarios for this page'],
  ['/test', 'run the next planned test · /test * runs all'],
  ['/explore', 'plan and run tests on its own'],
  ['/navigate <page>', 'move to another page by intent'],
  ['I.click(...)', 'run a CodeceptJS step directly'],
];

function Welcome({ connections, width }: { connections: Connection[]; width: number }) {
  return (
    <box flexDirection="column" border borderStyle="rounded" borderColor={theme.border} paddingLeft={1} paddingRight={1} marginTop={1} marginBottom={1} flexShrink={0}>
      <text>
        <span fg={theme.accent}>Explorbot</span>
        <span fg={theme.dim}> · autonomous exploratory testing. Plain words go to Captain, who picks the commands for you.</span>
      </text>
      <box flexDirection="row" marginTop={1}>
        <box flexDirection="column" width={66} flexShrink={0}>
          <text fg={theme.muted}>START WITH</text>
          {STARTERS.map(([command, description]) => (
            <text key={command}>
              <span fg={theme.accent2}>{command.padEnd(18)}</span>
              <span fg={theme.dim}>{description}</span>
            </text>
          ))}
        </box>
        {connections.length > 0 && (
          <box flexDirection="column" flexGrow={1}>
            <text fg={theme.muted}>CONNECTED</text>
            <Connections connections={connections} nameWidth={13} width={Math.max(30, width - 72)} />
          </box>
        )}
      </box>
    </box>
  );
}

function OutcomesBlock({ item }: { item: LogItem }) {
  const [title, ...outcomes] = item.content.split('\n');
  return (
    <box flexDirection="column" border={['left']} borderColor={theme.accent} paddingLeft={1} marginTop={1} marginBottom={1} flexShrink={0}>
      <text fg={theme.accent} wrapMode="word">
        {title}
      </text>
      {outcomes.map((outcome, index) => (
        <text key={index} fg={theme.text} wrapMode="word">
          {`○ ${outcome}`}
        </text>
      ))}
    </box>
  );
}

function MarkdownBlock({ item, syntaxStyle }: { item: LogItem; syntaxStyle: SyntaxStyle }) {
  const lines = item.content.split('\n');
  const limit = item.maxLines || MULTILINE_LIMIT;
  let content = item.content;
  let hidden = 0;
  if (item.type === 'multiline' && lines.length > limit) {
    content = lines.slice(0, limit).join('\n');
    hidden = lines.length - limit;
  }
  return (
    <box border={['left']} borderColor={theme.border} paddingLeft={1} marginTop={1} marginBottom={1} flexDirection="column" flexShrink={0}>
      <markdown content={content} syntaxStyle={syntaxStyle} conceal />
      {hidden > 0 && <text fg={theme.muted}>{`… ${hidden} more lines (open it with ctrl+r)`}</text>}
    </box>
  );
}
