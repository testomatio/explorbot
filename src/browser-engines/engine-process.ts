import { createServer } from 'node:net';
import { createDebug } from '../utils/logger.ts';

const debugLog = (...args: any[]) => createDebug('explorbot:engine')(...args);
const POLL_MS = 150;
const START_TIMEOUT_MS = 20_000;

export class EngineProcess {
  private child: ReturnType<typeof Bun.spawn> | null = null;

  constructor(
    private command: string[],
    private httpEndpoint: string,
    private env: Record<string, string> = {}
  ) {}

  async endpoint(): Promise<string> {
    if (!this.child || this.child.exitCode !== null) await this.spawn();
    await this.waitForStart();
    return this.httpEndpoint;
  }

  async stop(): Promise<void> {
    if (!this.child) return;
    this.child.kill();
    await this.child.exited;
    this.child = null;
  }

  private async spawn(): Promise<void> {
    const child = Bun.spawn(this.command, { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe', env: { ...Bun.env, ...this.env } });
    this.child = child;
    process.once('exit', () => child.kill());
    pumpStderr(child.stderr).catch(() => {});
    debugLog(`Started: ${this.command.join(' ')} → ${this.httpEndpoint}`);
  }

  private async waitForStart(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (await engineAlive(this.httpEndpoint)) return;
      const exitCode = this.child?.exitCode;
      if (exitCode !== null) throw new Error(`Engine process exited with code ${exitCode} before serving ${this.httpEndpoint}`);
      await Bun.sleep(POLL_MS);
    }
    await this.stop();
    throw new Error(`Engine did not start at ${this.httpEndpoint} within ${START_TIMEOUT_MS / 1000} seconds`);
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

async function pumpStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const text = decoder.decode(value).trim();
    if (text) debugLog(text);
  }
}
