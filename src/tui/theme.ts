import { RGBA, SyntaxStyle } from '@opentui/core';

export const theme = {
  bg: '#0d1017',
  panel: '#151a24',
  panelAlt: '#1b2130',
  border: '#2a3142',
  text: '#c8d0e8',
  dim: '#6c7591',
  muted: '#454d66',
  accent: '#7aa2f7',
  accent2: '#bb9af7',
  success: '#9ece6a',
  error: '#f7768e',
  warning: '#e0af68',
  info: '#7dcfff',
  input: '#ff9e64',
  selection: '#283457',
};

export const PHASES: Record<string, { label: string; color: string; hints: string }> = {
  idle: { label: ' READY ', color: theme.success, hints: 'ctrl+p commands · ctrl+r artifacts · ctrl+e plan · ctrl+o model · ctrl+b sidebar · f1 help' },
  running: { label: ' RUNNING ', color: theme.accent, hints: 'esc interrupt · ctrl+s skip test · ctrl+c stop run · enter queues next' },
  asking: { label: ' INPUT ', color: theme.warning, hints: 'enter answer · esc stop test · ctrl+s skip test · ctrl+c stop run' },
  stopping: { label: ' STOPPING ', color: theme.error, hints: 'finishing the running step · ctrl+c again to quit' },
};

export const TEST_ICONS: Record<string, { icon: string; color: string }> = {
  passed: { icon: '✓', color: theme.success },
  failed: { icon: '✗', color: theme.error },
  skipped: { icon: '⊘', color: theme.warning },
  in_progress: { icon: '▶', color: theme.accent },
  pending: { icon: '○', color: theme.dim },
  disabled: { icon: '·', color: theme.muted },
};

export const SIDEBAR_WIDTH = 44;
export const SIDEBAR_MIN_COLUMNS = 100;

const SAIL = '⛵';
const SAIL_WIDTH = 5;
const WAVES = ['~', '≈'];

export const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export function sailFrame(tick: number): string {
  const lane = SAIL_WIDTH - 2;
  const span = lane * 2;
  let position = tick % span;
  if (position >= lane) position = span - position;
  const waves = Array.from({ length: SAIL_WIDTH }, (_, index) => WAVES[(index + tick) % WAVES.length]);
  return waves.slice(0, position).join('') + SAIL + waves.slice(position + 2).join('');
}

export function testIcon(test: { status: string; result: string | null; enabled: boolean }) {
  if (!test.enabled) return TEST_ICONS.disabled;
  if (test.result) return TEST_ICONS[test.result] || TEST_ICONS.pending;
  return TEST_ICONS[test.status] || TEST_ICONS.pending;
}

export function outcomeIcon(status: string | null) {
  if (!status) return TEST_ICONS.pending;
  return TEST_ICONS[status] || TEST_ICONS.pending;
}

export function windowStart(selected: number, total: number, rows: number): number {
  return Math.max(0, Math.min(selected - Math.floor(rows / 2), total - rows));
}

export function createSyntaxStyle(owner: any): SyntaxStyle {
  const color = (hex: string) => RGBA.fromHex(hex);
  return SyntaxStyle.fromStyles(
    {
      default: { fg: color(theme.text) },
      'markup.heading': { fg: color(theme.accent), bold: true },
      'markup.heading.1': { fg: color(theme.accent), bold: true },
      'markup.heading.2': { fg: color(theme.accent2), bold: true },
      'markup.heading.3': { fg: color(theme.info), bold: true },
      'markup.strong': { bold: true },
      'markup.italic': { italic: true },
      'markup.raw': { fg: color(theme.input) },
      'markup.link': { fg: color(theme.info), underline: true },
      'markup.list': { fg: color(theme.warning) },
      'markup.quote': { fg: color(theme.dim), italic: true },
      keyword: { fg: color(theme.accent2), bold: true },
      string: { fg: color(theme.success) },
      comment: { fg: color(theme.dim), italic: true },
      number: { fg: color(theme.input) },
      function: { fg: color(theme.accent) },
      conceal: { fg: color(theme.muted) },
    },
    owner
  );
}
