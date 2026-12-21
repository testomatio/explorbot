import { createServer } from 'node:net';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { type ChildProcess, spawn } from 'cross-spawn';
import { createDebug } from '../utils/logger.ts';

const debugLog = (...args: any[]) => createDebug('explorbot:engine')(...args);
const POLL_MS = 150;
const START_TIMEOUT_MS = 20_000;

export class EngineProcess {
  private child: ChildProcess | null = null;

  constructor(
    private command: string[],
    private httpEndpoint: string,
    private env: Record<string, string> = {}
  ) {}

  async endpoint(): Promise<string> {
    if (!this.child || this.hasExited(this.child)) this.spawn();
    await this.waitForStart();
    return this.httpEndpoint;
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || this.hasExited(child)) return;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
  }

  private spawn(): void {
    const [binary, ...args] = this.command;
    const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...this.env } });
    this.child = child;
    process.once('exit', () => child.kill());
    pumpStderr(child.stderr).catch(() => {});
    debugLog(`Started: ${this.command.join(' ')} → ${this.httpEndpoint}`);
  }

  private async waitForStart(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await engineAlive(this.httpEndpoint)) return;
      const child = this.child;
      if (child && this.hasExited(child)) {
        throw new Error(`Engine process exited with code ${child.exitCode} before serving ${this.httpEndpoint}`);
      }
      await sleep(POLL_MS);
    }
    await this.stop();
    throw new Error(`Engine did not start at ${this.httpEndpoint} within ${START_TIMEOUT_MS / 1000} seconds`);
  }

  private hasExited(child: ChildProcess): boolean {
    return child.exitCode !== null || child.signalCode !== null;
  }
}

export async function engineAlive(endpoint: string): Promise<boolean> {
  const url = URL.parse(endpoint);
  if (!url) return false;
  url.pathname = '/json/version';
  url.search = '';
  const response = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null);
  if (!response) return false;
  return response.ok;
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('No free port');
  return address.port;
}

async function pumpStderr(stream: Readable | null): Promise<void> {
  if (!stream) return;
  for await (const chunk of stream) {
    const text = String(chunk).trim();
    if (text) debugLog(text);
  }
}
