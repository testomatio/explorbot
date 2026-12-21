import { describe, expect, it } from 'bun:test';
import { type LogItem, TuiStore, mergeLogs } from '../../../src/tui/store.ts';

const item = (id: number, type: string, content: string, timestamp = 1000): LogItem => ({ id, type, content, timestamp, collapsed: 0 });

describe('mergeLogs', () => {
  it('drops an identical entry repeated within the merge window', () => {
    const result = mergeLogs([item(1, 'info', 'Researching')], [item(2, 'info', 'Researching', 1200)]);
    expect(result).toHaveLength(1);
  });

  it('keeps an identical entry that arrives later', () => {
    const result = mergeLogs([item(1, 'info', 'Researching')], [item(2, 'info', 'Researching', 5000)]);
    expect(result).toHaveLength(2);
  });

  it('folds a burst of steps into one entry and counts the hidden ones', () => {
    const steps = Array.from({ length: 12 }, (_, index) => item(index + 1, 'step', `I.click("${index}")`, 1000 + index * 10));
    const result = mergeLogs([], steps);
    expect(result).toHaveLength(1);
    expect(result[0].content.split('\n')).toHaveLength(8);
    expect(result[0].collapsed).toBe(4);
    expect(result[0].content).toContain('I.click("11")');
  });

  it('does not fold different kinds together', () => {
    const result = mergeLogs([], [item(1, 'step', 'I.click("a")'), item(2, 'info', 'done', 1010)]);
    expect(result).toHaveLength(2);
  });
});

describe('TuiStore', () => {
  it('notifies subscribers and strips ansi from log content', () => {
    const store = new TuiStore();
    let calls = 0;
    store.subscribe(() => calls++);
    store.appendLogs([{ type: 'info', content: '\x1b[31mred\x1b[39m', timestamp: new Date() }]);
    expect(calls).toBe(1);
    expect(store.get().logs[0].content).toBe('red');
  });
});
