import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { RecommendedModelsCommand } from '../../../src/commands/recommended-models-command.ts';
import { SkillsCommand } from '../../../src/commands/skills-command.ts';
import { providerWithKey } from '../../../src/config.ts';
import { Observability } from '../../../src/observability.ts';
import { browserErrorMessage } from '../../../src/utils/browser-errors.ts';
import { isVerboseMode, setQuietMode } from '../../../src/utils/logger.ts';
import { safeFilename } from '../../../src/utils/strings.ts';
import { clearActivityLine, trackActivityLine } from './activity-line.ts';
import { type EnvelopeData, renderEnvelope } from './envelope.ts';
import { PrimaHelp, npxHint } from './help.ts';
import type { Prima, PrimaOptions } from './prima.ts';

export const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

let rootOptions: () => any = () => ({});

function buildOptions(subcommand: any): PrimaOptions {
  const options = { ...rootOptions(), ...stripEmpty(subcommand) };
  return {
    config: options.config,
    path: options.path,
    instance: options.instance,
    incognito: options.incognito,
    ephemeral: options.ephemeral,
    framework: options.framework,
    noVision: options.vision === false,
    url: options.url,
    baseUrl: options.baseUrl,
    endpoint: options.endpoint,
    pwSession: options.pwSession,
    purpose: options.purpose,
    video: options.video,
    blur: options.blur,
    scale: options.scale,
  };
}

function stripEmpty(options: any): any {
  const present: any = {};
  for (const [key, value] of Object.entries(options || {})) {
    if (value === undefined) continue;
    present[key] = value;
  }
  return present;
}

function addCommonOptions(cmd: Command): Command {
  return cmd
    .option('-c, --config <path>', 'Path to explorbot configuration file')
    .option('-p, --path <path>', 'Working directory path')
    .option('-i, --instance <name>', 'Browser instance to drive')
    .option('--incognito', 'browser start opens a clean profile; by default one profile is kept per directory, so logins survive browser stop')
    .option('--model <model>', 'Main model, as provider/model-id')
    .option('--vision-model <model>', 'Model for screenshot analysis, as provider/model-id')
    .option('--ephemeral', 'Keep no state; config-free runs use a temp directory')
    .option('--framework <name>', 'Inactive: reported code targets codeceptjs or playwright')
    .option('--url <url>', 'Page to open when the session has no page yet')
    .option('--spec <path>', 'Docbot application spec directory or index.md to read as page knowledge')
    .option('--endpoint <ep>', 'Websocket endpoint of a browser server to attach to, skipping discovery')
    .option('--pw-session <title>', 'Title of the playwright-cli session to attach to')
    .option('--purpose <text>', 'What a series of commands is for; groups them into one Langfuse session, report and video')
    .option('--json', 'Print the result as JSON instead of text');
}

async function primaFor(options: any): Promise<Prima> {
  const { Prima } = await import('./prima.ts');
  Prima.applyEnv();
  if (options.ephemeral) process.env.EXPLORBOT_EPHEMERAL = '1';
  if (options.model) process.env.EXPLORBOT_AI_MODEL = options.model;
  if (options.visionModel) process.env.EXPLORBOT_VISION_MODEL = options.visionModel;
  if (options.spec) process.env.EXPLORBOT_SPEC = options.spec;
  return new Prima(buildOptions(options));
}

async function runPrima(options: any, command: string, run: (prima: Prima) => Promise<EnvelopeData>, opts: { browser?: boolean; record?: boolean } = {}): Promise<void> {
  const { browser = true, record = true } = opts;
  setQuietMode(!isVerboseMode());
  trackActivityLine();
  const prima = await primaFor(options);
  const startedAt = Date.now();

  let envelope: EnvelopeData;
  try {
    if (browser) await prima.start();
    await prima.startVideo();
    envelope = await Observability.run(command, { tags: ['prima'], sessionId: options.purpose && safeFilename(options.purpose) }, () => run(prima));
  } catch (error) {
    envelope = await prima.toolFailureEnvelope(command, error);
    envelope.verdict = { status: 'inconclusive', reason: 'prima failed before the command finished' };
  }

  await prima.stopVideo(envelope);
  if (record) prima.record(envelope, Date.now() - startedAt);
  clearActivityLine();
  if (options.json) console.log(JSON.stringify(envelope, null, 2));
  if (!options.json) console.log(renderEnvelope(envelope));
  if (npxHint()) console.error(`hint: ${npxHint()}`);
  await prima.stop().catch(() => {});
  process.exit(envelope.ok ? 0 : 1);
}

export function createPrimaCommands(name = 'prima'): Command {
  const cmd = new Command(name);
  cmd.description('Drives a web app through described behaviour, not locators');
  cmd.version(version, '-V, --version');
  cmd.option('--pw-session <title>', 'Title of the playwright-cli session to attach to');
  cmd.option('--url <url>', 'Page to open when the session has no page yet');
  const help = new PrimaHelp();
  cmd.addHelpText('before', `${help.mainUsage()}\n`);
  cmd.addHelpText('after', `\n${help.footer()}`);
  cmd
    .allowExcessArguments()
    .allowUnknownOption()
    .action(() => {
      if (cmd.args.length) cmd.error(`error: unknown command '${cmd.args[0]}'`);
      console.log(`${help.name} ${version}\n${help.bare()}`);
      if (npxHint()) console.log(`\n${npxHint()}`);
    });
  rootOptions = () => cmd.opts();

  addCommonOptions(
    cmd
      .command('browser')
      .description('Report the playwright-cli session prima drives; start opens one through playwright-cli, stop closes it, clear removes the profile kept for this directory')
      .argument('[action]', 'start, stop or clear', 'start')
      .argument('[url]', 'Page to open on start')
      .option('--scale <factor>', 'With start: the browser draws this many device pixels per page pixel, as a high density screen does, so recordings come out that much larger and stay sharp when a styled video moves the camera in; 1.5 for a presentation')
  ).action(async (action, url, options) => {
    if (!['start', 'stop', 'clear'].includes(action)) cmd.error(`error: unknown browser action '${action}', use start, stop or clear`);
    if (url) options.url = url;
    try {
      const prima = await primaFor(options);
      if (action === 'stop') console.log(await prima.browserStop());
      if (action === 'clear') console.log(await prima.browserClear());
      if (action === 'start') console.log(await prima.browserCheck());
    } catch (error) {
      console.error(browserErrorMessage(error));
      process.exit(1);
    }
    process.exit(0);
  });

  addCommonOptions(cmd.command('go <target>').description('Navigate to a url, a path, or a page described in plain words')).action(async (target, options) => {
    if (URL.canParse(target)) options.baseUrl = target;
    await runPrima(options, `go ${target}`, (prima) => prima.go(target));
  });

  addVideoOptions(addCommonOptions(cmd.command('do <instructions...>').description('Run instructions, one argument each'))).action(async (instructions, options) => {
    await runPrima(options, `do ${instructions.join(' ')}`, (prima) => prima.do(instructions));
  });

  addVideoOptions(addCommonOptions(cmd.command('check <scenario>').description('Run a scenario as a test, with verification')))
    .option('--expected <outcome>', 'An outcome the run must reach; repeat the flag for several', repeat, [])
    .action(async (scenario, options) => {
      await runPrima(options, `check ${scenario}`, (prima) => prima.check(scenario, options.expected));
    });

  addCommonOptions(cmd.command('ux [focus]').description('Review the area being worked on for UX issues, across breakpoints')).action(async (focus, options) => {
    await runPrima(options, ['ux', focus].filter(Boolean).join(' '), (prima) => prima.ux(focus));
  });

  addCommonOptions(cmd.command('video').description('Join the do and check recordings of a purpose into one video, with optional edits'))
    .option('--list', 'List the commands of the purpose with their numbers')
    .option('--only <numbers>', 'Commands to join, in this order, e.g. 0001,0003,0002; repeatable', repeat, [])
    .option('--caption <number=text>', 'Caption shown over one command, e.g. 0002="Add to cart", or from one of its steps on, e.g. 0002.3="Add to cart"; repeatable', repeat, [])
    .option('--speed <place=factor>', 'Play a command (3=2) or some of its steps (3.2-4=0.5) faster or slower; repeatable', repeat, [])
    .option('--hold <place=seconds>', 'Hold the last frame of a command (3=1.5) or of a step (3.4=1) for this long; repeatable', repeat, [])
    .option('--steps <number=steps>', 'Steps of one command to keep, by number or @from-to seconds, e.g. 0002=1,3-5 or 0002=@4.0-9.5; repeatable', repeat, [])
    .option('--step-time <seconds>', 'Longest a step may play; a longer step is sped up to fit')
    .option('--overlay <kind>', 'Show what each step logged over its video: console-errors, console-logs, network or network-errors; repeatable', repeat, [])
    .option('--keep-loading', 'Keep the moments a page only shows it is loading (spinners, skeletons, busy progress bars), which are cut out by default')
    .option('--style <name>', 'Make a presentation instead of a plain montage: title, framed recording, captions and check results. Built in: presentation')
    .option('--title <text>', 'Title of a styled video; the purpose when not given')
    .option('--subtitle <text>', 'With --style: one short line under the title on the cover')
    .option('--end <line>', 'With --style: a line of the end card, e.g. the product, what the video showed, an address; repeat for each line; no end card when not given', repeat, [])
    .option('--transition <kind>', 'With --style: how the video moves on at a cut, everywhere (fade) or at one place (1>3=zoom, 3.2>3.5=slide:0.6); cut, fade, slide or zoom; repeatable', repeat, [])
    .option('--zoom <place[=level][@area]>', 'With --style: move the camera onto the element a step clicked or filled, e.g. 3.2 or 3.2=2.5, or onto an area of the recording as x,y,width,height fractions, e.g. 3.2=@0.1,0.2,0.3,0.15; repeatable', repeat, [])
    .option('--focus <place>', 'With --style: dim all but the element a step clicked or filled, e.g. 4.1; repeatable', repeat, [])
    .option('--evidence <numbers>', 'Commands whose check results a styled video shows, e.g. 0002,0003; all of them when not given; repeatable', repeat, [])
    .option('--frames <moments>', 'With --style: draw only these moments, as pictures, instead of the video, in seconds or percent, e.g. 4s,50%; repeatable', repeat, [])
    .action(async (options) => {
      setQuietMode(!isVerboseMode());
      const output = await (await primaFor(options))
        .video({
          list: options.list,
          only: options.only,
          caption: options.caption,
          speed: options.speed,
          hold: options.hold,
          transition: options.transition,
          zoom: options.zoom,
          focus: options.focus,
          steps: options.steps,
          stepTime: options.stepTime,
          overlay: options.overlay,
          keepLoading: options.keepLoading,
          style: options.style,
          title: options.title,
          subtitle: options.subtitle,
          end: options.end,
          evidence: options.evidence,
          frames: options.frames,
        })
        .catch((error: unknown) => browserErrorMessage(error));
      console.log(output);
      process.exit(0);
    });

  addCommonOptions(cmd.command('state').description('Capture the current page without acting on it: state, open overlay, aria, html and screenshot')).action(async (options) => {
    await runPrima(options, 'state', (prima) => prima.state());
  });

  addCommonOptions(cmd.command('verify <assertion>').description('Assert one statement about the page as it is now, without acting on it')).action(async (assertion, options) => {
    await runPrima(options, `verify ${assertion}`, (prima) => prima.verify(assertion));
  });

  addCommonOptions(cmd.command('ask <question>').description('Answer a question about the current page').option('--no-vision', 'Answer from page structure only, without a screenshot')).action(async (question, options) => {
    await runPrima(options, `ask ${question}`, (prima) => prima.ask(question));
  });

  addCommonOptions(
    cmd.command('research').description('Map the current page and return verified locators').option('--data', 'Include data extraction in the map').option('--deep', 'Expand hidden elements for a deeper map').option('--fresh', 'Ignore the cached map and research the page again')
  ).action(async (options) => {
    await runPrima(options, 'research', (prima) => prima.research({ data: options.data, deep: options.deep, fresh: options.fresh }));
  });

  addVideoOptions(addCommonOptions(cmd.command('pw <fn>').description('Run a Playwright function expression against the open page'))).action(async (fn, options) => {
    await runPrima(options, `pw ${fn}`, (prima) => prima.pw(fn));
  });

  addCommonOptions(cmd.command('status [hash]').description('Show the output recorded for an earlier command, or with --purpose the current page and every command of that purpose')).action(async (hash, options) => {
    if (!hash) {
      await runPrima(options, 'status', (prima) => prima.purposeStatus(), { browser: false, record: false });
      return;
    }
    await runPrima(options, `status ${hash}`, (prima) => prima.status(hash), { browser: false, record: false });
  });

  addCommonOptions(cmd.command('report').description('Turn every command of a session into one html and markdown report')).action(async (options) => {
    setQuietMode(!isVerboseMode());
    console.log(await (await primaFor(options)).report().catch((error: unknown) => browserErrorMessage(error)));
    process.exit(0);
  });

  addCommonOptions(cmd.command('config').description('Show models, config file and paths used by this run')).action(async (options) => {
    setQuietMode(!isVerboseMode());
    const prima = await primaFor(options);
    console.log(await prima.config(options.json).catch((error: unknown) => browserErrorMessage(error)));
    await prima.stop().catch(() => {});
    process.exit(0);
  });

  cmd
    .command('install <component>')
    .description('Install a part that does not come with prima: video-editor, which prima video --style needs')
    .action(async (component) => {
      if (component !== 'video-editor') cmd.error(`error: unknown component '${component}', use video-editor`);
      const { VideoRenderer } = await import('./video/video-renderer.ts');
      for (const line of new VideoRenderer().install()) console.log(line);
    });

  RecommendedModelsCommand.register(cmd);

  SkillsCommand.register(cmd, { defaults: ['prima'], cli: PrimaHelp.invokedAs() });

  cmd
    .command('skill')
    .description('Alias of "skills install prima": print the skill that teaches a coding agent to use prima, or install it')
    .option('--install [scope]', 'Install for Claude Code, Codex and OpenCode: local (this project) or global (home directory)')
    .action((options) => {
      if (!options.install) {
        console.log(SkillsCommand.render('prima'));
        console.error(help.install());
        if (!providerWithKey()) console.error('\nNo provider API key is set: see "Getting an API key" in the skill.');
        return;
      }
      let scope: 'local' | 'global' = 'local';
      if (options.install !== true) scope = options.install;
      if (!['local', 'global'].includes(scope)) cmd.error(`error: unknown install scope '${scope}', use local or global`);
      for (const file of SkillsCommand.install({ names: ['prima'], scope })) console.log(`installed ${file}`);
    });

  return cmd;
}

function addVideoOptions(cmd: Command): Command {
  return cmd.option('--video', 'Record video for prima video; needs --purpose and ffmpeg').option('--blur <selector>', 'With --video: blur what this CSS selector matches while recording, such as names and photos of people; repeatable', repeat, []);
}

function repeat(value: string, all: string[]): string[] {
  return [...all, value];
}
