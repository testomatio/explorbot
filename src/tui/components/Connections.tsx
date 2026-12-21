import React from 'react';
import type { Connection } from '../../commands/config-command.ts';
import { truncate } from '../../utils/strings.ts';
import { theme } from '../theme.ts';

export function Connections({ connections, width, nameWidth = 16 }: { connections: Connection[]; width?: number; nameWidth?: number }) {
  return (
    <box flexDirection="column" flexShrink={0}>
      {connections.map((connection) => {
        let icon = '○';
        let fg = theme.muted;
        let detailFg = theme.muted;
        let nameFg = theme.dim;
        if (connection.on) {
          icon = '●';
          fg = theme.success;
          detailFg = theme.dim;
          nameFg = theme.text;
        }
        let detail = connection.detail;
        if (width) detail = truncate(detail, Math.max(4, width - nameWidth - 2));
        return (
          <text key={connection.name} wrapMode="none">
            <span fg={fg}>{`${icon} `}</span>
            <span fg={nameFg}>{connection.name.padEnd(nameWidth)}</span>
            <span fg={detailFg}>{detail}</span>
          </text>
        );
      })}
    </box>
  );
}
