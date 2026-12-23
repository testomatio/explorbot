export class Screencast {
  private static recordedPages = new WeakSet<object>();

  readonly path: string;
  private page: any;

  constructor(page: any, path: string) {
    this.page = page;
    this.path = path;
  }

  static isRecording(page: any): boolean {
    return Screencast.recordedPages.has(page);
  }

  async start(options: Record<string, unknown> = {}): Promise<void> {
    const size = options.size || this.page.viewportSize() || (await this.windowSize());
    await this.page.screencast.start({ ...options, path: this.path, size });
    Screencast.recordedPages.add(this.page);
    await this.page.screencast.showActions({ position: 'top-left' }).catch(() => {});
  }

  async showChapter(title: string): Promise<void> {
    await this.page.screencast.showChapter(title);
  }

  async stop(): Promise<void> {
    Screencast.recordedPages.delete(this.page);
    await this.page.screencast.stop();
  }

  private async windowSize(): Promise<{ width: number; height: number } | undefined> {
    return this.page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })).catch(() => undefined);
  }
}
