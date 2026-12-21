import type { SyntaxStyle } from '@opentui/core';
import React from 'react';
import type { SessionBridge } from '../bridge.ts';
import { type Overlay, useTui } from '../store.ts';
import { Artifacts } from './Artifacts.tsx';
import { Help, SessionStats } from './Info.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { Palette } from './Palette.tsx';
import { PlanOverlay } from './PlanOverlay.tsx';

export function OverlayHost(props: Omit<OverlayProps, 'close' | 'open'>) {
  const overlay = useTui(props.bridge.store, (state) => state.overlay);
  if (!overlay) return null;
  const store = props.bridge.store;
  const full: OverlayProps = { ...props, close: () => store.set({ overlay: null }), open: (next) => store.set({ overlay: next }) };
  if (overlay.type === 'palette') return <Palette {...full} />;
  if (overlay.type === 'models') return <ModelPicker {...full} />;
  if (overlay.type === 'plan') return <PlanOverlay {...full} />;
  if (overlay.type === 'help') return <Help {...full} />;
  if (overlay.type === 'session') return <SessionStats {...full} />;
  return <Artifacts key={overlay.kind} {...full} initialKind={overlay.kind} />;
}

export interface OverlayProps {
  bridge: SessionBridge;
  syntaxStyle: SyntaxStyle;
  close: () => void;
  open: (overlay: Overlay) => void;
  run: (command: string) => void;
  insert: (text: string) => void;
  act: (action: string) => void;
  notify: (message: string) => void;
}
