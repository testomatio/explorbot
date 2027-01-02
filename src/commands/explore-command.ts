import figureSet from 'figures';
import type { Planner } from '../ai/planner.js';
import { getStyles } from '../ai/planner/styles.js';
import { type PageLink, type SubPageCandidate, plannedPagePatterns } from '../ai/planner/subpages.js';
import { outputPath } from '../config.js';
import { normalizeUrl } from '../state-manager.js';
import { Stats } from '../stats.js';
import { PRIORITY_ORDER, type Plan, type Test, TestResult } from '../test-plan.js';
import { browserErrorMessage } from '../utils/browser-errors.ts';
import { readDigestSections } from '../utils/change-digest.ts';
import { getCliName } from '../utils/cli-name.ts';
import { BlockedError, ErrorPageError, getStateErrorPageError } from '../utils/error-page.ts';
import { diffRequest } from '../utils/git-diff.ts';
import { tag } from '../utils/logger.js';
import { type NextStepSection, printNextSteps, relativeToCwd } from '../utils/next-steps.ts';
import { keepSiteUrls, readSitemap } from '../utils/sitemap.ts';
import { parseSpecPairs } from '../utils/spec.ts';
import { safeFilename } from '../utils/strings.ts';
import { DEADLINE_RESERVE_MS, DEADLINE_TEST_ALLOWANCE_MS } from '../utils/time-budget.ts';
import { UrlFilter } from '../utils/url-filter.ts';
import { extractStatePath, isSameHostFamily, matchesAnyPattern } from '../utils/url-matcher.ts';
import { type ArgumentCompletion, BaseCommand, type Suggestion } from './base-command.js';
import { PlanCommand } from './plan-command.js';

const MAX_SUB_PAGE_ATTEMPTS = 30;
const MAX_BLOCKED_PAGES = 3;
const DEFAULT_MAX_DEPTH = 3;

export class ExploreCommand extends BaseCommand {
  name = 'explore';
  description = 'Start web exploration on the current page, or on the URL given as the first argument';
  options = [
    { flags: '--max-tests <number>', description: 'Maximum number of tests to run' },
    { flags: '--max-duration <minutes>', description: 'Wall-clock budget in minutes; wraps up the session before the limit is hit' },
    { flags: '--focus <feature>', description: 'Focus area for exploration' },
    { flags: '--configure <spec>', description: 'Reuse spec: keys new|from|style|subpages|pick_by|priority, e.g. "new:25%;pick_by=random;priority=critical,high"' },
    { flags: '--dry-run', description: 'Mark picked tests as skipped without executing or generating new ones' },
    { flags: '--sitemap <source>', description: 'Explore every page listed in a sitemap (file path, URL, or - for stdin) instead of discovering sub-pages' },
    { flags: '--url-filter <spec>', description: 'Pick pages to explore: keys filter|exclude|limit, plus sort:priority|lastmod for a sitemap, e.g. "filter:/admin/*;exclude:/admin/logs/*;limit:20"' },
    { flags: '--prefer <patterns>', description: 'URL patterns of deep pages to explore first (comma-separated), e.g. "**/launch,/settings/*"; Explorbot navigates to a matching page by itself' },
    { flags: '--max-depth <number>', description: 'How many page levels below the start page sub-page discovery may follow, counting both pages tests land on and links on explored pages. Default: 3' },
    { flags: '--diff [base]', description: "Explore the pages changed on the current branch first: a git ref (default: origin's default branch) or a change digest file" },
    { flags: '--from <branch>', description: 'With --diff: branch with the changes (default: what is checked out)' },
  ];
  suggestions: Suggestion[] = [
    { command: 'navigate <page>', hint: 'go to another page' },
    { command: 'research', hint: 'analyze current page' },
    { command: 'plan <feature>', hint: 'plan testing' },
  ];

  maxTests?: number;
  maxDurationMinutes?: number;
  hardDeadlineAt?: number;
  dryRun = false;
  sitemapUrls?: string[];
  urlFilter = new UrlFilter();
  prefer: string[] = [];
  maxDepth = DEFAULT_MAX_DEPTH;
  private testsRun = 0;
  private deadlineLogged = false;
  private completedPlans: Plan[] = [];
  private failedSubPages = new Set<string>();
  private oldTestRefs = new Set<Test>();
  private priorityFilter?: Set<string>;
  private pageLinks: PageLink[] = [];
  private pageDepths = new Map<string, number>();

  private getCurrentPageUrl(): string | undefined {
    const state = this.explorBot.stateManager().getCurrentState();
    return state?.fullUrl || state?.url;
  }

  async execute(args: string): Promise<void> {
    const { opts, args: remaining } = this.parseArgs(args);
    if (opts.maxTests) {
      this.maxTests = Number.parseInt(opts.maxTests as string, 10);
    }
    if (opts.maxDuration) {
      this.maxDurationMinutes = Number.parseInt(opts.maxDuration as string, 10);
    }
    if (opts.urlFilter) this.urlFilter = new UrlFilter(opts.urlFilter as string);
    if (opts.sitemap) this.sitemapUrls = await readSitemap(opts.sitemap as string, this.urlFilter);
    if (this.hardDeadlineAt == null && this.maxDurationMinutes != null) {
      this.hardDeadlineAt = Date.now() + this.maxDurationMinutes * 60_000 - DEADLINE_RESERVE_MS;
    }

    const [target] = remaining;
    if (target?.startsWith('/') || target?.startsWith('http://') || target?.startsWith('https://')) {
      remaining.shift();
      await this.explorBot.visit(target);
    }

    const feature = (opts.focus as string) || remaining.join(' ') || undefined;
    const cfg = this.parseConfigure(opts.configure as string | undefined);
    if (cfg.priorities) this.priorityFilter = new Set(cfg.priorities);
    if (opts.dryRun) this.dryRun = true;
    if (opts.maxDepth) this.maxDepth = Number.parseInt(opts.maxDepth as string, 10);
    else if (this.maxDepth === DEFAULT_MAX_DEPTH) this.maxDepth = this.explorBot.getConfig().explore?.maxDepth ?? DEFAULT_MAX_DEPTH;
    if (this.dryRun) tag('info').log('Dry-run mode: planner runs to discover new tests; test execution is skipped');
    Stats.mode ??= 'explore';
    Stats.focus ??= feature;
    const mainUrl = this.getCurrentPageUrl();
    if (opts.prefer) this.prefer = splitPatterns(opts.prefer as string);
    if (!this.prefer.length) this.prefer = [...(this.explorBot.getConfig().explore?.prefer ?? [])];
    this.prefer = [...new Set([...(await this.changedRoutes(opts.diff, opts.from as string | undefined)), ...this.prefer, ...this.rememberedPatterns(mainUrl)])];
    if (mainUrl) this.pageDepths.set(normalizeUrl(mainUrl), 0);
    const startState = this.explorBot.stateManager().getCurrentState();
    const error = getStateErrorPageError(this.explorBot.stateManager().getCurrentState());
    if (error && !this.sitemapUrls) {
      tag('warning').log(error.message);
      return;
    }

    try {
      if (this.sitemapUrls) {
        await this.runSitemapMode(this.sitemapUrls, feature, cfg.styles);
      } else if (cfg.enabled) {
        await this.runReuseMode(mainUrl, feature, cfg);
      } else {
        await this.runFreshMode(mainUrl, feature, cfg.styles);
      }

      if (this.explorBot.stateManager().isPageBlocked(startState)) {
        tag('error').log(`Start page ${startState?.url} is blocked, nothing to explore`, { emphasize: true });
        this.printNextSteps();
        return;
      }

      const mainPlan = this.completedPlans[0];
      if (mainPlan) this.explorBot.setCurrentPlan(mainPlan);
      if (this.dryRun) {
        this.printResults();
        return;
      }
      if (mainUrl) await this.explorBot.visit(mainUrl).catch((err) => tag('warning').log(`Could not return to ${mainUrl}: ${browserErrorMessage(err)}`));
      const savedPath = this.explorBot.savePlans(this.completedPlans);
      this.printResults();
      this.printNextSteps(savedPath);
    } finally {
      if (!this.dryRun) await this.explorBot.printSessionAnalysis();
    }
  }

  completeArguments(): ArgumentCompletion[] {
    return this.explorBot
      .stateManager()
      .getKnownUrls()
      .map((url) => ({ value: url }));
  }

  private originLabel(test: Test): string {
    return this.oldTestRefs.has(test) ? 'OLD' : 'NEW';
  }

  private printPreview(label: string, tests: Test[]): void {
    if (tests.length === 0) return;
    const lines = [label];
    for (let i = 0; i < tests.length; i++) {
      const t = tests[i];
      lines.push(`  ${String(i + 1).padStart(2)}. [${this.originLabel(t)}] [${t.priority.padEnd(9)}] ${t.scenario}`);
    }
    tag('multiline').log(lines.join('\n'), { maxLines: 24 });
  }

  private async runFreshMode(mainUrl: string | undefined, feature: string | undefined, styles?: string[]): Promise<void> {
    await this.explorePreferredPages(mainUrl, styles);
    await this.runAllStyles(mainUrl, feature, undefined, styles);
    this.rememberCurrentPlan();
    const mainPlan = this.explorBot.getCurrentPlan();
    if (!mainPlan) return;

    if (this.isLimitReached()) return;
    if (feature) return;

    await this.discoverNewSubPages(mainPlan, mainUrl, styles, new Set());
  }

  private async runSitemapMode(sitemapUrls: string[], feature: string | undefined, styles?: string[]): Promise<void> {
    const urls = keepSiteUrls(sitemapUrls, this.explorBot.getConfig().playwright.url);
    tag('info').log(`Sitemap: ${urls.length} page(s) to explore`);
    await this.explorePreferredPages(this.getCurrentPageUrl(), styles);
    for (const url of urls) {
      if (this.isLimitReached()) break;
      tag('info').log(`Exploring sitemap page: ${url}`);
      try {
        await this.explorePage(url, feature, undefined, styles);
      } catch (err) {
        tag('warning').log(`Sitemap page exploration failed: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  private async runReuseMode(mainUrl: string | undefined, feature: string | undefined, cfg: ConfigureSpec): Promise<void> {
    const filename = cfg.fromPath || this.explorBot.generatePlanFilename(feature);

    let loadedPlans: Plan[] = [];
    try {
      loadedPlans = this.explorBot.loadPlans(filename);
    } catch (err) {
      tag('warning').log(`Reuse plan not found (${err instanceof Error ? err.message : err}); falling back to fresh planning`);
      await this.runFreshMode(mainUrl, feature, cfg.styles);
      return;
    }

    if (loadedPlans.length === 0) {
      tag('warning').log('Reuse plan empty; falling back to fresh planning');
      await this.runFreshMode(mainUrl, feature, cfg.styles);
      return;
    }

    const mainPlan = loadedPlans[0];
    const subPlans = loadedPlans.slice(1);

    const totalCap = this.maxTests ?? Number.POSITIVE_INFINITY;
    let newQuota = Number.POSITIVE_INFINITY;
    let oldQuota = Number.POSITIVE_INFINITY;
    if (Number.isFinite(totalCap)) {
      newQuota = Math.round(totalCap * cfg.newRatio);
      oldQuota = Math.max(0, totalCap - newQuota);
    }

    for (const p of loadedPlans) {
      for (const t of p.tests) this.oldTestRefs.add(t);
    }

    const allOldTests = loadedPlans.flatMap((p) => p.tests.filter((t) => t.status === 'pending'));
    let matchingOldTests: Test[] = allOldTests;
    if (cfg.styles) {
      matchingOldTests = matchingOldTests.filter((t) => !t.style || cfg.styles!.includes(t.style));
    }
    if (this.priorityFilter) {
      matchingOldTests = matchingOldTests.filter((t) => this.priorityFilter!.has(t.priority));
    }
    const pickBy = cfg.pickBy ?? 'priority';
    const orderedOldTests = matchingOldTests.slice();
    if (pickBy === 'priority') {
      orderedOldTests.sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 99) - (PRIORITY_ORDER[b.priority] ?? 99));
    } else if (pickBy === 'random') {
      for (let i = orderedOldTests.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [orderedOldTests[i], orderedOldTests[j]] = [orderedOldTests[j], orderedOldTests[i]];
      }
    }

    let pickCount = orderedOldTests.length;
    if (Number.isFinite(oldQuota)) pickCount = Math.min(oldQuota, orderedOldTests.length);
    const picked = orderedOldTests.slice(0, pickCount);
    const pickedSet = new Set(picked);

    for (const t of allOldTests) {
      if (!pickedSet.has(t)) t.enabled = false;
    }

    let newQuotaLabel = 'unlimited';
    if (Number.isFinite(newQuota)) newQuotaLabel = String(newQuota);
    let priorityNote = '';
    if (this.priorityFilter) priorityNote = `, priority=[${[...this.priorityFilter].join(',')}]`;
    tag('info').log(`Reuse: loaded ${allOldTests.length} old test(s), running ${picked.length} (pick_by=${pickBy}${priorityNote}), reserving ${newQuotaLabel} for new`);

    const planner = this.explorBot.agentPlanner();
    for (const p of loadedPlans) planner.registerPlanInSession(p);

    this.completedPlans.push(...loadedPlans);

    this.printPreview(`Picked old tests (${picked.length}):`, picked);

    await this.explorePreferredPages(mainUrl, cfg.styles);

    let currentPlanRef: Plan | undefined;
    for (const test of picked) {
      if (this.isLimitReached()) break;
      const owningPlan = test.plan;
      if (owningPlan && owningPlan !== currentPlanRef) {
        this.explorBot.setCurrentPlan(owningPlan);
        if (owningPlan.url && !this.dryRun) await this.explorBot.visit(owningPlan.url);
        currentPlanRef = owningPlan;
      }
      await this.runOneTest(test);
    }

    if (this.isLimitReached() || newQuota <= 0) return;

    const subpagesMode = cfg.subpages || 'both';

    if (mainUrl && !this.dryRun) {
      await this.explorBot.visit(mainUrl);
      this.rememberLinks(mainUrl);
    }
    await this.replanAndRun(mainUrl, feature, mainPlan, cfg.styles);

    if (this.isLimitReached()) return;

    if (subpagesMode === 'same' || subpagesMode === 'both') {
      for (const subPlan of subPlans) {
        if (this.isLimitReached()) break;
        if (!subPlan.url) continue;
        if (!this.urlFilter.admit(subPlan.url)) continue;
        try {
          if (!this.dryRun) await this.explorBot.visit(subPlan.url);
          await this.replanAndRun(subPlan.url, undefined, subPlan, cfg.styles);
        } catch (err) {
          this.failedSubPages.add(normalizeUrl(subPlan.url));
          tag('warning').log(`Sub-page re-planning failed: ${err instanceof Error ? err.message : err}`);
        }
      }
    }

    if (this.isLimitReached()) return;

    if (subpagesMode === 'new' || subpagesMode === 'both') {
      const knownUrls = new Set<string>();
      for (const p of loadedPlans) {
        if (p.url) knownUrls.add(normalizeUrl(p.url));
      }
      await this.discoverNewSubPages(mainPlan, mainUrl, cfg.styles, knownUrls);
    }
  }

  private async explorePreferredPages(mainUrl: string | undefined, styles: string[] | undefined): Promise<void> {
    if (!this.prefer.length) return;
    const navigator = this.explorBot.agentNavigator();
    for (const pattern of this.prefer) {
      if (this.isLimitReached()) return;
      if (this.isPatternCovered(pattern)) continue;

      const reached = await navigator.reach(pattern);
      if (!reached.reached || !reached.url) {
        tag('warning').log(`Could not reach a page matching ${pattern}: ${reached.reason || 'no path found'}`);
        continue;
      }
      tag('info').log(`Exploring preferred page: ${reached.url} (${pattern})`);
      this.pageDepths.set(normalizeUrl(reached.url), 1);
      try {
        await this.explorePage(reached.url, undefined, undefined, styles);
      } catch (err) {
        tag('warning').log(`Preferred page exploration failed: ${err instanceof Error ? err.message : err}`);
      }
      if (mainUrl && !this.dryRun) await this.explorBot.visit(mainUrl).catch((err) => tag('warning').log(`Could not return to ${mainUrl}: ${browserErrorMessage(err)}`));
    }
  }

  private async changedRoutes(diff: string | boolean | undefined, from?: string): Promise<string[]> {
    let source = diffRequest.source;
    if (diff) source = '';
    if (typeof diff === 'string') source = diff;
    if (typeof source !== 'string') return [];
    const { DiffCommand } = await import('./diff-command.js');
    const digest = await new DiffCommand(this.explorBot).resolveDigest(source, from);
    if (!digest) return [];
    const routes = readDigestSections(digest.markdown)
      .filter((section) => section.target === 'web')
      .flatMap((section) => section.routes);
    if (routes.length) tag('info').log(`Changed pages to explore first: ${routes.join(', ')}`);
    return routes;
  }

  private isPatternCovered(pattern: string): boolean {
    const planner = this.explorBot.agentPlanner();
    for (const url of this.explorBot.stateManager().getAllVisitedUrls()) {
      if (matchesAnyPattern([pattern], url) && planner.findSimilarPlan(url)) return true;
    }
    return false;
  }

  private rememberedPatterns(mainUrl: string | undefined): string[] {
    const patterns = plannedPagePatterns(this.explorBot.getPlansDir()).filter((pattern) => !matchesAnyPattern([pattern], mainUrl || ''));
    if (patterns.length) tag('info').log(`Deep pages remembered from earlier runs: ${patterns.join(', ')}`);
    return patterns;
  }

  private collectSubPageCandidates(planner: Planner, mainPlan: Plan, currentUrl: string): SubPageCandidate[] {
    const seen = new Set<string>();
    const collected: SubPageCandidate[] = [];
    for (const plan of [mainPlan, ...this.completedPlans.filter((p) => p !== mainPlan)]) {
      if (!plan.url) continue;
      const opts = { prefer: this.prefer, links: this.pageLinks, depth: this.pageDepths.get(normalizeUrl(plan.url || '')) ?? 0 };
      for (const candidate of planner.collectSubPageCandidates(plan, currentUrl, opts)) {
        const norm = normalizeUrl(candidate.url);
        if (seen.has(norm)) continue;
        seen.add(norm);
        collected.push(candidate);
      }
    }
    return collected;
  }

  private rememberLinks(pageUrl: string): void {
    const state = this.explorBot.stateManager().getCurrentState();
    const depth = this.pageDepths.get(normalizeUrl(pageUrl)) ?? 0;
    const baseUrl = this.explorBot.getConfig().playwright?.url || '';
    const known = new Set(this.pageLinks.map((link) => link.url));
    for (const link of state?.links || []) {
      const url = extractStatePath(link.url);
      if (!url.startsWith('/')) continue;
      if (URL.parse(link.url) && !isSameHostFamily(link.url, baseUrl)) continue;
      if (known.has(url)) continue;
      known.add(url);
      this.pageLinks.push({ url, title: link.title, depth });
    }
  }

  private async discoverNewSubPages(mainPlan: Plan, mainUrl: string | undefined, styles: string[] | undefined, knownUrls: Set<string>): Promise<void> {
    const planner = this.explorBot.agentPlanner();
    let attempts = 0;
    while (attempts < MAX_SUB_PAGE_ATTEMPTS) {
      attempts++;
      if (this.isLimitReached()) break;

      const candidates = this.collectSubPageCandidates(planner, mainPlan, mainUrl || '/').filter((c) => {
        const norm = normalizeUrl(c.url);
        return c.depth <= this.maxDepth && !this.failedSubPages.has(norm) && !knownUrls.has(norm) && this.urlFilter.allows(c.url);
      });
      if (candidates.length === 0) break;

      const preferred = candidates.find((c) => matchesAnyPattern(this.prefer, c.url));
      const pick = preferred ? { url: preferred.url, reason: `matches preferred pattern ${this.prefer.join(', ')}` } : await planner.pickNextSubPage(candidates);
      if (!pick) break;
      if (!this.urlFilter.admit(pick.url)) break;

      tag('info').log(`Exploring sub-page: ${pick.url} (${pick.reason})`);
      this.pageDepths.set(normalizeUrl(pick.url), candidates.find((c) => c.url === pick.url)?.depth ?? 1);
      try {
        const explored = await this.explorePage(pick.url, undefined, mainPlan, styles);
        if (!explored) {
          this.failedSubPages.add(normalizeUrl(pick.url));
          continue;
        }
        knownUrls.add(normalizeUrl(pick.url));
      } catch (err) {
        this.failedSubPages.add(normalizeUrl(pick.url));
        tag('warning').log(`Sub-page exploration failed: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  private async explorePage(url: string, feature: string | undefined, parentPlan: Plan | undefined, styles?: string[]): Promise<boolean> {
    await this.explorBot.visit(url);
    const errorPage = getStateErrorPageError(this.explorBot.stateManager().getCurrentState());
    if (errorPage) {
      tag('warning').log(`Skipping page: ${errorPage.message}`);
      return false;
    }
    if (this.skipBlockedPage()) return false;
    await this.runAllStyles(url, feature, parentPlan, styles);
    const plan = this.explorBot.getCurrentPlan();
    if (plan?.tests.length && !this.completedPlans.includes(plan)) {
      this.completedPlans.push(plan);
    }
    return true;
  }

  private async replanAndRun(pageUrl: string | undefined, feature: string | undefined, existingPlan: Plan, styles?: string[]): Promise<void> {
    const styleList = styles ?? Object.keys(getStyles());
    for (const style of styleList) {
      if (this.isLimitReached()) break;
      this.explorBot.setCurrentPlan(existingPlan);
      const opts: { fresh: boolean; style: string; noSave?: boolean } = { fresh: false, style };
      if (this.dryRun) opts.noSave = true;
      await this.planWithRetry(feature, opts, pageUrl);
      if (this.skipBlockedPage()) return;
      await this.runPendingTests();
    }
  }

  private async runAllStyles(pageUrl?: string, feature?: string, parentPlan?: Plan, styles?: string[]): Promise<void> {
    if (pageUrl) this.rememberLinks(pageUrl);
    const styleList = styles ?? Object.keys(getStyles());
    let fresh = true;
    for (const style of styleList) {
      if (this.isLimitReached()) break;
      if (!fresh && pageUrl && !this.dryRun) {
        await this.explorBot.visit(pageUrl);
      }
      const opts: { fresh: boolean; style: string; extend?: Plan; noSave?: boolean } = { fresh, style };
      if (fresh && parentPlan) opts.extend = parentPlan;
      if (this.dryRun) opts.noSave = true;
      await this.planWithRetry(feature, opts, pageUrl);
      if (this.skipBlockedPage()) return;
      const plan = this.explorBot.getCurrentPlan();
      if (plan && plan.tests.length === 0) {
        tag('warning').log('Nothing to test on this page, moving on');
        return;
      }
      await this.runPendingTests();
      this.rememberCurrentPlan();
      fresh = false;
    }
  }

  private rememberCurrentPlan(): void {
    const plan = this.explorBot.getCurrentPlan();
    if (!plan) return;
    if (this.completedPlans.includes(plan)) return;
    if (plan.tests.every((test) => test.startTime == null)) return;
    this.completedPlans.push(plan);
  }

  private async planWithRetry(feature: string | undefined, opts: { fresh: boolean; style: string; extend?: Plan; noSave?: boolean }, pageUrl?: string): Promise<void> {
    const before = new Set(this.explorBot.getCurrentPlan()?.tests ?? []);

    await this.explorBot.plan(feature, opts);
    if (this.explorBot.lastPlanError instanceof BlockedError) return;
    if (this.explorBot.lastPlanError) {
      if (this.explorBot.lastPlanError instanceof ErrorPageError) {
        throw this.explorBot.lastPlanError;
      }
      tag('info').log(`Retrying planning style '${opts.style}'...`);
      if (pageUrl && !this.dryRun) await this.explorBot.visit(pageUrl);
      await this.explorBot.plan(feature, opts);
      if (this.explorBot.lastPlanError) {
        tag('warning').log(`Planning style '${opts.style}' failed after retry, skipping`);
        return;
      }
    }

    this.printAddedTests(before, opts.style, pageUrl);
  }

  private printAddedTests(before: Set<Test>, style: string, pageUrl?: string): number {
    const added = this.explorBot.getCurrentPlan()?.tests.filter((t) => !before.has(t)) ?? [];
    if (added.length === 0) return 0;
    const urlNote = pageUrl ? ` for ${pageUrl}` : '';
    this.printPreview(`Planner added ${added.length} new test(s) [style=${style}]${urlNote}:`, added);
    return added.length;
  }

  private parseConfigure(raw: string | undefined): ConfigureSpec {
    const cfg: ConfigureSpec = { enabled: false, newRatio: 1.0 };
    if (!raw) return cfg;

    const allStyles = Object.keys(getStyles());
    const validSubpages = new Set(['none', 'same', 'new', 'both']);
    let hasReuseSignal = false;

    for (const { key, value } of parseSpecPairs(raw)) {
      if (key === 'new') {
        const ratio = parseRatio(value);
        if (ratio == null) {
          tag('warning').log(`Ignoring invalid 'new' value: ${value}`);
          continue;
        }
        cfg.newRatio = ratio;
        hasReuseSignal = true;
        continue;
      }
      if (key === 'from') {
        cfg.fromPath = value;
        hasReuseSignal = true;
        continue;
      }
      if (key === 'style' || key === 'styles') {
        const requested = value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const valid: string[] = [];
        for (const s of requested) {
          if (allStyles.includes(s)) {
            valid.push(s);
            continue;
          }
          tag('warning').log(`Unknown planning style: ${s}`);
        }
        if (valid.length) cfg.styles = valid;
        continue;
      }
      if (key === 'subpages') {
        if (!validSubpages.has(value)) {
          tag('warning').log(`Ignoring invalid 'subpages' value: ${value}`);
          continue;
        }
        cfg.subpages = value as ConfigureSpec['subpages'];
        continue;
      }
      if (key === 'pick_by' || key === 'pickby' || key === 'pick-by') {
        if (value === 'priority' || value === 'random' || value === 'index') {
          cfg.pickBy = value;
          continue;
        }
        tag('warning').log(`Ignoring invalid 'pick_by' value: ${value} (use priority|random|index)`);
        continue;
      }
      if (key === 'priority' || key === 'priorities') {
        const requested = value
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const valid: string[] = [];
        for (const p of requested) {
          if (p in PRIORITY_ORDER) {
            valid.push(p);
            continue;
          }
          tag('warning').log(`Unknown priority: ${p} (use ${Object.keys(PRIORITY_ORDER).join('|')})`);
        }
        if (valid.length) cfg.priorities = valid;
        continue;
      }
      tag('warning').log(`Unknown configure key: ${key}`);
    }

    cfg.enabled = hasReuseSignal;
    return cfg;
  }

  private printResults(): void {
    const allTests = this.completedPlans.flatMap((plan) => plan.tests.filter((t) => t.startTime != null).map((test) => ({ test, planTitle: plan.title }))).sort((a, b) => (a.test.startTime ?? 0) - (b.test.startTime ?? 0));

    if (allTests.length === 0) return;

    const hasSubPages = new Set(this.completedPlans.map((plan) => plan.title)).size > 1;
    const hasOrigin = this.oldTestRefs.size > 0;
    const completed = allTests.map(({ test, planTitle }, index) => {
      const durationMs = test.getDurationMs();
      const duration = durationMs != null ? `${(durationMs / 1000).toFixed(1)}s` : '-';
      let status = 'failed';
      if (test.isSuccessful) status = 'passed';
      else if (test.isSkipped) status = 'skipped';
      return {
        index: index + 1,
        status,
        title: test.scenario.replace(/\s+/g, ' ').trim(),
        priority: test.priority,
        duration,
        durationMs: durationMs ?? 0,
        steps: Object.keys(test.notes).length,
        origin: hasOrigin ? this.originLabel(test) : '',
        planTitle: hasSubPages ? planTitle : '',
      };
    });
    const passed = completed.filter((t) => t.status === 'passed').length;
    const failed = completed.filter((t) => t.status === 'failed').length;
    const skipped = completed.filter((t) => t.status === 'skipped').length;
    const totalSeconds = completed.reduce((sum, t) => sum + t.durationMs, 0) / 1000;
    const lines = [`Results: ${passed} passed, ${failed} failed, ${skipped} skipped - ${formatDuration(totalSeconds)}`];

    const failedTests = completed.filter((t) => t.status === 'failed');
    if (failedTests.length > 0) {
      lines.push('', 'Failed tests:');
      for (const test of failedTests) {
        lines.push(`  #${test.index} [${test.priority}] ${test.title} (${test.duration}, ${test.steps} steps)`);
      }
    }

    const slowTests = completed
      .filter((t) => t.durationMs >= 1000)
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, 3);
    if (slowTests.length > 0) {
      lines.push('', 'Slowest tests:');
      for (const test of slowTests) {
        lines.push(`  #${test.index} ${test.duration} - ${test.title}`);
      }
    }

    const detailLines = completed
      .map((test) => {
        const details = [test.origin, test.planTitle].filter(Boolean).join(' - ');
        return details ? `  #${test.index} ${details}` : '';
      })
      .filter(Boolean);
    if (detailLines.length > 0) {
      lines.push('', 'Details:');
      lines.push(...detailLines);
    }

    tag('multiline').log(lines.join('\n'));
    tag('info').log(`${figureSet.tick} ${allTests.length} tests completed`);
  }

  private printNextSteps(savedPlanPath?: string | null): void {
    const cli = getCliName();
    const sections: NextStepSection[] = [];

    if (savedPlanPath) {
      sections.push(PlanCommand.planSection(savedPlanPath));
    }

    const savedFiles = this.explorBot.agentHistorian().getSavedFiles();
    const screencasts = savedFiles.filter((f) => f.endsWith('.webm'));
    const testFiles = savedFiles.filter((f) => !f.endsWith('.webm'));

    if (testFiles.length > 0) {
      const commands = testFiles.map((f) => ({ label: '', command: `${cli} rerun ${relativeToCwd(f)}` }));
      commands.push({ label: 'List tests', command: `${cli} runs` });
      sections.push({
        label: `Generated tests (${testFiles.length})`,
        commands,
      });
    }

    if (screencasts.length > 0) {
      const screencastDir = relativeToCwd(outputPath('screencasts'));
      const commands = [{ label: 'Folder', command: screencastDir }];
      const planSlugs = [...new Set(this.completedPlans.map((p) => safeFilename(p.title)).filter(Boolean))];
      for (const slug of planSlugs) {
        commands.push({ label: 'Browse plan', command: `ls ${screencastDir}/${slug}-*` });
      }
      sections.push({
        label: `Screencasts (${screencasts.length})`,
        commands,
      });
    }

    for (const page of this.explorBot.stateManager().getBlockedPages()) {
      let commands = [{ label: 'Knowledge for this page did not unblock it, update it', command: `${cli} learn ${page.url} "<facts>"` }];
      if (!this.explorBot.knowledgeTracker().getMatchingKnowledge(page.url).length) {
        commands = [
          { label: 'Pass credentials for this run', command: `${cli} explore ${page.url} --auth '<credentials>'` },
          { label: 'Or save them as knowledge', command: `${cli} learn ${page.url} "<credentials>"` },
        ];
      }
      sections.push({ label: `Blocked ${page.url}: ${page.reason}`, commands });
    }

    if (!this.completedPlans.length) {
      printNextSteps(sections);
      return;
    }

    sections.push({
      label: 'Explore more',
      commands: [
        { label: 'Whole site', command: `${cli} explore /` },
        { label: 'Docs', command: 'https://testomat.ai/docs/explorbot' },
      ],
    });

    printNextSteps(sections);
  }

  private skipBlockedTest(test: Test, error: unknown): void {
    if (!(error instanceof BlockedError)) throw error;
    tag('warning').log(`Skipping test: ${error.message}`);
    test.start();
    test.addNote(error.message, TestResult.SKIPPED);
    test.finish(TestResult.SKIPPED);
  }

  private skipBlockedPage(): boolean {
    const stateManager = this.explorBot.stateManager();
    const state = stateManager.getCurrentState();
    if (!state || !stateManager.isPageBlocked(state)) return false;
    const reason = 'matches a blocked page';
    stateManager.markBlocked(state, reason);
    tag('warning').log(`Skipping page ${state.url}: ${reason}`, { emphasize: true });
    if (stateManager.getBlockedPages().length >= MAX_BLOCKED_PAGES) tag('warning').log(`${MAX_BLOCKED_PAGES} blocked pages met, stopping exploration`);
    return true;
  }

  private isLimitReached(): boolean {
    if (this.maxTests != null && this.testsRun >= this.maxTests) return true;
    if (this.explorBot.stateManager().getBlockedPages().length >= MAX_BLOCKED_PAGES) return true;
    return this.isDeadlineReached();
  }

  private isDeadlineReached(): boolean {
    if (this.hardDeadlineAt == null) return false;
    if (Date.now() < this.hardDeadlineAt - DEADLINE_TEST_ALLOWANCE_MS) return false;
    if (!this.deadlineLogged) {
      this.deadlineLogged = true;
      tag('info').log(`Time budget reached after ${this.testsRun} test(s): stopping new work and finishing the session`);
    }
    return true;
  }

  private async runPendingTests(): Promise<void> {
    const plan = this.explorBot.getCurrentPlan();
    if (!plan) return;
    if (this.priorityFilter) {
      for (const t of plan.getPendingTests()) {
        if (!this.priorityFilter.has(t.priority)) t.enabled = false;
      }
    }
    for (const test of plan.getPendingTests()) {
      if (this.isLimitReached()) break;
      await this.runOneTest(test);
    }
  }

  private async runOneTest(test: Test): Promise<void> {
    if (this.dryRun) {
      test.start();
      test.finish(TestResult.SKIPPED);
    } else {
      const run = () => this.explorBot.agentTester().test(test, { deadline: this.hardDeadlineAt });
      await run()
        .catch(async (err) => {
          if (!(await this.explorBot.agentCaptain().resolveBlocker(err, () => this.explorBot.agentNavigator().isOn(test.startUrl)))) throw err;
          return run();
        })
        .catch((err) => this.skipBlockedTest(test, err));
    }
    this.testsRun++;
  }
}

interface ConfigureSpec {
  enabled: boolean;
  newRatio: number;
  fromPath?: string;
  styles?: string[];
  subpages?: 'none' | 'same' | 'new' | 'both';
  pickBy?: 'priority' | 'random' | 'index';
  priorities?: string[];
}

export function splitPatterns(raw?: string): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
}

function parseRatio(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith('%')) {
    const n = Number.parseFloat(trimmed.slice(0, -1));
    if (Number.isNaN(n) || n < 0 || n > 100) return null;
    return n / 100;
  }
  const n = Number.parseFloat(trimmed);
  if (Number.isNaN(n) || n < 0 || n > 1) return null;
  return n;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}m ${remainingSeconds}s`;
}
