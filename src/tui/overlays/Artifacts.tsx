import { useKeyboard, useRenderer } from '@opentui/react';
import React, { useMemo, useRef, useState } from 'react';
import type { ScrollBoxRenderable } from '@opentui/core';
import { ARTIFACT_KINDS, type ArtifactEntry, type ArtifactKind } from '../../artifact-index.ts';
import { ArtifactView } from '../components/ArtifactView.tsx';
import { theme } from '../theme.ts';
import { Dialog, FilterList, type ListItem } from './Dialog.tsx';
import type { OverlayProps } from './index.tsx';

const ACTIONS: Record<ArtifactKind, { enter?: (entry: ArtifactEntry) => string; run?: (entry: ArtifactEntry) => string; hint: string }> = {
  plans: { enter: (entry) => `/plan:load ${entry.name}`, run: (entry) => `/test ${entry.name}`, hint: 'enter load into session · ctrl+r load and run all' },
  tests: { enter: (entry) => `/runs ${entry.path}`, run: (entry) => `/rerun ${entry.path}`, hint: 'enter list steps · ctrl+r rerun with AI healing' },
  reports: { hint: 'session analyst reports' },
  research: { hint: 'cached research of visited pages' },
  knowledge: { hint: 'add with /learn <fact> on the current page' },
  experience: { hint: 'compact with /compact' },
};

export function Artifacts({ bridge, close, run, syntaxStyle, initialKind, notify }: OverlayProps & { initialKind?: string }) {
  const renderer = useRenderer();
  const [kind, setKind] = useState<ArtifactKind>(normalizeKind(initialKind));
  const [preview, setPreview] = useState<{ entry: ArtifactEntry; content: string } | null>(null);
  const previewRef = useRef<ScrollBoxRenderable>(null);
  const items = useMemo<ListItem[]>(
    () =>
      bridge.listArtifacts(kind).map((entry) => ({
        key: entry.path,
        label: entry.title,
        detail: `${timeAgo(entry.modifiedAt)} · ${entry.detail}`,
        labelWidth: '55%' as const,
        value: entry,
      })),
    [bridge, kind]
  );

  const highlight = (item: ListItem | undefined) => {
    if (!item) {
      setPreview(null);
      return;
    }
    const entry = item.value as ArtifactEntry;
    setPreview({ entry, content: bridge.readArtifact(entry) });
    previewRef.current?.scrollTo(0);
  };

  const shift = (delta: number) => {
    const index = ARTIFACT_KINDS.indexOf(kind);
    setKind(ARTIFACT_KINDS[(index + delta + ARTIFACT_KINDS.length) % ARTIFACT_KINDS.length]);
  };

  const action = ACTIONS[kind];

  const onKey = (key: { name: string; ctrl: boolean; shift: boolean }, item: ListItem | undefined) => {
    if (key.name === 'tab') {
      let delta = 1;
      if (key.shift) delta = -1;
      shift(delta);
      return true;
    }
    if (key.name === 'pageup' || key.name === 'pagedown') {
      let step = 12;
      if (key.name === 'pageup') step = -12;
      previewRef.current?.scrollBy(step);
      return true;
    }
    if (!item) return false;
    const entry = item.value as ArtifactEntry;
    if (key.ctrl && key.name === 'y') {
      renderer.copyToClipboardOSC52(entry.path);
      notify(`copied ${entry.path}`);
      return true;
    }
    if (key.ctrl && key.name === 'r' && action.run) {
      close();
      run(action.run(entry));
      return true;
    }
    return false;
  };

  const submit = (item: ListItem) => {
    if (!action.enter) return;
    close();
    run(action.enter(item.value as ArtifactEntry));
  };

  return (
    <Dialog title="Artifacts" footer={`tab switch kind · ${action.hint} · pgup/pgdn scroll preview · ctrl+y copy path`} width={160} height={44}>
      <box flexDirection="row" height={1} flexShrink={0} marginBottom={1}>
        {ARTIFACT_KINDS.map((candidate) => {
          let fg = theme.dim;
          let bg = theme.panel;
          if (candidate === kind) {
            fg = theme.bg;
            bg = theme.accent;
          }
          return (
            <text key={candidate} fg={fg} bg={bg}>
              {` ${candidate} `}
            </text>
          );
        })}
      </box>
      <box flexDirection="row" flexGrow={1}>
        <box width="42%" flexShrink={0} paddingRight={1}>
          <FilterList key={kind} items={items} rows={32} onSubmit={submit} onHighlight={highlight} onKey={onKey} emptyText={`no ${kind} yet`} />
        </box>
        <scrollbox ref={previewRef} flexGrow={1} border={['left']} borderColor={theme.border} paddingLeft={1}>
          {preview && <ArtifactView kind={kind} content={preview.content} syntaxStyle={syntaxStyle} path={preview.entry.path} />}
        </scrollbox>
      </box>
    </Dialog>
  );
}

function normalizeKind(kind?: string): ArtifactKind {
  if (kind && ARTIFACT_KINDS.includes(kind as ArtifactKind)) return kind as ArtifactKind;
  return 'plans';
}

function timeAgo(timestamp: number): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
