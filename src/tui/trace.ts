import { appendFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { CliRenderer } from '@opentui/core';
import { globalDir } from '../global-config.ts';
import { redactSecrets } from '../utils/secrets.ts';

const KEEP_TRACES = 20;
const MAX_DETAIL = 2000;

export class TuiTrace {
  readonly file: string;
  private lastScreen = '';
  private renderer: CliRenderer | null = null;

  constructor(dir = path.join(globalDir(), 'tui-traces')) {
    mkdirSync(dir, { recursive: true });
    const old = readdirSync(dir)
      .filter((name) => name.endsWith('.log'))
      .sort()
      .slice(0, -KEEP_TRACES + 1);
    for (const name of old) rmSync(path.join(dir, name), { force: true });
    this.file = path.join(dir, `${new Date().toISOString().replaceAll(':', '-')}.log`);
  }

  watch(renderer: CliRenderer): void {
    this.renderer = renderer;
  }

  event(kind: string, detail?: unknown): void {
    let text = '';
    if (typeof detail === 'string') text = detail;
    if (detail !== undefined && typeof detail !== 'string') text = JSON.stringify(detail);
    if (text.length > MAX_DETAIL) text = `${text.slice(0, MAX_DETAIL)}…`;
    this.append(`${new Date().toISOString()} ${kind} ${redactSecrets(text)}`.trimEnd());
  }

  screen(reason: string): void {
    const buffer = this.renderer?.currentRenderBuffer;
    if (!buffer) return;
    const screen = this.read();
    if (screen === null || screen === this.lastScreen) return;
    this.lastScreen = screen;
    let label = reason;
    if (!screen.trim()) label = `${reason} BLANK SCREEN`;
    this.append(`${new Date().toISOString()} screen ${label} ${buffer.width}x${buffer.height}\n${redactSecrets(screen)}\n--- end screen`);
  }

  isBlank(): boolean {
    const screen = this.read();
    if (screen === null) return false;
    return !screen.trim();
  }

  private read(): string | null {
    const renderer = this.renderer;
    if (!renderer || renderer.isDestroyed) return null;
    try {
      return new TextDecoder()
        .decode(renderer.currentRenderBuffer.getRealCharBytes(true))
        .split('\n')
        .map((row) => row.trimEnd())
        .join('\n')
        .trimEnd();
    } catch (error) {
      this.event('screen-unreadable', String(error));
      return null;
    }
  }

  private append(line: string): void {
    try {
      appendFileSync(this.file, `${line}\n`);
    } catch {}
  }
}
