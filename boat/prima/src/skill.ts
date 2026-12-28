import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import dedent from 'dedent';
import { providerKeyHelp } from '../../../src/config.ts';

const SKILL_NAME = 'prima';
const SKILL_FILE = 'SKILL.md';
const SKILL_DIRS = ['.claude/skills', '.agents/skills'];

export class PrimaSkill {
  static render(): string {
    const keys = providerKeyHelp().map((line) => `- ${line}`);
    return `${[SKILL, '', KEY_SECTION, '', ...keys].join('\n')}\n`;
  }

  static scopes(): string[] {
    return Object.keys(installRoots());
  }

  static install(scope: string, roots = installRoots()): string[] {
    const root = roots[scope];
    return SKILL_DIRS.map((dir) => {
      const file = path.join(root, dir, SKILL_NAME, SKILL_FILE);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, PrimaSkill.render(), 'utf-8');
      return file;
    });
  }
}

function installRoots(): Record<string, string> {
  return { local: process.cwd(), global: homedir() };
}

const SKILL = dedent(`
  ---
  name: ${SKILL_NAME}
  description: Use for any browser work — checking a behaviour, driving a web app, filling a form, reading a page — through prima-cli instead of driving playwright-cli step by step. Trigger on "prima", on a browser task described as behaviour, and whenever playwright-cli would otherwise be driven one click at a time.
  ---

  # Prima

  Declarative browser testing: state what must be true, prima finds the clicks.

  ## Why not drive playwright-cli yourself

  - One call runs a whole job; snapshots stay inside prima, not in your context
  - No locators to guess; page maps and recorded experience are reused
  - A verdict is settled against a screenshot and the page structure, not "the click did not throw"
  - Every command leaves aria, html and screenshot on disk; nothing to re-capture

  ## Run it

  - Call \`prima-cli\` directly; install once with \`npm install -g prima-cli\`
  - \`npx prima-cli\` works without installing, but adds about 5 seconds to every call

  ## Session

  - \`prima-cli browser start <url>\` opens it, \`prima-cli browser stop\` closes it; both hand over to playwright-cli, prima only attaches
  - \`prima-cli browser start\` on an open session reports it
  - \`--pw-session <title>\` picks one when several are open
  - Parallel jobs need one \`--instance\` each

  ## Pick the command by intent

  - Does this behaviour work? → \`check "<outcome>" --expected "<result>"\` (repeat \`--expected\`)
  - Put the app into a state → \`do "<step>" "<step>" ...\`
  - Is this true of the page now? → \`verify "<one claim>"\`
  - What does the page show? → \`ask "<question>"\`
  - Where am I, is a dialog open, give me the files? → \`state\`: no AI, nothing touched; prints url, state, open overlay and paths to aria, html and screenshot
  - What is on this page, with locators → \`research\`
  - Is this area usable? → \`ux [focus]\`
  - Get to a page → \`go <url | path | page in words>\`
  - No wording can reach it → \`pw "({ page }) => ..."\`

  ## Write declaratively

  - State the outcome, never the click path; never pass a locator to \`check\` or \`do\`
  - \`check\` judges, \`do\` acts, \`ask\` reads: a scenario that only lists or reports gives \`check\` nothing to settle
  - Give \`do\` the whole remaining sequence in one call; one step per call throws the saving away
  - One \`verify\`, one claim
  - \`check\` starts on the page already open and never reloads it
  - \`check\` and \`do\` run for minutes; do not kill and retry

  ## Read the reply

  - \`verdict:\` opens \`### Result\` on \`check\` and \`do\`: PASSED, FAILED, or INCONCLUSIVE when the run settled nothing about the app (re-run it rather than reporting a bug); the exit code follows \`ok\`; do not re-check a PASSED outcome
  - \`not verified\`: never checked, not false
  - \`CONTRADICTION\`: screenshot and run log disagree and the page could not settle it; treat as an app bug, read \`### Artifacts\`
  - \`resolved:\` under an outcome: a dispute was settled, the verdict stands
  - \`??\` on a step: it ran, the run ended before confirming it
  - \`### Warning\` about the run log alone: no vision model backed the outcome
  - \`(redirected: ...)\` after \`go\`: a login wall or access rule; sign in with \`do\`, go again

  ## Before dropping to \`pw\`

  - A control's value or state → grep \`aria.yml\` from the last command
  - What a step changed → the \`N-*.diff.yaml\` that \`do\` wrote
  - A locator → \`research\`
  - Never take a \`playwright-cli snapshot\` after a prima command; it is already on disk
  - \`pw\` is for what words cannot reach: storage, computed styles, a forced reload

  ## Record video

  - Record with \`--video\` only when the user asks for a video, and only once the flow works; a check or verification runs without it. The video is evidence, not a debugging aid
  - Record only through \`--video\` and join with \`video\`: a recording started any other way, such as \`playwright-cli video-start\`, shows no action cursor and keeps no step times to cut by
  - Never build a recorder of your own, such as a screencast, frame grabs or a page composited over a recording: what Prima records is what \`video\` cuts, captions, zooms and renders. When Prima cannot give the video something, tell the user instead
  - Prima's pointer moves to each element a step acts on and presses it, and that shows the click: draw no rings, ripples, cursors or other click marks of your own, on the page or in a scene
  - \`--blur <selector>\` with \`--video\`, repeatable, blurs what a CSS selector matches for the whole recording, across pages: names, photos and other details of real people
  - A video of a working feature shows only the steps that prove it: leave out failed, retried and recovery steps
  - A video of a defect shows the steps that lead to it and the moment it appears; leave out automation trouble before them
  - Record the whole flow in one \`do\`, one argument per step, then run \`video\` once. Splitting the flow into commands only adds start-up time to each
  - \`video --list\` numbers each command's steps with their time; pick them with \`--steps <command>=<steps>\`, or a span in seconds with \`--steps <command>=@4.0-9.5\`, caption them with \`--caption <command>.<step>=<text>\`, and give the result time to be read with \`--hold <command>=<seconds>\` and slow a flow that plays too fast with \`--speed <command>=0.5\`
  - Moments where a page only shows it is loading (spinners, skeletons, busy progress bars that come and go while the pointer rests) are cut out by \`video\` itself, and \`video --list\` shows where: do not cut them by hand. \`--keep-loading\` keeps them, for a video about loading
  - Asked for the same video with a change: run the steps that worked last time again, with the change in them. No rehearsal, no exploring
  - Judge a recording only by whether it shows what the user asked to see. Anything else on the page that moved or changed meanwhile is not a finding: do not investigate it, do not record again because of it
  - Record again only when the steps or their result cannot be made out; cutting, captions and \`--hold\` fix the rest
  - \`--step-time\` caps how long a step plays; \`--overlay <kind>\`, repeatable, shows a step's console-errors, console-logs, network or network-errors over that step only
  - When the video must be the original take, untouched, such as evidence attached to a bug report: rehearse the steps without \`--video\`, then record them once with \`pw --video\` as one Playwright function. A script runs without pauses to think, so the take shows only the steps. Say what each step does with \`await caption('text')\`, which the function gets beside \`page\`: it shows the caption on a dark plate at the foot of the frame, as styled videos do, until the next one, and \`caption('')\` takes it away. Write no caption markup of your own. End with \`page.waitForTimeout(1500)\` on the result. Hand over the \`video:\` file that \`pw\` prints as it is: \`video\` cuts and encodes again, so it makes a montage, not an original take. The take has the size of the browser window: \`playwright-cli resize 1280 720\` gives 720p

  ## Presentation video

  - For a video that will be shown to other people add \`--style presentation\` to \`video\`: a title, the recording over the whole frame with a caption for each step at the bottom, and the results of every \`check\` of the purpose, as a 1920x1080 WebM at 30 frames a second
  - Record the flow with one \`do --video\`, run \`check\` with an \`--expected\` for each thing worth proving, then run \`video --style presentation\` with \`--title\` and a \`--caption\` for each step. Write \`--expected\`, title and captions in the language of the viewers: they are shown as written
  - Start the browser with \`prima-cli browser start <url> --scale 1.5\` and run \`playwright-cli resize 1920 1080\` before the \`do\`: the page is laid out at the size of the video and recorded with 1.5 times its pixels, so the video stays sharp, also where \`--zoom\` moves the camera in up to 1.5 times. \`browser start\` prints the size recordings come out at; a browser open without that scale has to be stopped first
  - \`--subtitle\` puts one short line under the title on the cover; each \`--end\` adds a line to an end card, such as the product, what the video showed and an address. The cover opens into the first screen of the recording and the end card closes over its last one
  - Waits inside a step are cut down to a beat without being asked. Give the result 1.5 to 3 seconds with \`--hold\`: the camera moves in on it slowly meanwhile
  - Keep a caption to a few words: what the user does or gets in that step
  - Effects take a place: \`3\` is command 0003, \`3.2\` its step 2, \`3.2-4\` steps 2 to 4, \`1>3\` the cut from command 1 to 3, \`3.2>3.5\` a cut inside a command. \`--zoom 3.2\` (or \`3.2=1.3\`) moves the camera onto the element the step clicked or filled, and \`--zoom 3.2=1.3@0.1,0.2,0.3,0.15\` onto an area of the recording instead, as x,y,width,height in fractions of a frame, when the step shows more than its element or acted on none, \`--focus 3.2\` dims all around it, \`--transition 1>3=slide\` (\`cut\`, \`fade\`, \`slide\`, \`zoom\`, optionally \`:seconds\`) moves on at a cut; \`--transition fade\` without a place sets every cut. \`--speed\` and \`--hold\` take a step as well: \`--hold 3.4=1\`
  - \`video --list\` marks the steps that acted on an \`element\`: only those can be zoomed or focused. Zoom or focus only the steps the story turns on, not every step
  - The results are shown as they were judged. A check that failed and was fixed is run again with the same \`--expected\` text: the latest result of a text counts
  - The command prints a project folder. Look at its \`strip\` contact sheet; when the picture needs work, read \`STYLE.md\` there, edit \`design.json\` and \`scenes/*.svg\`, and run the same \`video\` command again. It keeps those edits and renews the recordings and results

  ## Setup

  - A provider API key in the environment is enough; prima picks that provider's recommended models
  - No key set: see "Getting an API key" below
  - \`prima-cli recommended-models\` lists providers, their models and which keys are set
  - \`PRIMA_CLI_AI_PROVIDER\` chooses between several keys; \`PRIMA_CLI_AI_MODEL\` pins a model as provider/model-id
  - \`prima-cli config\` shows what this directory resolves to
  - \`--purpose "<goal>"\` groups commands; \`report\` and \`video\` build from it
`);

const KEY_SECTION = dedent(`
  ## Getting an API key

  When a command reports that no AI model is usable, ask the user which provider they use and give them its line. One key is enough.
`);
