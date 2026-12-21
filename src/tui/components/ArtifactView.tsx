import type { SyntaxStyle } from '@opentui/core';
import React from 'react';
import { mdq } from '../../utils/markdown-query.ts';
import { theme } from '../theme.ts';

export function ArtifactView({ kind, content, path, syntaxStyle }: { kind: string; content: string; path: string; syntaxStyle: SyntaxStyle }) {
  if (kind === 'tests') {
    return (
      <box flexDirection="column">
        <text fg={theme.muted}>{path}</text>
        <code content={content} filetype="javascript" syntaxStyle={syntaxStyle} />
      </box>
    );
  }
  return (
    <box flexDirection="column">
      <text fg={theme.muted}>{path}</text>
      <markdown content={mdq(content).comment().remove().toString()} syntaxStyle={syntaxStyle} conceal />
    </box>
  );
}
