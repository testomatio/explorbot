#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { Command, Help } from 'commander';
import { render } from 'ink';
import React from 'react';
import { createApiCommands } from '../boat/api-tester/src/cli.ts';
import { createDocsCommands } from '../boat/doc-collector/src/cli.ts';
import { createPrimaCommands } from '../boat/prima/src/cli.ts';
import { flushTelemetry } from '../src/ai/provider.js';
import { HelpJsonCommand } from '../src/commands/help-json-command.js';
import { authOption, decisionModelOption, diffOption, engineEndpointOption, engineOption, fromOption, knowledgeOption, repoOption, reporterOption, wsOption } from '../src/commands/options/index.js';
import { PlanCommand } from '../src/commands/plan-command.js';
import { RecommendedModelsCommand } from '../src/commands/recommended-models-command.js';
import { SkillsCommand } from '../src/commands/skills-command.js';
import { App } from '../src/components/App.js';
import { StatusPane } from '../src/components/StatusPane.js';
import { ConfigParser, EXPLORBOT_ENV_VARS, PROVIDERS, outputPath } from '../src/config.js';
import { ExplorBot, type ExplorBotOptions } from '../src/explorbot.js';
import { remote } from '../src/remote.js';
import { Stats } from '../src/stats.js';
import { Plan } from '../src/test-plan.js';
import { getCliName } from '../src/utils/cli-name.ts';
import { diffRequest } from '../src/utils/git-diff.js';
import { isVerboseMode, log, setPreserveConsoleLogs, setQuietMode, tag } from '../src/utils/logger.js';
import { jsonToTable } from '../src/utils/markdown-parser.js';
import { parseMarkdownToTerminal } from '../src/utils/markdown-terminal.js';
import { readCliSitemap } from '../src/utils/sitemap.ts';
import { UrlFilter } from '../src/utils/url-filter.ts';

const program = new Command();
const cli = getCliName();

const pkgPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../package.json');
const pkgVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')).version as string;

const GROUPS = {
  explore: 'Explore:',
  steps: 'Steps:',
  results: 'Results:',
  knowledge: 'Knowledge & rules:',
  setup: 'Setup:',
  tools: 'More tools:',
  help: 'Help:',
};

program
  .name(cli)
  .description('AI-powered exploratory testing for web apps')
  .version(pkgVersion, '-V, --version')
  .configureHelp({
    styleTitle: (str) => chalk.yellow.bold(str),
    styleCommandText: (str) => chalk.bold(str),
    styleSubcommandText: (str) => chalk.cyan(str),
    styleOptionText: (str) => chalk.green(str),
    styleArgumentText: (str) => chalk.magenta(str),
    showGlobalOptions: true,
    visibleOptions(cmd) {
      const options = Help.prototype.visibleOptions.call(this, cmd);
      if (cmd.parent) return options;
      return options.filter((option) => !isGlobalOption(option.flags));
    },
    visibleGlobalOptions(cmd) {
      return Help.prototype.visibleGlobalOptions.call(this, cmd).filter((option) => isGlobalOption(option.flags));
    },
  });

const globalOptions = [knowledgeOption, authOption, decisionModelOption, reporterOption, wsOption, engineOption, engineEndpointOption, diffOption, fromOption, repoOption];
for (const option of globalOptions) option.register(program);
const isGlobalOption = (flags: string) => globalOptions.some((option) => option.flags === flags);

process.on('uncaughtException', async (error) => {
  tag('error').log(`Uncaught exception: ${error instanceof Error ? `${error.message}\n${error.stack}` : String(error)}`);
  await flushTelemetry();
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  tag('error').log(`Unhandled rejection: ${reason instanceof Error ? `${reason.message}\n${reason.stack}` : String(reason)}`);
});

const printsJson = process.argv.includes('--json') || process.argv.includes('help-json');

if (!process.env.EXPLORBOT_NO_BANNER && !process.argv.includes('prima') && !printsJson) {
  console.log(`⛵ ${chalk.yellow.bold(`Explorbot v${pkgVersion}`)} ${chalk.dim('Autonomous Testing Agent')}`);
}

interface CLIOptions {
  verbose?: boolean;
  debug?: boolean;
  config?: string;
  path?: string;
  baseUrl?: string;
  show?: boolean;
  headless?: boolean;
  incognito?: boolean;
  session?: string | boolean;
  spec?: string | string[];
  requirements?: string[];
  docs?: string[];
}

function buildExplorBotOptions(from: string | undefined, options: CLIOptions): ExplorBotOptions {
  const spec = Array.isArray(options.spec) ? (options.spec.length > 0 ? options.spec : undefined) : options.spec;
  return {
    from,
    baseUrl: options.baseUrl,
    verbose: options.verbose || options.debug,
    config: options.config,
    path: options.path,
    show: options.show,
    headless: options.headless,
    incognito: options.incognito,
    session: options.session,
    applicationSpec: spec,
    requirements: options.requirements,
    docs: options.docs,
  } as ExplorBotOptions;
}

function addCommonOptions(cmd: Command): Command {
  return cmd
    .option('-v, --verbose', 'Enable verbose logging')
    .option('--debug', 'Enable debug logging (same as --verbose)')
    .option('-c, --config <path>', 'Path to configuration file')
    .option('-p, --path <path>', 'Working directory path')
    .option('--base-url <url>', 'Run against this URL: its path scopes relative paths (plans, commands, saved tests on rerun), its query params ride along with every page load')
    .option('-s, --show', 'Show browser window')
    .option('--headless', 'Run browser in headless mode')
    .option('--incognito', 'Run without recording experiences')
    .option('--requirements <path>', 'Requirements to plan from: a folder of markdown in any layout, searched by the Scout agent (repeatable)', (val: string, acc: string[]) => [...(acc || []), val])
    .option('--spec <path>', 'Use a Docbot application spec directory or index.md (repeatable)', (val: string, acc: string[]) => [...(acc || []), val])
    .option('--docs <source>', 'Documentation for the Scout agent: a markdown directory or a git repository URL such as https://github.com/org/repo/tree/main/wiki (repeatable; cloned under output/scout/repos, refreshed daily)', (val: string, acc: string[]) => [...(acc || []), val])
    .option('--session [file]', 'Save/restore browser session from file');
}

async function startTUI(explorBot: ExplorBot): Promise<void> {
  if (!process.stdin.isTTY) {
    console.error('Warning: Input not available. Running in non-interactive mode.');
  }

  process.env.INK_RUNNING = 'true';

  render(React.createElement(App, { explorBot, initialShowInput: false }), {
    exitOnCtrlC: false,
    patchConsole: true,
  });

  const cleanup = async () => {
    await explorBot.stop();
    process.exit(0);
  };

  process.on('SIGINT', async () => {
    console.log('\nReceived SIGINT, cleaning up...');
    await cleanup();
  });

  process.on('SIGTERM', async () => {
    console.log('\nReceived SIGTERM, cleaning up...');
    await cleanup();
  });
}

function printPageContext(explorBot?: ExplorBot): void {
  const state = explorBot?.stateManager().getCurrentState();
  if (!state) return;
  const lines = [`Last page: ${state.fullUrl || state.url}`];
  if (state.title) lines.push(`Title: ${state.title}`);
  if (state.screenshotFile) lines.push(`Screenshot: file://${outputPath('states', state.screenshotFile)}`);
  if (state.htmlFile) lines.push(`HTML: file://${outputPath('states', state.htmlFile)}`);
  if (state.ariaSnapshotFile) lines.push(`ARIA: file://${outputPath('states', state.ariaSnapshotFile)}`);
  if (state.ariaSnapshot) lines.push('', state.ariaSnapshot);
  console.error(lines.join('\n'));
}

async function showStatsAndExit(code: number): Promise<never> {
  if (remote.isAttached()) {
    await remote.close(code);
  } else if (Stats.hasActivity()) {
    await new Promise<void>((resolve) => {
      const { unmount } = render(
        React.createElement(StatusPane, {
          onComplete: () => {
            unmount();
            resolve();
          },
        }),
        {
          exitOnCtrlC: false,
          patchConsole: false,
        }
      );
    });
  }
  await flushTelemetry();
  process.exit(code);
}

program.commandsGroup(GROUPS.explore);

addCommonOptions(program.command('start [path]').description('Open the interactive TUI and explore with commands')).action(async (startPath, options) => {
  setPreserveConsoleLogs(false);
  const explorBot = new ExplorBot(buildExplorBotOptions(startPath, options));
  await explorBot.start();
  await startTUI(explorBot);
});

addCommonOptions(
  program
    .command('explore [path]')
    .description('Invent test scenarios for a page and run them')
    .option('--sitemap <source>', 'Explore every page listed in a sitemap: file path, URL, or - for stdin (a piped stdin is read automatically)')
    .option('--url-filter <spec>', 'Pick pages to explore: keys filter|exclude|limit, plus sort:priority|lastmod for a sitemap, e.g. "filter:/admin/*;exclude:/admin/logs/*;limit:20"')
    .option('--max-tests <count>', 'Maximum number of tests to run')
    .option('--max-duration <minutes>', 'Wall-clock budget in minutes for the whole run; wraps up before the limit is hit')
    .option('--focus <feature>', 'Focus area for exploration')
    .option('--configure <spec>', 'Reuse spec: keys new|from|style|subpages|pick_by|priority, e.g. "new:25%;pick_by=random;priority=critical,high"')
    .option('--dry-run', 'Mark picked tests as skipped without executing or generating new ones')
    .option('--prefer <patterns>', 'URL patterns of deep pages to explore first, comma-separated, e.g. "**/launch,/settings/*"')
    .option('--max-depth <levels>', 'How many page levels below the start page sub-page discovery may follow. Default: 3')
).action(async (explorePath, options) => {
  let explorBot: ExplorBot | undefined;
  try {
    const urlFilter = new UrlFilter(options.urlFilter);
    const sitemapUrls = await readCliSitemap(explorePath, options.sitemap, urlFilter);
    explorBot = new ExplorBot(buildExplorBotOptions(explorePath || sitemapUrls?.[0], options));
    await explorBot.start();
    if (explorePath) await explorBot.visit(explorePath);
    const { ExploreCommand } = await import('../src/commands/explore-command.js');
    const cmd = new ExploreCommand(explorBot);
    cmd.sitemapUrls = sitemapUrls;
    cmd.urlFilter = urlFilter;
    if (options.maxTests) cmd.maxTests = Number.parseInt(options.maxTests, 10);
    if (options.maxDuration) cmd.maxDurationMinutes = Number.parseInt(options.maxDuration, 10);
    else if (process.env.EXPLORBOT_MAX_DURATION) cmd.maxDurationMinutes = Number.parseInt(process.env.EXPLORBOT_MAX_DURATION, 10);
    if (options.maxDepth) cmd.maxDepth = Number.parseInt(options.maxDepth, 10);
    if (options.dryRun) cmd.dryRun = true;
    const execArgs: string[] = [];
    if (options.focus) execArgs.push('--focus', `"${options.focus}"`);
    if (options.configure) execArgs.push('--configure', `"${options.configure}"`);
    if (options.prefer) execArgs.push('--prefer', `"${options.prefer}"`);
    if (options.dryRun) execArgs.push('--dry-run');
    await cmd.execute(execArgs.join(' '));
    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    printPageContext(explorBot);
    await showStatsAndExit(1);
  }
});

addCommonOptions(
  program
    .command('freesail [startUrl]')
    .description('Roam the app on its own, moving on to new pages')
    .option('--deep', 'Depth-first: prioritize newly discovered pages')
    .option('--shallow', 'Breadth-first: pick globally least-visited page')
    .option('--scope <prefix>', 'Restrict navigation to URL prefix')
    .option('--max-tests <count>', 'Maximum number of tests to run')
    .option('--max-duration <minutes>', 'Wall-clock budget in minutes for the whole run')
    .option('--url-filter <spec>', 'Pick pages to explore: keys filter|exclude|limit, e.g. "filter:/admin/*;exclude:/admin/logs/*;limit:20"')
    .option('--prefer <patterns>', 'URL patterns of pages to steer toward first, comma-separated, e.g. "**/launch"')
).action(async (startUrl, options) => {
  const explorBot = new ExplorBot(buildExplorBotOptions(startUrl || '/', options));
  await explorBot.start();
  const args = [
    options.deep && '--deep',
    options.shallow && '--shallow',
    options.scope && `--scope ${options.scope}`,
    options.maxTests && `--max-tests ${options.maxTests}`,
    options.maxDuration && `--max-duration ${options.maxDuration}`,
    options.urlFilter && `--url-filter "${options.urlFilter}"`,
    options.prefer && `--prefer "${options.prefer}"`,
  ]
    .filter(Boolean)
    .join(' ');
  const { FreesailCommand } = await import('../src/commands/freesail-command.js');
  const cmd = new FreesailCommand(explorBot);
  try {
    await cmd.execute(args);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    printPageContext(explorBot);
    await showStatsAndExit(1);
  }
});

program.commandsGroup(GROUPS.steps);

addCommonOptions(program.command('research <url>').description('Research a page and print its UI map').option('--data', 'Include data extraction in research').option('--deep', 'Enable deep analysis (expand hidden elements)').option('--no-fix', 'Skip locator fix cycle (for debugging)')).action(
  async (url, options) => {
    try {
      const explorBot = new ExplorBot(buildExplorBotOptions(url, options));
      await explorBot.start();

      const argParts: string[] = [url];
      if (options.data) argParts.push('--data');
      if (options.deep) argParts.push('--deep');
      if (options.fix === false) argParts.push('--no-fix');

      const { ResearchCommand } = await import('../src/commands/research-command.js');
      await new ResearchCommand(explorBot).execute(argParts.join(' '));

      await explorBot.stop();
      await showStatsAndExit(0);
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      await showStatsAndExit(1);
    }
  }
);

addCommonOptions(program.command('plan [path]').description('Write a test plan for a page, or with --diff for the code changes of the current branch'))
  .option('-a, --append', 'Add tests to existing plan file')
  .option('--style <style>', 'Planning style: normal, curious, psycho')
  .option('--focus <feature>', 'Focus area for test planning')
  .option('--tests <count>', 'Exact number of tests to generate')
  .option('--min-tests <count>', 'Minimum number of tests to generate')
  .option('--max-tests <count>', 'Maximum number of tests to generate')
  .option('--max-pages <count>', 'With --diff: maximum number of changed pages to plan (default 8)')
  .action(async (planPath, options) => {
    try {
      const isDiff = typeof diffRequest.source === 'string';
      if (!planPath && !isDiff) throw new Error('Pass a page path to plan, or --diff to plan the code changes of the current branch');
      const explorBot = new ExplorBot(buildExplorBotOptions(planPath, options));
      await explorBot.startProviderOnly();
      if (!isDiff) {
        await explorBot.start();
        await explorBot.visit(planPath);
      }

      const args = ['--fresh'];
      if (options.append) args[0] = '--append';
      if (options.style) args.push(`--style ${options.style}`);
      if (options.focus) args.push(`--focus "${options.focus}"`);
      if (options.tests) args.push(`--tests ${options.tests}`);
      if (options.minTests) args.push(`--min-tests ${options.minTests}`);
      if (options.maxTests) args.push(`--max-tests ${options.maxTests}`);
      if (options.maxPages) args.push(`--max-pages ${options.maxPages}`);
      await new PlanCommand(explorBot).execute(args.join(' '));

      await explorBot.stop();
      await showStatsAndExit(0);
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      await showStatsAndExit(1);
    }
  });

addCommonOptions(program.command('diff [base]').description("Chart the code changes of the current branch against base (default: origin's default branch): print and save the change digest; starts no browser")).action(async (base, options) => {
  try {
    const explorBot = new ExplorBot({ ...buildExplorBotOptions(undefined, options), urlOptional: true });
    await explorBot.startProviderOnly();
    const { DiffCommand } = await import('../src/commands/diff-command.js');
    await new DiffCommand(explorBot).execute(base || '');
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

addCommonOptions(
  program
    .command('test [planfile] [index]')
    .description('Run tests from a plan file; index: 1, 1,3, 1-5, *. With --diff: plan the code changes of the current branch, then run them')
    .option('--grep <pattern>', 'Run tests matching pattern')
    .option('--from-plan <file>', 'Load plan file when the first argument is a test index')
    .option('--max-pages <count>', 'With --diff: maximum number of changed pages to plan (default 8)')
).action(async (planfile, index, options) => {
  try {
    if (typeof diffRequest.source === 'string') {
      const explorBot = new ExplorBot(buildExplorBotOptions(undefined, options));
      await explorBot.startProviderOnly();
      const { TestCommand } = await import('../src/commands/test-command.js');
      const diffArgs = [planfile, index];
      if (options.fromPlan) diffArgs.push('--from-plan', options.fromPlan);
      if (options.maxPages) diffArgs.push('--max-pages', options.maxPages);
      await new TestCommand(explorBot).execute(diffArgs.filter(Boolean).join(' '));
      await explorBot.printSessionAnalysis();
      await explorBot.stop();
      await showStatsAndExit(0);
    }
    if (!planfile) throw new Error('Pass a plan file to run, or --diff to plan and run the code changes of the current branch');

    let planfileArg = planfile;
    let indexArg = index;
    if (options.fromPlan) {
      planfileArg = options.fromPlan;
      indexArg = planfile;
    }

    const peeked = Plan.loadFromFile(planfileArg);

    const explorBot = new ExplorBot(buildExplorBotOptions(peeked?.startUrl, options));
    await explorBot.start();

    const plan = explorBot.loadPlan(planfileArg);
    const pending = plan.getPendingTests();
    log(`Plan loaded: "${plan.title}" (${plan.tests.length} tests, ${pending.length} pending)`);

    const startUrl = plan.startUrl;
    if (!startUrl) {
      throw new Error('No URL found in plan or tests. Cannot determine where to navigate.');
    }

    log(`Navigating to ${startUrl}`);
    await explorBot.visit(startUrl);

    let args = '*';
    if (indexArg) args = indexArg;
    else if (options.grep) args = options.grep;

    const { TestCommand } = await import('../src/commands/test-command.js');
    const cmd = new TestCommand(explorBot);
    await cmd.execute(args);

    await explorBot.printSessionAnalysis();
    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

addCommonOptions(program.command('rerun <filename> [index]').description('Re-run generated tests, healing failures with AI')).action(async (filename, index, options) => {
  try {
    const explorBot = new ExplorBot(buildExplorBotOptions(undefined, options));
    await explorBot.start();
    const { RerunCommand } = await import('../src/commands/rerun-command.js');
    const cmd = new RerunCommand(explorBot);
    const args = index ? `${filename} ${index}` : filename;
    await cmd.execute(args);
    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

addCommonOptions(program.command('navigate <url>').description('Reach a URL with the AI Navigator; exits 1 if unreachable')).action(async (url, options) => {
  try {
    const explorBot = new ExplorBot(buildExplorBotOptions(url, options));
    await explorBot.start();

    const { NavigateCommand } = await import('../src/commands/navigate-command.js');
    await new NavigateCommand(explorBot).execute(url);

    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

addCommonOptions(
  program.command('drill <url>').alias('driller').description('Try every component on a page to learn how it works').option('--save-knowledge <path>', 'Save learned interactions to knowledge file at this URL path').option('--max-components <count>', 'Maximum number of components to drill')
).action(async (url, options) => {
  try {
    const explorBot = new ExplorBot(buildExplorBotOptions(url, options));
    await explorBot.start();

    await explorBot.visit(url);

    const plan = await explorBot.agentDriller().drill({
      knowledgePath: options.saveKnowledge,
      maxComponents: Number.parseInt(options.maxComponents || '30', 10),
      interactive: false,
    });

    console.log(`\nDrill completed: ${plan.tests.length} components`);
    console.log(`Successful: ${plan.tests.filter((t) => t.isSuccessful).length}`);
    console.log(`Failed: ${plan.tests.filter((t) => t.hasFailed).length}`);

    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

program
  .command('context <url>')
  .description('Print what agents see on a page: headings, knowledge, experience, elements')
  .option('-p, --path <path>', 'Working directory path')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('--session [file]', 'Save/restore browser session from file')
  .option('--full', 'Include HTML and all data')
  .option('--compact', 'Compact view with summaries')
  .option('--attached', 'Only auto-attached sections (default)')
  .option('--visual', 'Annotate elements on screenshot and print screenshot path')
  .option('--screenshot', 'Alias for --visual')
  .action(async (url, options) => {
    try {
      const mainOptions: ExplorBotOptions = {
        path: options.path,
        config: options.config,
        headless: true,
        session: options.session,
      };

      const explorBot = new ExplorBot(mainOptions);
      await explorBot.start();

      await explorBot.visit(url);

      const { ContextCommand } = await import('../src/commands/context-command.js');
      const argParts: string[] = [];
      if (options.full) argParts.push('--full');
      else if (options.compact) argParts.push('--compact');
      else argParts.push('--attached');
      if (options.visual || options.screenshot) argParts.push('--visual');
      await new ContextCommand(explorBot).execute(argParts.join(' '));

      await explorBot.stop();
      await showStatsAndExit(0);
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      await showStatsAndExit(1);
    }
  });

addCommonOptions(program.command('shell <url> <command>').description('Run one CodeceptJS command on a page')).action(async (url, command, options) => {
  try {
    const explorBot = new ExplorBot(buildExplorBotOptions(url, options));
    await explorBot.start();
    await explorBot.visit(url);

    const action = explorBot.getExplorer().action();
    await action.execute(command);

    log('Command executed successfully');
    const state = explorBot.stateManager().getCurrentState();
    if (state) log(`URL: ${state.url}`);

    await explorBot.stop();
    await showStatsAndExit(0);
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    await showStatsAndExit(1);
  }
});

program.commandsGroup(GROUPS.results);

program
  .command('plans [plan]')
  .description('List saved plans, or the tests of one plan')
  .option('-p, --path <path>', 'Working directory path')
  .option('-c, --config <path>', 'Path to configuration file')
  .action(async (plan, options) => {
    try {
      await ConfigParser.getInstance().loadConfig({
        config: options.config,
        path: options.path || process.cwd(),
      });
      const explorBot = new ExplorBot({ path: options.path });
      const { PlansCommand } = await import('../src/commands/plans-command.js');
      await new PlansCommand(explorBot).execute(plan || '');
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

addCommonOptions(program.command('plan:load <planfile> [index]').description('Show the tests of a plan file, or one test in detail')).action(async (planfile: string, index: string | undefined) => {
  try {
    const plan = Plan.loadFromFile(planfile);
    if (!plan?.filePath) {
      console.error(`Plan file not found: ${planfile}`);
      process.exit(1);
    }

    const planFile = path.basename(plan.filePath);

    if (index) {
      const idx = Number.parseInt(index, 10);
      if (Number.isNaN(idx) || idx < 1 || idx > plan.tests.length) {
        console.error(`Invalid index: ${index}. Must be 1-${plan.tests.length}`);
        process.exit(1);
      }
      const test = plan.tests[idx - 1];
      const lines: string[] = [];
      lines.push(`## #${idx} ${test.scenario}\n`);
      lines.push(`**Priority:** ${test.priority}`);
      const planUrl = plan.startUrl;
      if (planUrl) lines.push(`**Plan URL:** ${planUrl}`);
      if (test.startUrl && test.startUrl !== planUrl) lines.push(`**Test URL:** ${test.startUrl}`);
      if (test.plannedSteps.length) {
        lines.push('\n**Steps:**');
        for (const step of test.plannedSteps) lines.push(`- ${step}`);
      }
      if (test.expected.length) {
        lines.push('\n**Expected:**');
        for (const exp of test.expected) lines.push(`- ${exp}`);
      }
      lines.push('');
      lines.push(`Run: \`${cli} test ${planFile} ${idx}\``);
      console.log(parseMarkdownToTerminal(lines.join('\n')));
      return;
    }

    const planUrl = plan.startUrl;
    const lines: string[] = [`**${plan.title}** (${plan.tests.length} tests)\n`];
    if (planUrl) {
      lines.push(`URL: ${planUrl}\n`);
    }

    const rows = plan.tests.map((test, i) => ({
      '#': String(i + 1),
      Priority: test.priority,
      Title: test.scenario.replace(/\|/g, '-'),
      Steps: String(test.plannedSteps.length),
      Expected: String(test.expected.length),
    }));
    lines.push(jsonToTable(rows, ['#', 'Priority', 'Title', 'Steps', 'Expected']));

    lines.push('View test details:');
    lines.push(`\`${cli} plan:load ${planFile} <index>\`\n`);
    lines.push('Run tests:');
    lines.push(`\`${cli} test ${planFile} 1\` → run first test`);
    lines.push(`\`${cli} test ${planFile} 1-3\` → run tests 1 to 3`);
    lines.push(`\`${cli} test ${planFile} *\` → run all tests`);

    console.log(parseMarkdownToTerminal(lines.join('\n')));
  } catch (error) {
    console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
    process.exit(1);
  }
});

program
  .command('runs [file]')
  .description('List generated test files, or the steps of one file')
  .option('-p, --path <path>', 'Working directory path')
  .option('-c, --config <path>', 'Path to configuration file')
  .action(async (file, options) => {
    try {
      await ConfigParser.getInstance().loadConfig({
        config: options.config,
        path: options.path || process.cwd(),
      });
      const explorBot = new ExplorBot({ path: options.path });
      const { RunsCommand } = await import('../src/commands/runs-command.js');
      await new RunsCommand(explorBot).execute(file || '');
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program
  .command('experience [filter] [index]')
  .description('List stored experience by URL; pass a tag (A.1) or index to expand one')
  .option('-p, --path <path>', 'Working directory path')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('--recent', 'Only files modified within the last 30 days')
  .option('--old', 'Only files modified more than 30 days ago')
  .action(async (filter, index, options) => {
    try {
      await ConfigParser.getInstance().loadConfig({
        config: options.config,
        path: options.path || process.cwd(),
      });
      const { ExperienceCommand } = await import('../src/commands/experience-command.js');
      const explorBot = new ExplorBot({ path: options.path });
      const command = new ExperienceCommand(explorBot);
      const flags: string[] = [];
      if (options.recent) flags.push('--recent');
      if (options.old) flags.push('--old');
      const args = [...flags, filter, index].filter(Boolean).join(' ');
      await command.execute(args);
      command.printSuggestions();
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program
  .command('knows [url]')
  .description('List knowledge URLs, or the knowledge matching a URL')
  .option('-p, --path <path>', 'Working directory path')
  .action(async (url, options) => {
    try {
      await ConfigParser.getInstance().loadConfig({
        path: options.path || process.cwd(),
      });
      const { KnowsCommand } = await import('../src/commands/knows-command.js');
      const explorBot = new ExplorBot({ path: options.path });
      const command = new KnowsCommand(explorBot);
      await command.execute(url || '');
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program.commandsGroup(GROUPS.knowledge);

program
  .command('learn [url] [description]')
  .description('Add knowledge for a URL')
  .option('-p, --path <path>', 'Working directory path')
  .option('--replace', 'Replace existing knowledge for this URL instead of appending')
  .action(async (url, description, options) => {
    try {
      await ConfigParser.getInstance().loadConfig({
        path: options.path || process.cwd(),
      });

      const { KnowledgeTracker } = await import('../src/knowledge-tracker.js');
      const tracker = new KnowledgeTracker();

      if (url && description) {
        const result = tracker.addKnowledge(url, description, { replace: options.replace });
        const action = result.isNewFile ? 'Created' : 'Updated';
        console.log(`Knowledge ${action} in: ${result.filename}`);
        return;
      }

      const AddKnowledge = (await import('../src/components/AddKnowledge.js')).default;
      render(React.createElement(AddKnowledge, { initialUrl: url || '', knowledgeTracker: tracker }), {
        exitOnCtrlC: false,
        patchConsole: false,
      });
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program
  .command('compact [target]')
  .description('Compact experience files; pass a filename or URL substring to narrow')
  .option('--dry-run', 'Preview without running AI or writing files')
  .option('--no-merge', 'Skip the cross-URL merge step when compacting all')
  .option('-p, --path <path>', 'Working directory path')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-v, --verbose', 'Enable verbose logging')
  .action(async (target, options) => {
    try {
      const explorBot = new ExplorBot({
        path: options.path,
        config: options.config,
        verbose: options.verbose,
      });
      await explorBot.startProviderOnly();

      const { CompactCommand } = await import('../src/commands/compact-command.js');
      const argParts = [target, options.dryRun && '--dry-run', options.merge === false && '--no-merge'].filter(Boolean).join(' ');
      const command = new CompactCommand(explorBot);
      await command.execute(argParts);
      command.printSuggestions();

      await showStatsAndExit(0);
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      await showStatsAndExit(1);
    }
  });

program
  .command('add-rule [agent] [name]')
  .description('Create a rule file for an agent')
  .option('--url <pattern>', 'URL pattern for this rule')
  .option('-p, --path <path>', 'Working directory path')
  .action(async (agent, name, options) => {
    if (options.path) process.chdir(path.resolve(options.path));

    if (agent && name) {
      const { AddRuleCommand } = await import('../src/commands/add-rule-command.js');
      const result = AddRuleCommand.createRuleFile(agent, name, {
        urlPattern: options.url,
      });
      process.exit(result ? 0 : 1);
    }

    const AddRule = (await import('../src/components/AddRule.js')).default;
    render(
      React.createElement(AddRule, {
        initialAgent: agent || '',
        initialName: name || '',
      }),
      {
        exitOnCtrlC: false,
        patchConsole: false,
      }
    );
  });

program
  .command('extract-rules <agent>')
  .description("Copy an agent's built-in rules and planning styles out to customize")
  .option('-d, --dir <path>', 'Target directory (default: ./rules/<agent>)')
  .action(async (agent, options) => {
    try {
      const { RulesLoader } = await import('../src/utils/rules-loader.js');
      const targetDir = options.dir || path.resolve(`./rules/${agent}`);
      const extracted = RulesLoader.extractRules(agent, targetDir);
      if (extracted.length === 0) {
        console.log('All rule files already exist in target directory.');
      } else {
        console.log(`\nExtracted ${extracted.length} rule files to ${targetDir}`);
      }
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program.commandsGroup(GROUPS.setup);

program
  .command('init')
  .description('Initialize configuration for a project or for this machine')
  .option('-c, --config-path <path>', 'Path for the config file')
  .option('-f, --force', 'Overwrite existing config file')
  .option('-p, --path <path>', 'Working directory for initialization')
  .option('-g, --global', 'Configure explorbot in ~/.explorbot to run from anywhere')
  .option('--provider <name>', `AI provider for the global config: ${Object.keys(PROVIDERS).join(', ')}`)
  .option('--api-key <key>', 'API key stored in ~/.explorbot/.env')
  .option('--url <url>', 'Web application URL written to web.url in the local config')
  .action(async (options) => {
    try {
      const { runInit } = await import('../src/commands/init-command.js');
      await runInit({
        configPath: options.configPath,
        force: options.force,
        path: options.path,
        global: options.global,
        provider: options.provider,
        apiKey: options.apiKey,
        url: options.url,
      });
    } catch (error) {
      console.error('Failed:', error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

program
  .command('config [url]')
  .description('Show models, config file and paths used by this run')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-p, --path <path>', 'Working directory path')
  .option('--json', 'Print the resolved config as JSON')
  .action(async (url, options) => {
    setQuietMode(!isVerboseMode());
    const { ConfigCommand } = await import('../src/commands/config-command.js');
    try {
      console.log(await ConfigCommand.summary({ config: options.config, path: options.path, url, json: options.json }));
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Unknown error');
      process.exit(1);
    }
  });

RecommendedModelsCommand.register(program);
SkillsCommand.register(program);

program
  .command('sites')
  .description('List sites registered in the global installation')
  .action(async () => {
    const { SitesCommand } = await import('../src/commands/sites-command.js');
    await new SitesCommand(new ExplorBot()).execute('');
  });

const browserCmd = program.command('browser').description('Start, stop or check a persistent browser server');

browserCmd
  .command('start')
  .description('Launch a persistent browser server')
  .option('-s, --show', 'Launch browser in headed mode (visible window)')
  .option('--headless', 'Launch browser in headless mode')
  .option('--instance <name>', 'Named browser instance (lowercase letters, digits, dashes)')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-p, --path <path>', 'Working directory path')
  .action(async (options) => {
    const { launchServer, removeEndpointFile, keepServerRunning } = await import('../src/browser-server.js');
    await ConfigParser.getInstance().loadConfig({
      config: options.config,
      path: options.path,
    });
    const config = ConfigParser.getInstance().getConfig();

    let show = config.playwright.show || false;
    if (options.show !== undefined) show = true;
    if (options.headless !== undefined) show = false;

    const server = await launchServer(
      {
        browser: config.playwright.browser,
        show,
      },
      options.instance
    );

    await keepServerRunning(async () => {
      await server.close();
      removeEndpointFile(options.instance);
    });
  });

browserCmd
  .command('stop')
  .description('Stop a running browser server')
  .option('--instance <name>', 'Named browser instance (lowercase letters, digits, dashes)')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-p, --path <path>', 'Working directory path')
  .action(async (options) => {
    const { stopServer } = await import('../src/browser-server.js');
    await ConfigParser.getInstance().loadConfig({
      config: options.config,
      path: options.path,
    });

    if (!(await stopServer(options.instance))) {
      console.log('No running browser server found.');
      process.exit(0);
    }

    console.log('Browser server stopped.');
  });

browserCmd
  .command('status')
  .description('Check if a browser server is running')
  .option('--instance <name>', 'Named browser instance (lowercase letters, digits, dashes)')
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-p, --path <path>', 'Working directory path')
  .action(async (options) => {
    const { getAliveEndpoint } = await import('../src/browser-server.js');
    await ConfigParser.getInstance().loadConfig({
      config: options.config,
      path: options.path,
    });

    const endpoint = await getAliveEndpoint(options.instance);
    if (endpoint) {
      console.log(`Browser server is running at: ${endpoint}`);
    } else {
      console.log('No running browser server found.');
    }
  });

program
  .command('clean [target]')
  .description('Delete states, research, plans, tests, experiences or output (default: output + experiences)')
  .option('-p, --path <path>', 'Custom path to clean')
  .action(async (target, options) => {
    const customPath = options.path;
    const originalCwd = process.cwd();
    const basePath = customPath ? path.resolve(originalCwd, customPath) : process.cwd();

    const targets: Record<string, { description: string; dir: string }> = {
      states: { description: 'page states', dir: path.join(basePath, 'output', 'states') },
      research: { description: 'research cache', dir: path.join(basePath, 'output', 'research') },
      plans: { description: 'test plans', dir: path.join(basePath, 'output', 'plans') },
      tests: { description: 'generated tests', dir: path.join(basePath, 'output', 'tests') },
      experiences: { description: 'experience files', dir: path.join(basePath, 'experience') },
      output: { description: 'all output files', dir: path.join(basePath, 'output') },
    };

    function cleanDirectoryContents(dirPath: string): number {
      let count = 0;
      for (const item of fs.readdirSync(dirPath)) {
        const itemPath = path.join(dirPath, item);
        if (fs.statSync(itemPath).isDirectory()) {
          count += cleanDirectoryContents(itemPath);
          fs.rmSync(itemPath, { recursive: true });
        } else {
          fs.unlinkSync(itemPath);
          count++;
        }
      }
      return count;
    }

    function cleanTarget(name: string): void {
      const t = targets[name];
      if (!fs.existsSync(t.dir)) {
        console.log(`${name}: nothing to clean (${t.dir} not found)`);
        return;
      }
      const count = cleanDirectoryContents(t.dir);
      console.log(`Cleaned ${count} ${t.description} files from ${t.dir}`);
    }

    try {
      if (target && !targets[target]) {
        console.error(`Unknown target: ${target}. Available: ${Object.keys(targets).join(', ')}`);
        process.exit(1);
      }

      if (!target) {
        cleanTarget('output');
        cleanTarget('experiences');
      } else {
        cleanTarget(target);
      }

      console.log('Cleanup completed successfully!');
    } catch (error) {
      console.error('Failed to clean:', error);
      process.exit(1);
    }
  });

program.commandsGroup(GROUPS.tools);

program.addCommand(createApiCommands('api'));
program.addCommand(createDocsCommands('docs'));
program.addCommand(createPrimaCommands('prima'));

const envHelp = () => {
  const width = Math.max(...EXPLORBOT_ENV_VARS.map((v) => v.name.length));
  const rows = EXPLORBOT_ENV_VARS.map((v) => `  ${chalk.green(v.name.padEnd(width))}  ${v.description}`).join('\n');

  return `
${chalk.yellow.bold('Environment variables:')}
  Set EXPLORBOT_AI_PROVIDER to run without an explorbot.config.js. A config file always wins.

${rows}

  Providers: ${Object.keys(PROVIDERS).join(', ')}

${chalk.yellow.bold('Example:')}
  EXPLORBOT_URL=https://app.example.com EXPLORBOT_AI_PROVIDER=openrouter \\
    ${cli} explore /login --max-tests 3
`;
};

program
  .command('env')
  .description('Show environment variables for running without a config file')
  .helpGroup(GROUPS.setup)
  .addHelpText('after', envHelp)
  .action(() => console.log(envHelp()));

const examples = [
  [`${cli} start`, 'interactive TUI, drive it with /commands'],
  [`${cli} explore /login`, 'invent and run tests for one page'],
  [`${cli} freesail`, 'roam the whole app on its own'],
  [`${cli} plan /users`, 'write a test plan, then run it with test'],
];
const exampleWidth = Math.max(...examples.map(([command]) => command.length));

program.addHelpText(
  'after',
  `
${chalk.yellow.bold('Examples:')}
${examples.map(([command, note]) => `  ${chalk.cyan(command.padEnd(exampleWidth))}  ${chalk.dim(note)}`).join('\n')}

${chalk.dim(`Environment variables: ${cli} help env · JSON definitions for agents: ${cli} help-json [command...]`)}
`
);

program.commandsGroup(GROUPS.help);
program.helpCommand(true);
HelpJsonCommand.register(program);

program.parse();
