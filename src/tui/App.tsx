import type { ScrollBoxRenderable } from '@opentui/core';
import { useKeyboard, useRenderer, useSelectionHandler, useTerminalDimensions } from '@opentui/react';
import React, { useMemo, useRef } from 'react';
import { Stats } from '../stats.ts';
import type { SessionBridge } from './bridge.ts';
import { Header, StatusBar } from './components/Bars.tsx';
import { LogView } from './components/LogView.tsx';
import { Prompt, type PromptHandle } from './components/Prompt.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { OverlayHost } from './overlays/index.tsx';
import { PeekPanel } from './components/PeekPanel.tsx';
import { type Overlay, useTui } from './store.ts';
import { SIDEBAR_MIN_COLUMNS, SIDEBAR_WIDTH, createSyntaxStyle, theme } from './theme.ts';

const DOUBLE_PRESS_MS = 2000;
const NOTICE_MS = 3000;
const SCROLL_STEP = 15;

export function App({ bridge }: { bridge: SessionBridge }) {
  const store = bridge.store;
  const renderer = useRenderer();
  const terminal = useTerminalDimensions();
  const syntaxStyle = useMemo(() => createSyntaxStyle(renderer.nativeScene), [renderer]);
  const overlay = useTui(store, (state) => state.overlay);
  const sidebar = useTui(store, (state) => state.sidebar);
  const promptRef = useRef<PromptHandle>(null);
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const lastCtrlC = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = (notice: string) => {
    store.set({ notice });
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => store.set({ notice: null }), NOTICE_MS);
  };

  const open = (next: Overlay) => store.set({ overlay: next });

  const act = (action: string) => {
    if (action === 'sidebar') store.set({ sidebar: !store.get().sidebar });
    if (action === 'clear') store.clearLogs();
    if (action === 'exit') bridge.submit('/exit');
  };

  const onCtrlC = () => {
    const now = Date.now();
    const repeated = now - lastCtrlC.current < DOUBLE_PRESS_MS;
    lastCtrlC.current = now;
    const { phase } = store.get();
    if (store.get().overlay) {
      store.set({ overlay: null });
      return;
    }
    if (phase === 'running' || phase === 'asking') {
      bridge.stop();
      notify('Stopping the run · press ctrl+c again to quit');
      return;
    }
    if (promptRef.current?.hasText()) {
      promptRef.current.clear();
      return;
    }
    if (repeated) {
      bridge.submit('/exit');
      return;
    }
    notify('Press ctrl+c again to quit');
  };

  const ctrlKeys: Record<string, () => void> = {
    p: () => open({ type: 'palette' }),
    o: () => open({ type: 'models' }),
    e: () => open({ type: 'plan' }),
    r: () => open({ type: 'artifacts' }),
    b: () => act('sidebar'),
    l: () => act('clear'),
    s: () => bridge.control('skip'),
  };

  useKeyboard((key) => {
    if (key.ctrl && key.name === 'c') {
      key.preventDefault();
      onCtrlC();
      return;
    }
    if (overlay) {
      if (key.name !== 'escape') return;
      key.preventDefault();
      store.set({ overlay: null });
      return;
    }
    if (key.name === 'f1') {
      open({ type: 'help' });
      return;
    }
    if (key.name === 'pageup' || key.name === 'pagedown') {
      let step = SCROLL_STEP;
      if (key.name === 'pageup') step = -SCROLL_STEP;
      scrollRef.current?.scrollBy(step);
      return;
    }
    if (!key.ctrl) return;
    const action = ctrlKeys[key.name];
    if (!action) return;
    key.preventDefault();
    action();
  });

  useSelectionHandler((selection) => {
    const text = selection.getSelectedText();
    if (text) renderer.copyToClipboardOSC52(text);
  });

  const showSidebar = sidebar && terminal.width >= SIDEBAR_MIN_COLUMNS;

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
      <Header store={store} session={Stats.sessionName} />
      <box flexDirection="row" flexGrow={1}>
        <box flexDirection="column" flexGrow={1}>
          <LogView store={store} syntaxStyle={syntaxStyle} scrollRef={scrollRef} />
          <PeekPanel bridge={bridge} syntaxStyle={syntaxStyle} />
          <Prompt ref={promptRef} bridge={bridge} active={!overlay} />
        </box>
        {showSidebar && <Sidebar store={store} width={SIDEBAR_WIDTH} />}
      </box>
      <StatusBar store={store} />
      <OverlayHost bridge={bridge} syntaxStyle={syntaxStyle} run={(command) => bridge.submit(command)} insert={(text) => promptRef.current?.insert(text)} act={act} notify={notify} />
    </box>
  );
}
