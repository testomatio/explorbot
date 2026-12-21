import type { InputRenderable, KeyEvent } from '@opentui/core';
import { useKeyboard, useTerminalDimensions } from '@opentui/react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useKeepFocus } from '../components/hooks.ts';
import { theme, windowStart } from '../theme.ts';

const KEY_NAMES = ['enter', 'esc', 'tab', 'space', 'up/down', '↑↓', 'pgup/pgdn', 'f1', 'del', 'backspace'];

export function Dialog({ title, footer, width = 110, height = 32, children }: { title: string; footer?: string; width?: number; height?: number; children: React.ReactNode }) {
  const terminal = useTerminalDimensions();
  const dialogWidth = Math.max(40, Math.min(width, terminal.width - 4));
  const dialogHeight = Math.max(10, Math.min(height, terminal.height - 2));
  return (
    <box
      position="absolute"
      left={Math.floor((terminal.width - dialogWidth) / 2)}
      top={Math.floor((terminal.height - dialogHeight) / 2)}
      width={dialogWidth}
      height={dialogHeight}
      zIndex={20}
      border
      borderStyle="rounded"
      borderColor={theme.accent}
      backgroundColor={theme.panel}
      title={` ${title} `}
      titleColor={theme.accent}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexGrow={1} flexDirection="column">
        {children}
      </box>
      <text wrapMode="none" marginTop={1}>
        {(footer || 'esc close').split(' · ').map((part, index) => {
          const [first, ...rest] = part.split(' ');
          let keyColor = theme.dim;
          if (isKeyName(first)) keyColor = theme.accent;
          let separator = '';
          if (index > 0) separator = '   ';
          return (
            <span key={part} fg={theme.dim}>
              {separator}
              <span fg={keyColor}>{first}</span>
              {rest.length > 0 && ` ${rest.join(' ')}`}
            </span>
          );
        })}
      </text>
    </box>
  );
}

export function FilterList({ items, rows, placeholder, onSubmit, onSubmitText, onHighlight, onKey, emptyText }: FilterListProps) {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(0);
  const filtered = useMemo(() => filterItems(items, filter), [items, filter]);
  const current = filtered[Math.min(selected, filtered.length - 1)];

  const highlightRef = useRef(onHighlight);
  highlightRef.current = onHighlight;

  useEffect(() => {
    highlightRef.current?.(current);
  }, [current]);

  const move = (delta: number) => {
    if (filtered.length === 0) return;
    setSelected(Math.max(0, Math.min(filtered.length - 1, selected + delta)));
  };

  useKeyboard((key) => {
    if (onKey?.(key, current)) {
      key.preventDefault();
      return;
    }
    if (key.name === 'up') move(-1);
    if (key.name === 'down') move(1);
    if (key.name === 'return' && current) onSubmit(current);
    if (key.name === 'return' && !current && filter) onSubmitText?.(filter);
    if (['up', 'down', 'return'].includes(key.name)) key.preventDefault();
  });

  const start = windowStart(selected, filtered.length, rows);
  const visible = filtered.slice(start, start + rows);

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="row" height={1} flexShrink={0} marginBottom={1}>
        <text fg={theme.accent}>{'⌕ '}</text>
        <TextField
          placeholder={placeholder || 'type to filter'}
          onInput={(value: string) => {
            setFilter(value);
            setSelected(0);
          }}
        />
        <text fg={theme.muted}>{`${filtered.length}/${items.length}`}</text>
      </box>
      {filtered.length === 0 && <text fg={theme.dim}>{emptyText || 'nothing here'}</text>}
      {visible.map((item) => {
        let bg = theme.panel;
        if (item === current) bg = theme.selection;
        return (
          <box key={item.key} flexDirection="row" backgroundColor={bg} flexShrink={0}>
            <text fg={item.color || theme.text} wrapMode="none" width={item.labelWidth || '50%'} flexShrink={0}>
              {item.label}
            </text>
            <text fg={theme.dim} wrapMode="none" flexGrow={1} paddingLeft={1}>
              {item.detail || ''}
            </text>
          </box>
        );
      })}
    </box>
  );
}

export function TextField({ placeholder, suggestion, onInput, onSubmit }: { placeholder: string; suggestion?: boolean; onInput?: (value: string) => void; onSubmit?: (value: string) => void }) {
  const inputRef = useRef<InputRenderable>(null);
  useKeepFocus(inputRef);
  useKeyboard((key) => {
    const input = inputRef.current;
    if (!suggestion || !input || input.value) return;
    if (key.name !== 'tab' && key.name !== 'right') return;
    key.preventDefault();
    input.value = placeholder;
    input.cursorOffset = placeholder.length;
    onInput?.(placeholder);
  });
  return <input ref={inputRef} focused flexGrow={1} placeholder={placeholder} backgroundColor={theme.panel} focusedBackgroundColor={theme.panel} textColor={theme.text} focusedTextColor={theme.text} onInput={onInput} onSubmit={onSubmit} />;
}

function isKeyName(word: string): boolean {
  if (word.startsWith('ctrl+') || word.startsWith('shift+')) return true;
  return KEY_NAMES.includes(word);
}

function filterItems(items: ListItem[], filter: string): ListItem[] {
  const words = filter.toLowerCase().split(' ').filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((item) => {
    const haystack = `${item.label} ${item.detail || ''}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export interface ListItem {
  key: string;
  label: string;
  detail?: string;
  color?: string;
  labelWidth?: number | `${number}%`;
  value?: unknown;
}

interface FilterListProps {
  items: ListItem[];
  rows: number;
  placeholder?: string;
  emptyText?: string;
  onSubmit: (item: ListItem) => void;
  onSubmitText?: (text: string) => void;
  onHighlight?: (item: ListItem | undefined) => void;
  onKey?: (key: KeyEvent, item: ListItem | undefined) => boolean;
}
