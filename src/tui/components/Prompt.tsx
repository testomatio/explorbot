import type { KeyEvent, TextareaRenderable } from '@opentui/core';
import { useKeyboard } from '@opentui/react';
import React, { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { SessionBridge } from '../bridge.ts';
import { useTui } from '../store.ts';
import { useKeepFocus } from './hooks.ts';
import { PHASES, theme } from '../theme.ts';

const MAX_SUGGESTIONS = 8;
const MAX_INPUT_LINES = 8;

const PLACEHOLDERS: Record<string, string> = {
  idle: 'Type /command, I.action() or ask Captain in plain words…',
  running: 'Type the next instruction to queue it · esc interrupts the agent',
  asking: 'Answer the agent, or give a new instruction…',
  stopping: 'Stopping…',
};

export const Prompt = forwardRef<PromptHandle, { bridge: SessionBridge; active: boolean }>(function Prompt({ bridge, active }, ref) {
  const store = bridge.store;
  const phase = useTui(store, (state) => state.phase);
  const ask = useTui(store, (state) => state.ask);
  const queue = useTui(store, (state) => state.queue);
  const inputRef = useRef<TextareaRenderable>(null);
  const [text, setText] = useState('');
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const historyIndex = useRef(-1);
  useKeepFocus(inputRef, active);

  const completion = useMemo(() => bridge.autocomplete(text, text.length), [bridge, text]);
  const suggestions = useMemo(() => {
    if (dismissed || !completion.visible) return [];
    return completion.suggestions.slice(0, MAX_SUGGESTIONS);
  }, [completion, dismissed]);

  const setValue = (value: string) => {
    const input = inputRef.current;
    if (input) {
      input.setText(value);
      input.gotoBufferEnd();
    }
    setText(value);
    setSelected(0);
    setDismissed(false);
  };

  useImperativeHandle(ref, () => ({ hasText: () => text.length > 0, clear: () => setValue(''), insert: (value: string) => setValue(value) }));

  const accept = () => {
    const suggestion = suggestions[selected];
    if (!suggestion) return;
    setValue(`${text.slice(0, completion.replaceFrom)}${suggestion.value}${text.slice(completion.replaceTo)}`);
  };

  const shouldAcceptOnEnter = () => {
    const suggestion = suggestions[selected];
    if (!suggestion || completion.completesArgument) return false;
    return suggestion.value.trim() !== text.trim();
  };

  const browseHistory = (direction: number) => {
    const history = bridge.historyEntries();
    if (direction < 0 && !text && queue.length > 0 && historyIndex.current === -1) {
      setValue(bridge.dequeue() || '');
      return;
    }
    let next = historyIndex.current;
    if (next === -1) next = history.length;
    next = Math.max(0, Math.min(history.length, next + direction));
    historyIndex.current = next;
    if (next === history.length) {
      historyIndex.current = -1;
      setValue('');
      return;
    }
    setValue(history[next] || '');
  };

  const movesWithinText = (name: string) => {
    if (suggestions.length > 0) return false;
    const input = inputRef.current;
    if (!input || input.virtualLineCount < 2) return false;
    const row = input.visualCursor.visualRow;
    if (name === 'up') return row > 0;
    if (name === 'down') return row < input.virtualLineCount - 1;
    return false;
  };

  const submit = () => {
    const value = text;
    historyIndex.current = -1;
    setValue('');
    bridge.submit(value);
  };

  const handlers: Record<string, (key: KeyEvent) => void> = {
    tab: () => accept(),
    up: () => {
      if (suggestions.length > 0) {
        setSelected((selected - 1 + suggestions.length) % suggestions.length);
        return;
      }
      browseHistory(-1);
    },
    down: () => {
      if (suggestions.length > 0) {
        setSelected((selected + 1) % suggestions.length);
        return;
      }
      browseHistory(1);
    },
    return: () => {
      if (shouldAcceptOnEnter()) {
        accept();
        return;
      }
      submit();
    },
    escape: () => {
      if (suggestions.length > 0) {
        setDismissed(true);
        return;
      }
      if (store.get().peek) {
        store.set({ peek: null });
        return;
      }
      if (phase !== 'idle') {
        bridge.interrupt();
        return;
      }
      setValue('');
    },
  };

  useKeyboard((key) => {
    if (!active) return;
    if (key.ctrl || key.meta || key.shift) return;
    const handler = handlers[key.name];
    if (!handler) return;
    if (movesWithinText(key.name)) return;
    key.preventDefault();
    handler(key);
  });

  const info = PHASES[phase];
  let borderColor = theme.border;
  if (active) borderColor = info.color;

  return (
    <box flexDirection="column" flexShrink={0}>
      {ask && (
        <box border={['left']} borderColor={theme.warning} paddingLeft={1} marginTop={1} flexDirection="column">
          <text fg={theme.warning} wrapMode="word">{`? ${ask}`}</text>
          <text fg={theme.dim}>enter answer · esc stop this test · ctrl+s skip test · ctrl+c stop the run</text>
        </box>
      )}
      <box border borderStyle="rounded" borderColor={borderColor} flexDirection="row" paddingLeft={1} paddingRight={1} flexShrink={0}>
        <text fg={info.color}>{'› '}</text>
        <textarea
          ref={inputRef}
          focused={active}
          flexGrow={1}
          maxHeight={MAX_INPUT_LINES}
          wrapMode="word"
          placeholder={PLACEHOLDERS[phase]}
          backgroundColor={theme.bg}
          focusedBackgroundColor={theme.bg}
          textColor={theme.text}
          focusedTextColor={theme.text}
          onContentChange={() => {
            setText(inputRef.current?.plainText || '');
            setSelected(0);
            setDismissed(false);
          }}
        />
        {queue.length > 0 && <text fg={theme.warning}>{` ⏵ ${queue.length} queued`}</text>}
      </box>
      {completion.argumentHint && !completion.visible && (
        <text fg={theme.muted} paddingLeft={4}>
          {completion.argumentHint}
        </text>
      )}
      {suggestions.length > 0 && (
        <box flexDirection="column" paddingLeft={2} flexShrink={0}>
          {suggestions.map((suggestion, index) => {
            let bg = theme.bg;
            if (index === selected) bg = theme.selection;
            return (
              <box key={suggestion.value} flexDirection="row" backgroundColor={bg}>
                <text fg={theme.accent} width={28} flexShrink={0} wrapMode="none">
                  {suggestion.display}
                </text>
                <text fg={theme.dim} wrapMode="none" flexGrow={1}>
                  {suggestion.description}
                </text>
              </box>
            );
          })}
        </box>
      )}
    </box>
  );
});

export interface PromptHandle {
  hasText(): boolean;
  clear(): void;
  insert(value: string): void;
}
