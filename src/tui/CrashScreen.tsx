import { inspect } from 'node:util';
import React from 'react';
import { theme } from './theme.ts';
import type { TuiTrace } from './trace.ts';

export class CrashScreen extends React.Component<{ trace: TuiTrace; children: React.ReactNode }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    this.props.trace.event('render-crash-stack', `${crashText(error)}\n${info.componentStack || ''}`);
  }

  render() {
    if (!this.state.error) return this.props.children;
    this.props.trace.event('render-crash', crashText(this.state.error));
    return (
      <box flexDirection="column" padding={2} backgroundColor={theme.bg} width="100%" height="100%">
        <text fg={theme.error}>The screen crashed while drawing. The session keeps running in the background.</text>
        <text fg={theme.dim}>{`Press ctrl+c twice to quit. Details are in ${this.props.trace.file}`}</text>
        <text fg={theme.text} marginTop={1} wrapMode="word">
          {crashText(this.state.error)}
        </text>
      </box>
    );
  }
}

function crashText(error: unknown): string {
  if (error instanceof Error) return error.stack || error.message;
  return inspect(error, { depth: 4 });
}
