const ACTION_SHOWN_MS = 250;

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
    await this.page.screencast.start({ ...options, path: this.path, size: options.size || this.page.viewportSize() || undefined });
    Screencast.recordedPages.add(this.page);
    await this.page.screencast.showActions({ position: 'top-left', duration: ACTION_SHOWN_MS }).catch(() => {});
  }

  async showChapter(title: string): Promise<void> {
    await this.page.screencast.showChapter(title);
  }

  async stop(): Promise<void> {
    Screencast.recordedPages.delete(this.page);
    await this.page.screencast.stop();
  }
}
