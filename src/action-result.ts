import fs from 'node:fs';
import { ConfigParser, type HtmlConfig, outputPath } from './config.ts';
import type { Link, WebPageState } from './state-manager.ts';
import { LARGE_ARIA_CHANGE_THRESHOLD, compactAriaSnapshot, diffAriaSnapshots } from './utils/aria.ts';
import { TTLCache } from './utils/cache.ts';
import { type HtmlDiffPart, type HtmlDiffResult, htmlDiff, liveRegionMessages } from './utils/html-diff.ts';
import { extractHeadings, extractLinks, extractTargetedHtml, htmlCombinedSnapshot, htmlMinimalUISnapshot, htmlTextSnapshot, minifyHtml } from './utils/html.ts';
import { createDebug } from './utils/logger.ts';
import { Overlay } from './utils/overlay.ts';
import { Region } from './utils/region.ts';
import { safeFilename, slugify } from './utils/strings.ts';
import { extractStatePath, matchesUrl } from './utils/url-matcher.ts';

const debugLog = createDebug('explorbot:state');

interface ActionResultData extends WebPageState {
  html?: string;
  fullUrl?: string | undefined;
  screenshot?: Buffer;
  screenshotFile?: string;
  logFile?: string;
  htmlFile?: string;
  title?: string;
  timestamp?: Date;
  error?: string | null;
  h1?: string | undefined;
  h2?: string | undefined;
  h3?: string | undefined;
  h4?: string | undefined;
  browserLogs?: any[];
  networkRequests?: NetworkCall[];
  iframeSnapshots?: Array<{ src: string; html: string; id?: string }>;
  ariaSnapshot?: string | null;
  ariaSnapshotFile?: string;
  regionAria?: string | null;
  focusedElement?: FocusedElement | null;
  iframeURL?: string;
  links?: Link[];
}

export interface PageDiff {
  urlChanged: boolean;
  previousUrl?: string;
  currentUrl: string;
  ariaChanges?: string | null;
  ariaChangeCount?: number;
  ariaAdded?: number;
  ariaRemoved?: number;
  messages?: string[];
  requests?: NetworkCall[];
  consoleErrors?: string[];
  htmlParts?: HtmlDiffPart[];
  iframes?: string;
  areaOfInterest?: string;
}

export interface ToolResultMetadata {
  url: string;
  locator: string;
  targetedHtml: string;
  pageDiff: PageDiff | null;
  iframeURL?: string;
}

export class ActionResult implements ActionResultData {
  public id?: number;
  public title = '';
  public httpStatus: number | undefined = undefined;
  public error: string | null = null;
  public timestamp: Date = new Date();
  public h1: string | undefined = undefined;
  public h2: string | undefined = undefined;
  public h3: string | undefined = undefined;
  public h4: string | undefined = undefined;
  public url = '';
  public fullUrl: string | undefined = undefined;
  public browserLogs: any[] = [];
  public networkRequests: NetworkCall[] = [];
  public iframeSnapshots: Array<{ src: string; html: string; id?: string }> = [];
  public iframeURL: string | undefined = undefined;
  readonly screenshotFile: string | undefined = undefined;
  private _screenshot: Buffer | undefined = undefined;
  readonly htmlFile: string | undefined = undefined;
  private _html: string | undefined = undefined;
  private snapshotCache = new TTLCache<string>();
  readonly logFile: string | undefined = undefined;
  readonly ariaSnapshotFile: string | undefined = undefined;
  readonly focusedElement: FocusedElement | null = null;
  private _ariaSnapshot: string | null | undefined = undefined;
  private _lastExtractedHtml: string | undefined = undefined;
  notes: string[] = [];
  public links: Link[] = [];
  public verifications?: Record<string, boolean>;
  public overlay: Region = new Region();
  public regionAria: string | null = null;
  private _diffCache: { previousId: number | undefined; diff: Diff } | null = null;

  constructor(data: ActionResultData) {
    this.id = data.id;
    this.timestamp = data.timestamp ?? new Date();
    this.url = data.url ?? '';
    this.fullUrl = data.fullUrl;
    this.title = data.title ?? '';
    this.httpStatus = data.httpStatus;
    this.error = data.error ?? null;
    this.browserLogs = data.browserLogs ?? [];
    this.networkRequests = data.networkRequests ?? [];
    this.iframeSnapshots = data.iframeSnapshots ?? [];
    this.iframeURL = data.iframeURL;
    this.notes = data.notes ?? [];
    this.verifications = data.verifications;
    this.regionAria = data.regionAria ?? null;

    // Set readonly properties
    if (data.screenshotFile !== undefined) {
      this.screenshotFile = data.screenshotFile;
    }
    if (data.htmlFile !== undefined) {
      this.htmlFile = data.htmlFile;
    }
    if (data.logFile !== undefined) {
      this.logFile = data.logFile;
    }
    if (data.ariaSnapshotFile !== undefined) {
      this.ariaSnapshotFile = data.ariaSnapshotFile;
    }
    if (data.focusedElement !== undefined) {
      this.focusedElement = data.focusedElement;
    }

    // Store HTML in a private property if provided
    if (data.html !== undefined) {
      this._html = data.html;
    }

    if (data.screenshot !== undefined) {
      this._screenshot = data.screenshot;
    }
    if (data.ariaSnapshot !== undefined) {
      this._ariaSnapshot = data.ariaSnapshot;
    }

    this.overlay = Overlay.resolve(data);

    if (!this.fullUrl && this.url) {
      this.fullUrl = this.url;
    }

    this.extractHeadings(this.html);

    if (data.links) {
      this.links = data.links;
    } else if (this._html) {
      this.links = extractLinks(this._html);
    }

    if (this.url) {
      this.url = extractStatePath(this.url);
    }
  }

  get hash() {
    return this.getStateHash();
  }

  get html(): string {
    if (this._html) return this._html;
    if (this.htmlFile) {
      return (this._html = ActionResult.loadHtmlFromFile(this.htmlFile) || '');
    }
    return '';
  }

  set html(value: string) {
    this._html = value;
    this.snapshotCache.clear();
    this._diffCache = null;
  }

  get screenshot(): Buffer | undefined {
    if (this._screenshot) {
      return this._screenshot;
    }
    if (this.screenshotFile) {
      return ActionResult.loadScreenshotFromFile(this.screenshotFile);
    }
    return undefined;
  }

  get ariaSnapshot(): string | null {
    if (this._ariaSnapshot !== undefined) {
      return this._ariaSnapshot;
    }
    if (!this.ariaSnapshotFile) {
      this._ariaSnapshot = null;
      return null;
    }
    this._ariaSnapshot = ActionResult.loadAriaSnapshotFromFile(this.ariaSnapshotFile);
    return this._ariaSnapshot;
  }

  set ariaSnapshot(value: string | null) {
    this._ariaSnapshot = value;
  }

  private extractHeadings(html: string): void {
    if (!html) return;

    if (this._lastExtractedHtml === html) return;

    const extracted = extractHeadings(html);

    if (!this.h1 && extracted.h1) this.h1 = extracted.h1;
    if (!this.h2 && extracted.h2) this.h2 = extracted.h2;
    if (!this.h3 && extracted.h3) this.h3 = extracted.h3;
    if (!this.h4 && extracted.h4) this.h4 = extracted.h4;

    this._lastExtractedHtml = html;
  }

  addVerification(assertion: string, passed: boolean): void {
    this.verifications ??= {};
    this.verifications[assertion] = passed;
  }

  getVerification(message: string | RegExp): boolean | null {
    if (!this.verifications) return null;
    if (typeof message === 'string') {
      return this.verifications[message] ?? null;
    }
    for (const [assertion, passed] of Object.entries(this.verifications)) {
      if (message.test(assertion)) return passed;
    }
    return null;
  }

  isSameUrl(state: WebPageState): boolean {
    if (!this.url) {
      return false;
    }
    return extractStatePath(state.url) === extractStatePath(this.url);
  }

  isMatchedBy(state: WebPageState): boolean {
    if (!this.url) {
      return false;
    }

    const isRelevant = matchesUrl(extractStatePath(state.url), extractStatePath(this.url));
    if (!isRelevant) {
      return false;
    }

    // If headings are provided in state, they must match
    if (state.h1 && this.h1 && !matchesUrl(this.h1, state.h1)) {
      return false;
    }
    if (state.h2 && this.h2 && !matchesUrl(this.h2, state.h2)) {
      return false;
    }
    if (state.h3 && this.h3 && !matchesUrl(this.h3, state.h3)) {
      return false;
    }

    return true;
  }

  isRelevantExperienceRecord(record: WebPageState, options?: { includeDescendantExperience?: boolean }): boolean {
    if (!record.url || !this.url) return false;
    if (record.region && this.overlay.name !== record.region) return false;
    if (record.root) {
      if (!this.overlay.isOpen) return false;
      if (this.overlay.root && this.overlay.root !== record.root) return false;
    }
    if (this.isMatchedBy(record)) return true;
    if (!options?.includeDescendantExperience) return false;
    const cur = extractStatePath(this.url);
    const exp = extractStatePath(record.url);
    if (!cur || !exp) return false;
    return matchesUrl(`${cur}/*`, exp);
  }

  async simplifiedHtml(htmlConfig?: HtmlConfig): Promise<string> {
    const normalizedConfig = this.normalizeHtmlConfig(htmlConfig);
    const cacheKey = `simplified:${JSON.stringify(normalizedConfig?.minimal ?? null)}`;
    return this.snapshotCache.fetch(cacheKey, () => minifyHtml(htmlMinimalUISnapshot(this.html ?? '', normalizedConfig?.minimal)));
  }

  async combinedHtml(htmlConfig?: HtmlConfig & { keepPositions?: boolean }): Promise<string> {
    const normalizedConfig = this.normalizeHtmlConfig(htmlConfig);
    const cacheKey = `combined:${!!htmlConfig?.keepPositions}:${JSON.stringify(normalizedConfig?.combined ?? null)}`;
    return this.snapshotCache.fetch(cacheKey, async () => {
      const combinedHtml = await minifyHtml(htmlCombinedSnapshot(this.html ?? '', normalizedConfig?.combined, { keepPositions: htmlConfig?.keepPositions }));
      debugLog(`----${this.url}----`);
      debugLog(`Combined HTML: \n${combinedHtml}`);
      debugLog('----');
      return combinedHtml;
    });
  }

  async textHtml(htmlConfig?: HtmlConfig): Promise<string> {
    const normalizedConfig = this.normalizeHtmlConfig(htmlConfig);
    const cacheKey = `text:${JSON.stringify(normalizedConfig?.text ?? null)}`;
    return this.snapshotCache.fetch(cacheKey, () => minifyHtml(htmlTextSnapshot(this.html ?? '', normalizedConfig?.text)));
  }

  getInteractiveARIA(): string {
    return compactAriaSnapshot(this.ariaSnapshot, false);
  }

  getRegionARIA(): string {
    return compactAriaSnapshot(this.regionAria, false);
  }

  getCompactARIA(): string {
    return compactAriaSnapshot(this.ariaSnapshot, true);
  }

  private normalizeHtmlConfig(htmlConfig?: HtmlConfig): HtmlConfig | undefined {
    if (htmlConfig) {
      return htmlConfig;
    }
    const parser = ConfigParser.getInstance();
    return parser.getConfig().html;
  }

  static fromState(state: WebPageState): ActionResult {
    let html: string | undefined = undefined;
    let screenshot: Buffer | undefined = undefined;
    let browserLogs: any[] | undefined = undefined;

    // Only load from files if the data isn't already provided
    if (state.htmlFile && !state.html) {
      html = ActionResult.loadHtmlFromFile(state.htmlFile) || '';
    } else if (state.html) {
      html = state.html;
    }

    if (state.logFile) {
      browserLogs = ActionResult.loadBrowserLogsFromFile(state.logFile);
    }

    if (state.screenshotFile) {
      screenshot = ActionResult.loadScreenshotFromFile(state.screenshotFile);
    }

    const actionState = state as ActionResultData;
    let ariaSnapshot = state.ariaSnapshot ?? null;

    if (!ariaSnapshot && state.ariaSnapshotFile) {
      ariaSnapshot = ActionResult.loadAriaSnapshotFromFile(state.ariaSnapshotFile);
    }

    const actionResultData: any = {
      ...state,
      html,
      url: state.fullUrl || state.url || '',
      title: state.title,
      browserLogs,
      screenshot,
      ariaSnapshot,
      iframeURL: actionState.iframeURL,
    };

    if (state.timestamp) {
      actionResultData.timestamp = state.timestamp;
    }

    return new ActionResult(actionResultData);
  }

  private static loadStateFile(file: string): string | null {
    try {
      const filePath = outputPath('states', file);
      if (!fs.existsSync(filePath)) return null;
      return fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      console.error('Failed to load state file:', error);
      return null;
    }
  }

  private static loadHtmlFromFile(htmlFile: string): string | null {
    return ActionResult.loadStateFile(htmlFile);
  }

  private static loadScreenshotFromFile(screenshotFile: string): Buffer | undefined {
    try {
      const filePath = outputPath('states', screenshotFile);
      if (!fs.existsSync(filePath)) return undefined;
      return fs.readFileSync(filePath);
    } catch (error) {
      console.error('Failed to load screenshot from file:', error);
      return undefined;
    }
  }

  private static loadBrowserLogsFromFile(logFile: string): any[] {
    const logContent = ActionResult.loadStateFile(logFile);
    if (!logContent) return [];
    return logContent
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const match = line.match(/\[([^\]]+)\] (\w+): (.+)/);
        if (match) {
          return {
            timestamp: match[1],
            type: match[2].toLowerCase(),
            text: match[3],
            level: match[2].toLowerCase(),
            message: match[3],
          };
        }
        return { text: line, type: 'log', level: 'log', message: line };
      });
  }

  private static loadAriaSnapshotFromFile(ariaSnapshotFile: string): string | null {
    const content = ActionResult.loadStateFile(ariaSnapshotFile);
    if (!content) return null;
    const trimmed = content.trim();
    if (!trimmed) return null;
    return trimmed.endsWith('\n') ? trimmed : `${trimmed}\n`;
  }

  toAiContext(): string {
    const parts: string[] = [];

    if (this.url) {
      parts.push(`<url>${this.url}</url>`);
    }

    if (this.title) {
      parts.push(`<title>${this.title}</title>`);
    }

    if (this.h1) {
      parts.push(`<h1>${this.h1}</h1>`);
    }

    if (this.h2) {
      parts.push(`<h2>${this.h2}</h2>`);
    }

    if (this.h3) {
      parts.push(`<h3>${this.h3}</h3>`);
    }

    if (this.h4) {
      parts.push(`<h4>${this.h4}</h4>`);
    }

    if (this.notes.length > 0) {
      parts.push(`<notes>${this.notes.join('\n')}</notes>`);
    }

    const ariaSummary = this.getInteractiveARIA();
    if (ariaSummary) {
      parts.push(`<aria>\n${ariaSummary}</aria>`);
    }

    if (this.links.length > 0) {
      const linksToShow = this.links.slice(0, 20);
      const linksList = linksToShow.map((link) => `- [${link.title}](${link.url})`).join('\n');
      const suffix = this.links.length > 20 ? `\n... and ${this.links.length - 20} more` : '';
      parts.push(`<links>\n${linksList}${suffix}</links>`);
    }

    debugLog(`AI context: \n${parts.join('\n')}`);

    return parts.join('\n');
  }

  get relativeUrl(): string | null {
    if (!this.url) return null;

    try {
      const urlObj = new URL(this.url);
      const path = urlObj.pathname.replace(/\/$/, '') || '/';
      const search = urlObj.search || '';
      const hash = urlObj.hash || '';
      return path + search + hash;
    } catch {
      // If URL parsing fails, assume it's already a relative URL
      return this.url;
    }
  }

  get isInsideIframe(): boolean {
    return !!this.iframeURL;
  }

  getStateHash(): string {
    return this.computeStateHash(true);
  }

  get baseHash(): string {
    return this.computeStateHash(false);
  }

  async diff(previousState: ActionResult | null): Promise<Diff> {
    if (this._diffCache && this._diffCache.previousId === previousState?.id) return this._diffCache.diff;
    const diff = await Diff.create(this, previousState);
    this._diffCache = { previousId: previousState?.id, diff };
    return diff;
  }

  async toToolResult(previousState: ActionResult | null, locator: string): Promise<ToolResultMetadata> {
    const result: ToolResultMetadata = {
      url: previousState?.url || '',
      locator,
      targetedHtml: '',
      pageDiff: null,
      iframeURL: this.iframeURL,
    };

    if (previousState) {
      const html = await previousState.simplifiedHtml();
      result.targetedHtml = extractTargetedHtml(html, locator);
    }

    if (previousState?.id !== undefined && this.id === previousState.id) {
      return result;
    }

    const pageDiff: PageDiff = {
      urlChanged: previousState ? !this.isSameUrl({ url: previousState.url }) : true,
      currentUrl: this.url,
    };
    result.pageDiff = pageDiff;

    if (this.networkRequests.length > 0) {
      pageDiff.requests = this.networkRequests;
    }

    const consoleErrors = this.consoleErrors();
    if (consoleErrors.length > 0) {
      pageDiff.consoleErrors = consoleErrors;
    }

    if (!previousState) return result;

    pageDiff.previousUrl = previousState.url;

    const diff = await this.diff(previousState);

    if (diff.messages.length > 0) {
      pageDiff.messages = diff.messages;
    }

    if (diff.ariaChanged) {
      pageDiff.ariaChanges = diff.ariaChanged;
      pageDiff.ariaChangeCount = diff.ariaChangeCount;
      pageDiff.ariaAdded = diff.ariaAdded;
      pageDiff.ariaRemoved = diff.ariaRemoved;
    }

    if (this.overlay.isOpen && (!previousState.overlay.isOpen || previousState.overlay.name !== this.overlay.name)) {
      pageDiff.areaOfInterest = this.overlay.describe();
    }

    if (pageDiff.areaOfInterest && this.overlay.html && this.overlay.root) {
      const htmlConfig = ConfigParser.getInstance().getConfig().html;
      const subtree = trimSubtree(await minifyHtml(htmlCombinedSnapshot(this.overlay.html, htmlConfig?.combined)));
      pageDiff.htmlParts = [{ container: this.overlay.root, subtree, rawSize: subtree.length, added: [], removed: [] }];
    } else if (diff.isSameUrl() && diff.htmlParts.length > 0) {
      const collapsed = collapseHtmlParts(await diff.cleanedHtmlParts());
      if (collapsed.length > 0) {
        pageDiff.htmlParts = collapsed;
      }
    }

    if (pageDiff.ariaChanges && this.iframeSnapshots.length > 0) {
      if (diff.ariaChangeCount >= LARGE_ARIA_CHANGE_THRESHOLD) {
        pageDiff.iframes = this.iframeSnapshots.map((snap) => `iframe src="${snap.src}":\n${snap.html}`).join('\n\n');
      }
    }

    return result;
  }

  private computeStateHash(includeRegion: boolean): string {
    const parts: string[] = [];

    parts.push(this.relativeUrl || this.url || '/');

    this.extractHeadings(this.html);

    if (this.h1) parts.push(`h1_${this.h1}`);
    if (this.h2) parts.push(`h2_${this.h2}`);
    const scoped = includeRegion && this.overlay.isOpen && !!this.overlay.name;
    if (scoped) parts.push(safeFilename(slugify(`region_${this.overlay.name}`), '', 100));

    let stateString = slugify(parts.map((part) => part.substring(0, 100)).join('_'));

    if (stateString.length > 200) {
      if (scoped) return safeFilename(stateString, '', 200);
      stateString = stateString.substring(0, 200);
      if (stateString.endsWith('_')) {
        stateString = stateString.slice(0, -1);
      }
    }

    return stateString;
  }

  private consoleErrors(): string[] {
    const errors: string[] = [];

    for (const log of this.browserLogs) {
      if ((log.type || log.level) !== 'error') continue;
      const text = String(log.text || log.message || log).trim();
      if (!text) continue;
      if (errors.includes(text)) continue;
      errors.push(text.slice(0, CONSOLE_ERROR_MAX_LENGTH));
      if (errors.length === CONSOLE_ERROR_LIMIT) break;
    }

    return errors;
  }
}

const CONSOLE_ERROR_MAX_LENGTH = 300;
const CONSOLE_ERROR_LIMIT = 3;

const HTML_PARTS_TOTAL_BUDGET = 8000;
const HTML_PARTS_COUNT_LIMIT = 8;
const HTML_PART_SUBTREE_BUDGET = 2000;
const SUBTREE_TAIL_BUDGET = 600;

function collapseHtmlParts(parts: HtmlDiffPart[]): HtmlDiffPart[] {
  const total = parts.reduce((sum, p) => sum + p.subtree.length, 0);
  const fullPageReRender = total > HTML_PARTS_TOTAL_BUDGET || parts.length > HTML_PARTS_COUNT_LIMIT;

  if (fullPageReRender) {
    return parts
      .filter((part) => part.added.length > 0 || part.removed.length > 0)
      .map((part) => ({
        ...part,
        subtree: `<html><head></head><body>...collapsed (${part.subtree.length} chars, ${part.added.length} added, ${part.removed.length} removed)...</body></html>`,
      }));
  }

  return parts.map((part) => ({ ...part, subtree: trimSubtree(part.subtree) }));
}

function trimSubtree(subtree: string): string {
  if (subtree.length <= HTML_PART_SUBTREE_BUDGET) return subtree;
  const head = subtree.slice(0, HTML_PART_SUBTREE_BUDGET - SUBTREE_TAIL_BUDGET);
  const tail = subtree.slice(-SUBTREE_TAIL_BUDGET);
  return `${head}...<!-- truncated ${subtree.length - HTML_PART_SUBTREE_BUDGET} chars -->${tail}`;
}

export class Diff {
  private _htmlDiffResult: HtmlDiffResult | null = null;
  private _messages: string[] = [];
  private _ariaDiffResult: string | null = null;
  private _ariaChangeCount = 0;
  private _ariaAdded = 0;
  private _ariaRemoved = 0;
  private _isSameUrl: boolean;

  constructor(
    private current: ActionResult,
    private previous: ActionResult | null
  ) {
    this._isSameUrl = previous ? current.isSameUrl({ url: previous.url }) : false;
  }

  static async create(current: ActionResult, previous: ActionResult | null): Promise<Diff> {
    const diff = new Diff(current, previous);
    await diff.calculate();
    return diff;
  }

  hasChanges(): boolean {
    if (!this.previous) return false;
    if (!this._isSameUrl) return true;

    const hasHtmlChanges = this._htmlDiffResult && (this._htmlDiffResult.parts.length > 0 || this._htmlDiffResult.added.length > 0 || this._htmlDiffResult.removed.length > 0);
    const hasAriaChanges = this._ariaDiffResult !== null;

    return hasHtmlChanges || hasAriaChanges;
  }

  isSameUrl(): boolean {
    return this._isSameUrl;
  }

  urlHasChanged(): boolean {
    return !this._isSameUrl;
  }

  get htmlParts(): HtmlDiffPart[] {
    if (!this._htmlDiffResult) return [];
    return this._htmlDiffResult.parts;
  }

  async cleanedHtmlParts(): Promise<HtmlDiffPart[]> {
    const htmlConfig = ConfigParser.getInstance().getConfig().html;
    const cleaned: HtmlDiffPart[] = [];
    for (const part of this.htmlParts) {
      const minified = await minifyHtml(htmlCombinedSnapshot(part.subtree, htmlConfig?.combined));
      if (!minified) continue;
      cleaned.push({ ...part, subtree: minified });
    }
    return cleaned;
  }

  get ariaChanged(): string | null {
    return this._ariaDiffResult;
  }

  get ariaChangeCount(): number {
    return this._ariaChangeCount;
  }

  get ariaAdded(): number {
    return this._ariaAdded;
  }

  get ariaRemoved(): number {
    return this._ariaRemoved;
  }

  get htmlDiff(): HtmlDiffResult | null {
    return this._htmlDiffResult;
  }

  get messages(): string[] {
    return this._messages;
  }

  get similarity(): number {
    return this._htmlDiffResult?.similarity ?? 0;
  }

  get pageSize(): number {
    return this._htmlDiffResult?.pageSize ?? 0;
  }

  async calculate(): Promise<void> {
    if (!this.previous) return;

    this._htmlDiffResult = await htmlDiff(this.previous.html, this.current.html);

    if (!this._isSameUrl) {
      this._messages = liveRegionMessages(this.previous.html, this.current.html);
      return;
    }

    this._messages = this._htmlDiffResult.messages;

    const ariaDiff = diffAriaSnapshots(this.previous.ariaSnapshot, this.current.ariaSnapshot);
    this._ariaDiffResult = ariaDiff.text;
    this._ariaChangeCount = ariaDiff.count;
    this._ariaAdded = ariaDiff.added;
    this._ariaRemoved = ariaDiff.removed;
  }
}

export interface NetworkCall {
  method: string;
  path: string;
  status: number;
}

export interface FocusedElement {
  role: string;
  name: string;
  value?: string;
}
