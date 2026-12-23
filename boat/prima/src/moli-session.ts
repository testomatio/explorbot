import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Browser, chromium } from 'playwright';
import { type CdpEngine, engineAlive } from '../../../src/browser-engines/cdp-engine.ts';
import { globalDir } from '../../../src/global-config.ts';
import { sleep } from '../../../src/utils/page-readiness.ts';
import { safeFilename } from '../../../src/utils/strings.ts';
import { type PwServerDescriptor, readDescriptors } from './pw-registry.ts';

const SERVE_ARGS = [['--resource'], ['--screencast-interval-ms', '40']];
const CONNECT_TIMEOUT = 5000;
const LOAD_TIMEOUT = 30_000;
const READ_TIMEOUT = 10_000;
const EXIT_TIMEOUT = 10_000;

export class MoliSession {
  constructor(
    private title: string,
    private dir = MoliSession.registryDir()
  ) {}

  static registryDir(): string {
    return path.join(globalDir(), 'browsers');
  }

  async open(engine: CdpEngine, opts: { url?: string; profile?: string; workspaceDir: string }): Promise<void> {
    const args = [...SERVE_ARGS];
    if (opts.profile) args.push(['--profile-dir', opts.profile]);
    const server = await engine.serveDetached(args);

    await this.openPage(server.endpoint, opts.url).catch((error: unknown) => {
      if (server.pid) signal(server.pid, 'SIGKILL');
      throw error;
    });

    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file(), JSON.stringify({ title: this.title, workspaceDir: opts.workspaceDir, engine: engine.name, ...server }, null, 2), 'utf-8');
  }

  async close(): Promise<boolean> {
    const session = this.descriptor();
    if (!session) return false;
    rmSync(session.file, { force: true });
    if (!(await engineAlive(session.endpoint))) return false;
    if (!session.pid) return true;

    const browser = await connectMoli(session.endpoint, CONNECT_TIMEOUT).catch(() => null);
    if (browser) {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send('Browser.close').catch(() => {});
    }
    if (!browser || !(await exited(session.pid))) signal(session.pid, 'SIGKILL');
    return true;
  }

  private async openPage(endpoint: string, url?: string): Promise<void> {
    const browser = await connectMoli(endpoint, CONNECT_TIMEOUT);
    try {
      const context = browser.contexts()[0];
      const page = context.pages()[0] || (await context.newPage());
      if (url) await page.goto(url, { waitUntil: 'load', timeout: LOAD_TIMEOUT });
      const readable = await page
        .locator('body')
        .ariaSnapshot({ mode: 'ai', timeout: READ_TIMEOUT })
        .then(() => true)
        .catch(() => false);
      if (!readable) throw new Error(`it could not read the page within ${READ_TIMEOUT / 1000} seconds`);
    } finally {
      await browser.close();
    }
  }

  private descriptor(): PwServerDescriptor | undefined {
    return readDescriptors(this.dir).find((descriptor) => descriptor.file === this.file());
  }

  private file(): string {
    return path.join(this.dir, `${safeFilename(this.title)}.json`);
  }
}

export function connectMoli(endpoint: string, timeout: number): Promise<Browser> {
  return chromium.connectOverCDP(endpoint, { timeout });
}

async function exited(pid: number): Promise<boolean> {
  const deadline = Date.now() + EXIT_TIMEOUT;
  while (Date.now() < deadline) {
    if (!signal(pid, 0)) return true;
    await sleep(50);
  }
  return false;
}

function signal(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(pid, name);
  } catch {
    return false;
  }
}
