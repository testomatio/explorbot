import React, { useMemo } from 'react';
import { useTui } from '../store.ts';
import { theme } from '../theme.ts';
import { Dialog, FilterList, type ListItem } from './Dialog.tsx';
import type { OverlayProps } from './index.tsx';

export function ModelPicker({ bridge, close, run, notify }: OverlayProps) {
  const models = useTui(bridge.store, (state) => state.models);
  const items = useMemo<ListItem[]>(
    () =>
      bridge.providers().map((choice) => {
        const roles = [choice.models.model, choice.models.agenticModel, choice.models.visionModel].filter(Boolean);
        let color = theme.muted;
        let status = `needs ${choice.envKey}`;
        if (choice.hasKey) {
          color = theme.success;
          status = 'ready';
        }
        if (!choice.bundled) status = 'not bundled';
        return { key: choice.provider, label: `${choice.provider}`, detail: `${status.padEnd(28)} ${[...new Set(roles)].join(' · ')}`, color, labelWidth: 14 as const, value: choice };
      }),
    [bridge]
  );

  const choose = (item: ListItem) => {
    const choice = item.value as ReturnType<typeof bridge.providers>[number];
    if (!choice.hasKey) {
      notify(`export ${choice.envKey}=<key> first · ${choice.keyUrl || ''}`);
      return;
    }
    close();
    run(`/model ${choice.provider}`);
  };

  const chooseText = (text: string) => {
    if (!text.includes('/')) return;
    close();
    run(`/model ${text.trim()}`);
  };

  return (
    <Dialog title="Switch model" footer="enter switch · type provider/model-id for any model · models set per agent in the config keep precedence" width={110} height={24}>
      <box flexDirection="column" marginBottom={1} flexShrink={0}>
        {Object.entries(models).map(([role, model]) => (
          <text key={role}>
            <span fg={theme.muted}>{role.padEnd(16)}</span>
            <span fg={theme.text}>{model}</span>
          </text>
        ))}
      </box>
      <FilterList items={items} rows={12} placeholder="provider, or provider/model-id" onSubmit={choose} onSubmitText={chooseText} emptyText="press enter to use the typed provider/model-id" />
    </Dialog>
  );
}
