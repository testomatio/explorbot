import path from 'node:path';
import dedent from 'dedent';
import { ConfigParser } from '../config.js';
import { Plan } from '../test-plan.js';
import { browserErrorMessage } from '../utils/browser-errors.ts';
import { type ChangeDigest, type DigestSection, readDigestSections, readDigestSummary } from '../utils/change-digest.ts';
import { getStateErrorPageError } from '../utils/error-page.ts';
import { diffRequest } from '../utils/git-diff.ts';
import { tag } from '../utils/logger.js';
import { jsonToTable } from '../utils/markdown-parser.js';
import { isSamePageFamily, isUrlPattern, matchesAnyPattern } from '../utils/url-matcher.ts';
import { DiffCommand } from './diff-command.js';
import { PlanCommand } from './plan-command.js';

const DEFAULT_MAX_PAGES = 8;
const NO_ROUTE = '—';

export class DiffPlanCommand extends PlanCommand {
  description = 'Plan testing for the code changes of the current branch';

  async execute(args: string): Promise<void> {
    const { opts } = this.parseArgs(args);
    let source = diffRequest.source;
    if (typeof opts.diff === 'string') source = opts.diff;

    const digest = await new DiffCommand(this.explorBot).resolveDigest(source, opts.from as string | undefined);
    if (!digest) return;
    const sections = readDigestSections(digest.markdown);
    if (!sections.some((section) => section.target === 'web')) {
      tag('info').log('No web changes in the change digest: nothing to plan in the browser');
      return;
    }
    await this.explorBot.start();
    if (!this.explorBot.getCurrentState()?.url) await this.explorBot.visitInitialState();

    const startUrl = this.explorBot.getCurrentState()?.url || ConfigParser.getInstance().resolveTargetPath(this.explorBot.getOptions().from);
    let maxPages = DEFAULT_MAX_PAGES;
    if (opts.maxPages) maxPages = Number.parseInt(opts.maxPages as string, 10);
    const focus = opts.focus as string | undefined;
    const planOptions = { style: opts.style as string, ...this.testCounts(opts) };

    const summary = readDigestSummary(digest.markdown);
    const rows: Record<string, string>[] = [];
    const plans: Plan[] = [];
    const unreached: { route: string; reason: string; sections: DigestSection[] }[] = [];

    for (const [index, page] of groupRoutes(sections).entries()) {
      if (index >= maxPages) {
        for (const section of page.sections) rows.push({ Change: section.title, Route: page.route, Result: `not planned: over the limit of ${maxPages} pages (--max-pages)` });
        continue;
      }
      const reached = await this.reachRoute(page.route, startUrl);
      if (!reached.url) {
        unreached.push({ route: page.route, reason: reached.reason || 'no path found', sections: page.sections });
        continue;
      }
      tag('info').log(`Planning changed page ${reached.url} (${page.route})`);
      const plan = await this.explorBot.plan(focus, { ...planOptions, fresh: true, noSave: true, codeChanges: joinSections(page.sections, summary) });
      if (plan && !plans.includes(plan)) plans.push(plan);
      for (const section of page.sections) rows.push({ Change: section.title, Route: page.route, Result: `reached: ${reached.url} — ${plan?.tests.length || 0} tests` });
    }

    const unrouted = sections.filter((section) => section.target === 'web' && section.routes.length === 0);
    if (unreached.length > 0 || unrouted.length > 0) {
      const targetPages = unreached.map((page) => `### ${page.route}\n\n${joinSections(page.sections)}`).join('\n\n');
      await this.explorBot.visit(startUrl).catch((error) => tag('warning').log(`Could not return to ${startUrl}: ${browserErrorMessage(error)}`));
      const plan = await this.explorBot.plan(focus, { ...planOptions, fresh: true, noSave: true, codeChanges: joinSections(unrouted, summary), targetPages });
      if (plan && !plans.includes(plan)) plans.push(plan);
      const count = plan?.tests.length || 0;
      for (const page of unreached) {
        for (const section of page.sections) rows.push({ Change: section.title, Route: page.route, Result: `not reached: ${page.reason} — ${count} tests start from ${startUrl}` });
      }
      for (const section of unrouted) rows.push({ Change: section.title, Route: NO_ROUTE, Result: `no route found — ${count} tests start from ${startUrl}` });
    }

    for (const section of sections.filter((section) => section.target === 'api')) {
      rows.push({ Change: section.title, Route: section.routes.join(', ') || NO_ROUTE, Result: 'not planned: API only, no caller in the UI — explorbot api covers it' });
    }

    const unmapped = unrouted.length + sections.filter((section) => section.target === 'api').length;
    if (unmapped > 0 && !this.hasSpec()) {
      tag('info').log(`${unmapped} changes could not be mapped to a page — a spec bundle (explorbot docs collect, then --spec) would let them be placed`);
    }

    const routeCheck = jsonToTable(rows, ['Change', 'Route', 'Result']);
    if (plans.length === 0) {
      const empty = new Plan('Changes under review');
      empty.url = startUrl;
      plans.push(empty);
    }
    plans[0].description = describeChanges(digest, summary, routeCheck);
    this.explorBot.savePlans(plans, this.explorBot.generatePlanFilename(undefined, digest.origin));

    tag('multiline').log(`Route check\n\n${routeCheck}`);
    const testCount = plans.reduce((sum, plan) => sum + plan.tests.length, 0);
    if (testCount === 0) {
      tag('info').log('Nothing to test in the browser for these changes — the plan file holds the route check');
      return;
    }
    tag('success').log(`Planned ${testCount} tests on ${plans.length} pages for the code changes`);
    this.printNextSteps();
  }

  private async reachRoute(route: string, startUrl: string): Promise<{ url?: string; reason?: string }> {
    const target = ConfigParser.getInstance().resolveTargetPath(route);
    const isPattern = isUrlPattern(route);
    let entry = route;
    if (isPattern) entry = startUrl;
    try {
      await this.explorBot.visit(entry);
      const reached = isPattern && (await this.explorBot.agentNavigator().reach(target));
      if (reached && !reached.reached) return { reason: reached.reason || 'no path found' };
    } catch (error) {
      return { reason: browserErrorMessage(error) };
    }

    const state = this.explorBot.getCurrentState();
    if (!state) return { reason: 'no page is open' };
    const errorPage = getStateErrorPageError(state);
    if (errorPage) return { reason: `error page at ${state.url}` };
    if (!matchesAnyPattern([target], state.url)) return { reason: `redirected to ${state.url}` };
    return { url: state.url };
  }

  private hasSpec(): boolean {
    return !!(this.explorBot.getOptions().applicationSpec || this.explorBot.getConfig().dirs?.spec);
  }
}

function groupRoutes(sections: DigestSection[]): { route: string; sections: DigestSection[] }[] {
  const pages: { route: string; sections: DigestSection[] }[] = [];
  for (const section of sections) {
    if (section.target !== 'web') continue;
    for (const route of section.routes) {
      const page = pages.find((candidate) => isSamePageFamily(candidate.route, route));
      if (!page) {
        pages.push({ route, sections: [section] });
        continue;
      }
      if (!page.sections.includes(section)) page.sections.push(section);
    }
  }
  return pages;
}

function joinSections(sections: DigestSection[], summary = ''): string {
  const parts = sections.map((section) => section.markdown);
  if (summary && parts.length > 0) parts.unshift(summary);
  return parts.join('\n\n');
}

function describeChanges(digest: ChangeDigest, summary: string, routeCheck: string): string {
  const sources: string[] = [];
  if (digest.summary) sources.push(`Diff: ${digest.summary}`);
  if (digest.path) sources.push(`Change digest: ${path.resolve(digest.path)}`);
  return dedent`
    ## Changes under review

    ${summary}

    ${sources.join('\n')}

    ## Route check

    ${routeCheck || 'No changes to check.'}
  `;
}
