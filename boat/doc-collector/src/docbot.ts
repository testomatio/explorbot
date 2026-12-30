import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ExplorBot, type ExplorBotOptions } from '../../../src/explorbot.ts';
import type { Link, WebPageState } from '../../../src/state-manager.ts';
import { normalizeUrl } from '../../../src/state-manager.ts';
import { tag } from '../../../src/utils/logger.ts';
import { keepSiteUrls } from '../../../src/utils/sitemap.ts';
import { sanitizeFilename } from '../../../src/utils/strings.ts';
import { extractStatePath, matchesAnyPattern } from '../../../src/utils/url-matcher.ts';
import type { TimeBudget } from '../../../src/utils/time-budget.ts';
import { Documentarian, type PageDocumentation } from './ai/documentarian.ts';
import type { DocStateTransition } from './ai/tools.ts';
import { type DocbotConfig, DocbotConfigParser } from './config.ts';
import { type DocumentedPage, type SkippedPage, renderPageDocumentation, renderSpecIndex } from './docs-renderer.ts';
import { getDocPageKey, shouldCrawlDocPath } from './path-filter.ts';
import { extractResearchNavigationTargets } from './research-navigation.ts';
import { type DocumentationScreenshot, captureBeforeInteraction, captureDocumentationScreenshots, captureEvidenceScreenshots, captureInteractionScreenshot } from './screenshots.ts';
import { renderMermaidBody } from './state-diagram.ts';
import { type TemplateRecord, buildTemplateRecord, findTemplateMatch } from './template-dedup.ts';

class DocBot {
  private explorBot: ExplorBot;
  private configParser: DocbotConfigParser;
  private config: DocbotConfig = {};
  private documentarian!: Documentarian;
  private options: DocbotOptions;
  private scopeRoot = '/';

  constructor(options: DocbotOptions = {}) {
    this.options = options;
    const baseUrl = this.extractAbsoluteBaseUrl(options.startUrl || '/') || options.baseUrl;
    this.explorBot = new ExplorBot({
      baseUrl,
      verbose: options.verbose,
      config: options.config,
      path: options.path,
      show: options.show,
      headless: options.headless,
      incognito: options.incognito,
      session: options.session,
    });
    this.configParser = DocbotConfigParser.getInstance();
  }

  async start(): Promise<void> {
    await this.explorBot.start();
    this.config = await this.configParser.loadConfig({
      config: this.options.docsConfig,
      path: this.options.path,
    });
    this.documentarian = new Documentarian(this.explorBot.getProvider(), this.config, this.explorBot.getExplorer(), this.explorBot.stateManager());
    this.ensureDirectory(this.configParser.getOutputDir());
    this.ensureDirectory(this.getPagesDir());
  }

  async stop(): Promise<void> {
    await this.explorBot.stop();
  }

  async collect(startPath: string, opts: CollectOptions = {}): Promise<CollectionResult> {
    const effectiveStartPath = this.normalizeStartPath(startPath);
    this.scopeRoot = this.getScopeRoot(effectiveStartPath);
    const effectiveMaxPages = this.getMaxPages(opts.maxPages);
    const queue: string[] = [];
    const queued = new Set<string>();
    const documented = new Set<string>();
    const templates: TemplateRecord[] = [];
    const pages: DocumentedPage[] = [];
    const skipped: SkippedPage[] = [];
    const baseUrl = this.explorBot.getConfig().playwright.url;

    const followLinks = !opts.sitemapUrls;
    let seeds = [effectiveStartPath];
    if (opts.sitemapUrls) seeds = keepSiteUrls(opts.sitemapUrls, baseUrl).filter((url) => shouldCrawlDocPath(url, this.config));
    for (const seed of seeds) {
      this.enqueuePath(seed, queue, queued);
    }

    const preVisited = new Set<string>();
    if (seeds.length > 0) {
      await this.explorBot.visit(seeds[0]);
      preVisited.add(normalizeUrl(seeds[0]));
      for (const pattern of opts.prefer || []) {
        const reached = await this.reachPreferredPage(pattern, skipped);
        if (!reached) continue;
        preVisited.add(normalizeUrl(reached));
        this.prioritizePath(reached, queue, queued);
      }
    }

    while (queue.length > 0 && pages.length < effectiveMaxPages) {
      if (opts.budget?.spent()) {
        tag('info').log(`Time budget reached after ${pages.length} page(s): stopping new work and writing the spec`);
        break;
      }
      const target = queue.shift();
      if (!target) {
        continue;
      }

      const targetKey = this.getPageKey(target);
      if (documented.has(targetKey)) {
        continue;
      }

      const stateManager = this.explorBot.stateManager();
      if (followLinks && !preVisited.has(normalizeUrl(target)) && stateManager.hasVisitedState(target)) {
        continue;
      }

      try {
        tag('info').log(`Collecting docs for ${this.toDisplayUrl(target, baseUrl)}`);
        await this.explorBot.visit(target);

        const state = this.explorBot.getCurrentState();
        if (!state) {
          skipped.push({
            url: target,
            reason: 'page state was not captured after navigation',
          });
          continue;
        }

        const pageKey = this.getPageKey(state.url || target);
        if (documented.has(pageKey)) {
          continue;
        }

        if (this.shouldCollapseTemplates(opts.collapseTemplatePages)) {
          const templateUrl = findTemplateMatch(state.ariaSnapshot ?? null, templates, this.getTemplateSimilarity(opts.templateSimilarity));
          if (templateUrl) {
            skipped.push({
              url: state.url,
              reason: `same layout as ${templateUrl} (only content differs)`,
            });
            documented.add(pageKey);
            if (!followLinks) continue;
            for (const nextPath of this.extractNextPaths(state, baseUrl, '')) {
              if (documented.has(this.getPageKey(nextPath)) || stateManager.hasVisitedState(nextPath)) continue;
              this.enqueuePath(nextPath, queue, queued);
            }
            continue;
          }
        }

        const light = this.useLightResearch();
        const research = await this.explorBot.agentResearcher().research(state, {
          screenshot: !light && this.shouldUseScreenshots(),
          force: true,
          light,
          noTimeout: true,
        });
        const pagePath = this.getPageFilePath(state.url);
        const captureState = this.shouldUseScreenshots()
          ? {
              before: () => captureBeforeInteraction(this.explorBot.getExplorer()),
              after: (beforeScreenshot: Buffer | null, interactionState: WebPageState, transition: DocStateTransition) =>
                captureInteractionScreenshot(this.explorBot.getExplorer(), beforeScreenshot, interactionState, transition, {
                  pageFilePath: pagePath,
                  screenshotsDir: this.getScreenshotsDir(),
                  config: this.config,
                }),
            }
          : undefined;
        const documentation = await this.documentarian.document(state, research, captureState);
        const lowSignalReason = this.getLowSignalReason(documentation, research);
        if (lowSignalReason) {
          skipped.push({
            url: state.url,
            reason: lowSignalReason,
          });
          documented.add(pageKey);
          continue;
        }
        const filePath = await this.savePageDocumentation(state, documentation, research);

        pages.push({
          url: state.url,
          title: state.title || '',
          summary: documentation.summary,
          canCount: documentation.can.length,
          mightCount: documentation.might.length,
          interactionCount: (documentation.interactions || []).length,
          canActions: documentation.can.map((item) => item.action),
          mightActions: documentation.might.map((item) => item.action),
          interactionActions: (documentation.interactions || []).map((item) => item.action),
          qualityNotes: documentation.qualityNotes || [],
          interactions: documentation.interactions || [],
          filePath,
        });
        documented.add(pageKey);

        const templateRecord = buildTemplateRecord(state.url, state.ariaSnapshot ?? null);
        if (templateRecord) templates.push(templateRecord);
        if (!followLinks) continue;

        const nextPaths = this.extractNextPaths(state, baseUrl, research, documentation);
        const interactionPriorityPaths = new Set(this.extractInteractionPaths(baseUrl, documentation));
        for (const nextPath of nextPaths) {
          if (documented.has(this.getPageKey(nextPath))) {
            continue;
          }
          if (!interactionPriorityPaths.has(nextPath) && stateManager.hasVisitedState(nextPath)) {
            continue;
          }
          this.enqueuePath(nextPath, queue, queued);
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (!this.shouldIgnoreError(error)) {
          throw error;
        }
        tag('warning').log(`Skipping ${target}: ${reason}`);
        skipped.push({
          url: target,
          reason,
        });
      }
    }

    const { indexPath, diagramPath } = this.saveIndex(effectiveStartPath, pages, skipped, effectiveMaxPages);

    return {
      pages,
      skipped,
      indexPath,
      diagramPath,
      outputDir: this.configParser.getOutputDir(),
    };
  }

  private getMaxPages(override?: number): number {
    if (override && override > 0) {
      return override;
    }

    const configured = this.config.docs?.maxPages;
    if (configured && configured > 0) {
      return configured;
    }

    return 100;
  }

  private shouldUseScreenshots(): boolean {
    const screenshot = this.config.docs?.screenshot;
    if (screenshot === false) {
      return false;
    }
    return true;
  }

  private useLightResearch(): boolean {
    const research = this.config.docs?.research;
    if (research === 'light') return true;
    if (research === 'full') return false;
    return this.config.docs?.interactive !== true;
  }

  private shouldCollapseTemplates(override?: boolean): boolean {
    if (override === false) {
      return false;
    }
    if (this.config.docs?.collapseTemplatePages === false) {
      return false;
    }
    return true;
  }

  private getTemplateSimilarity(override?: number): number | undefined {
    const value = override ?? this.config.docs?.templateSimilarity;
    if (value == null) return undefined;
    if (!Number.isFinite(value) || value <= 0 || value > 100) return undefined;
    return value;
  }

  private extractNextPaths(state: WebPageState, baseUrl: string, research: string, documentation?: PageDocumentation): string[] {
    const paths: string[] = [];
    const seen = new Set<string>();

    for (const interactionPath of this.extractInteractionPaths(baseUrl, documentation)) {
      if (seen.has(interactionPath)) {
        continue;
      }
      seen.add(interactionPath);
      paths.push(interactionPath);
    }

    for (const link of state.links || []) {
      const nextPath = this.resolveLink(link, baseUrl);
      if (!nextPath) {
        continue;
      }
      if (!shouldCrawlDocPath(nextPath, this.config)) {
        continue;
      }
      if (!this.isInScope(nextPath)) {
        continue;
      }
      if (seen.has(nextPath)) {
        continue;
      }
      seen.add(nextPath);
      paths.push(nextPath);
    }

    for (const target of extractResearchNavigationTargets(state, research)) {
      if (!shouldCrawlDocPath(target, this.config)) {
        continue;
      }
      if (!this.isInScope(target)) {
        continue;
      }
      if (seen.has(target)) {
        continue;
      }
      seen.add(target);
      paths.push(target);
    }

    return paths;
  }

  private extractInteractionPaths(baseUrl: string, documentation?: PageDocumentation): string[] {
    const paths: string[] = [];
    const seen = new Set<string>();
    const interactions = documentation?.interactions;

    for (const interaction of interactions || []) {
      if (interaction.targetUrl) {
        const nextPath = this.resolveRawUrl(interaction.targetUrl, baseUrl);
        if (nextPath && this.isEligibleNextPath(nextPath) && !seen.has(nextPath)) {
          seen.add(nextPath);
          paths.push(nextPath);
        }
      }

      for (const discoveredUrl of interaction.discoveredUrls || []) {
        const discoveredPath = this.resolveRawUrl(discoveredUrl, baseUrl);
        if (!discoveredPath) {
          continue;
        }
        if (!this.isEligibleNextPath(discoveredPath)) {
          continue;
        }
        if (seen.has(discoveredPath)) {
          continue;
        }
        seen.add(discoveredPath);
        paths.push(discoveredPath);
      }
    }

    return paths;
  }

  private isEligibleNextPath(nextPath: string): boolean {
    if (!shouldCrawlDocPath(nextPath, this.config)) {
      return false;
    }
    if (!this.isInScope(nextPath)) {
      return false;
    }
    return true;
  }

  private resolveLink(link: Link, baseUrl: string): string | null {
    return this.resolveRawUrl(link.url, baseUrl);
  }

  private resolveRawUrl(rawUrl: string, baseUrl: string): string | null {
    let resolved: URL;

    try {
      resolved = new URL(rawUrl, baseUrl);
    } catch {
      return null;
    }

    const base = new URL(baseUrl);
    if (resolved.origin !== base.origin) {
      return null;
    }

    const pathName = resolved.pathname || '/';
    return `${pathName}${resolved.search}${resolved.hash}`;
  }

  private toDisplayUrl(target: string, baseUrl: string): string {
    try {
      return new URL(target, baseUrl).toString();
    } catch {
      return target;
    }
  }

  private async reachPreferredPage(pattern: string, skipped: SkippedPage[]): Promise<string | null> {
    const visited = this.explorBot.stateManager().getAllVisitedUrls();
    if ([...visited].some((url) => matchesAnyPattern([pattern], url))) return null;

    const reached = await this.explorBot.agentNavigator().reach(pattern);
    if (!reached.reached || !reached.url) {
      skipped.push({ url: pattern, reason: reached.reason || 'could not reach a page matching the pattern' });
      return null;
    }
    return extractStatePath(reached.url);
  }

  private prioritizePath(target: string, queue: string[], queued: Set<string>): void {
    const key = this.getPageKey(target);
    const existing = queue.findIndex((item) => this.getPageKey(item) === key);
    if (existing >= 0) queue.splice(existing, 1);
    queue.unshift(target);
    queued.add(key);
  }

  private enqueuePath(inputPath: string, queue: string[], queued: Set<string>): void {
    const normalized = normalizeUrl(inputPath);
    const pageKey = this.getPageKey(inputPath);
    if (queued.has(pageKey)) {
      return;
    }
    queued.add(pageKey);
    if (!inputPath.startsWith('/')) {
      queue.push(`/${normalized}`);
      return;
    }
    queue.push(inputPath);
  }

  private getPageKey(pageUrl: string): string {
    return getDocPageKey(pageUrl, this.config);
  }

  private normalizeStartPath(startPath: string): string {
    try {
      const parsed = new URL(startPath);
      return `${parsed.pathname || '/'}${parsed.search}${parsed.hash}`;
    } catch {
      return startPath;
    }
  }

  private extractAbsoluteBaseUrl(startPath: string): string | undefined {
    try {
      const parsed = new URL(startPath);
      return parsed.origin;
    } catch {
      return undefined;
    }
  }

  private isInScope(target: string): boolean {
    const normalized = this.normalizeStartPath(target);
    const scope = this.config.docs?.scope || 'site';

    if (scope === 'site') {
      return true;
    }

    if (scope === 'subtree') {
      return normalized === this.scopeRoot || normalized.startsWith(`${this.scopeRoot}/`);
    }

    if (scope === 'section') {
      return normalized === this.scopeRoot || normalized.startsWith(`${this.scopeRoot}/`) || normalized.startsWith(`${this.scopeRoot}-`);
    }

    return true;
  }

  private getScopeRoot(startPath: string): string {
    const normalized = this.normalizeStartPath(startPath);
    const parts = normalized.split('/').filter(Boolean);
    if (parts.length === 0) {
      return '/';
    }
    if (parts.length >= 4) {
      return `/${parts.slice(0, 4).join('/')}`;
    }
    return `/${parts.join('/')}`;
  }

  private getLowSignalReason(documentation: PageDocumentation, research: string): string | null {
    const minCanActions = this.config.docs?.minCanActions ?? 1;
    const minInteractiveElements = this.config.docs?.minInteractiveElements ?? 3;

    if (documentation.can.length >= minCanActions) {
      return null;
    }

    if ((documentation.interactions || []).length > 0) {
      return null;
    }

    const interactiveCount = this.countInteractiveElements(research);
    if (interactiveCount >= minInteractiveElements) {
      return null;
    }

    return `low-signal page: only ${documentation.can.length} proven actions and ${interactiveCount} interactive elements`;
  }

  private shouldIgnoreError(error: unknown): boolean {
    const ignoreErrors = this.config.docs?.ignoreErrors;
    if (ignoreErrors === undefined || ignoreErrors === true) return true;
    if (ignoreErrors === false) return false;

    const details = [error instanceof Error ? error.name : '', error instanceof Error ? error.message : String(error)];
    if (typeof error === 'object' && error && 'code' in error) {
      details.push(String(error.code));
    }
    const normalized = details
      .join(' ')
      .toLowerCase()
      .replaceAll(/[\W_]+/g, ' ');
    return ignoreErrors.some((pattern) => {
      const normalizedPattern = pattern
        .trim()
        .toLowerCase()
        .replaceAll(/[\W_]+/g, ' ');
      return normalizedPattern.length > 0 && normalized.includes(normalizedPattern);
    });
  }

  private countInteractiveElements(research: string): number {
    const matches = [...research.matchAll(/\((\d+) elements?\)/g)];
    return matches.reduce((sum, match) => sum + Number.parseInt(match[1], 10), 0);
  }

  private async savePageDocumentation(state: WebPageState, documentation: PageDocumentation, research: string): Promise<string> {
    const pagePath = this.getPageFilePath(state.url);
    const screenshots = await this.captureScreenshots(state, research, pagePath);
    const evidence = await this.captureEvidence(state, documentation, research, pagePath);
    writeFileSync(pagePath, renderPageDocumentation(state, documentation, screenshots, evidence), 'utf8');
    return pagePath;
  }

  private async captureScreenshots(state: WebPageState, research: string, pagePath: string): Promise<DocumentationScreenshot[]> {
    if (!this.shouldUseScreenshots()) {
      return [];
    }

    return captureDocumentationScreenshots(this.explorBot.getExplorer(), state, research, {
      pageFilePath: pagePath,
      screenshotsDir: this.getScreenshotsDir(),
      config: this.config,
    });
  }

  private async captureEvidence(state: WebPageState, documentation: PageDocumentation, research: string, pagePath: string): Promise<Array<DocumentationScreenshot | null>> {
    if (!this.shouldUseScreenshots()) {
      return documentation.can.map(() => null);
    }

    return captureEvidenceScreenshots(this.explorBot.getExplorer(), state, documentation, {
      pageFilePath: pagePath,
      screenshotsDir: this.getScreenshotsDir(),
      config: this.config,
      research,
    });
  }

  private saveIndex(startPath: string, pages: DocumentedPage[], skipped: SkippedPage[], maxPages: number): { indexPath: string; diagramPath: string } {
    const outputDir = this.configParser.getOutputDir();
    const indexPath = path.join(outputDir, 'index.md');
    const index = renderSpecIndex(outputDir, startPath, pages, skipped, maxPages);
    writeFileSync(indexPath, index, 'utf8');
    tag('data').log('docs', { path: indexPath, content: index });
    const diagramPath = path.join(outputDir, 'state-diagram.mmd');
    writeFileSync(diagramPath, renderMermaidBody(outputDir, pages), 'utf8');
    return { indexPath, diagramPath };
  }

  private getPagesDir(): string {
    return path.join(this.configParser.getOutputDir(), 'pages');
  }

  private getScreenshotsDir(): string {
    return path.join(this.configParser.getOutputDir(), 'screenshots');
  }

  private getPageFilePath(pageUrl: string): string {
    const normalized = normalizeUrl(pageUrl || '/');
    const baseName = sanitizeFilename(normalized || 'root');
    if (baseName) {
      return path.join(this.getPagesDir(), `${baseName}.md`);
    }
    return path.join(this.getPagesDir(), 'root.md');
  }

  private ensureDirectory(dirPath: string): void {
    if (existsSync(dirPath)) {
      return;
    }
    mkdirSync(dirPath, { recursive: true });
  }
}

interface DocbotOptions extends ExplorBotOptions {
  docsConfig?: string;
  startUrl?: string;
}

interface CollectOptions {
  maxPages?: number;
  collapseTemplatePages?: boolean;
  templateSimilarity?: number;
  sitemapUrls?: string[];
  prefer?: string[];
  budget?: TimeBudget;
}

interface CollectionResult {
  pages: DocumentedPage[];
  skipped: SkippedPage[];
  indexPath: string;
  diagramPath: string;
  outputDir: string;
}

export { DocBot };
export type { DocbotOptions, CollectOptions, CollectionResult, DocumentedPage, SkippedPage };
