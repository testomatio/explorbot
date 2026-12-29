---
name: prima
description: Use for any browser work — driving a web app, checking a behaviour, filling a form, reading a page — via npx prima-cli, in preference to npx playwright-cli, which prima runs on top of and falls back to. Covers npx prima-cli check, do, pw, verify, ask, research, go, state, ux, video, report, browser, config, recommended-models, and session setup. Trigger on "prima", "prima-cli", "npx prima-cli", on a browser task described as behaviour ("confirm the editor saves"), and whenever npx playwright-cli would otherwise be driven step by step.
license: MIT
metadata:
  author: Testomat.io
  version: 0.5.0
---

# Prima

Prima is an AI layer on top of playwright-cli. It drives the browser playwright-cli already has open, taking behaviour described in words instead of locators, and returns a plain-text envelope. Invoke prima through npx (`npx prima-cli ...`); invoke playwright-cli as installed — bare `playwright-cli ...` when it is installed globally, otherwise `npx -y @playwright/cli ...`. Never use `npx playwright-cli@latest`: that package name does not exist and fails with "could not determine executable to run".

**Prefer prima to playwright-cli for anything on a web page.** Snapshots stay inside prima instead of landing in your context, and it reuses the research maps and recorded experience it already has for a page — so a scenario costs a fraction of the tokens of the same scenario driven by hand. Use `playwright-cli` directly when prima has no command for the job, or when no AI model is configured (`pw` still works then).

Call `prima-cli` directly when it is installed (`npm install -g prima-cli`). `npx prima-cli` works without installing, but adds a few seconds to every call.

## Models and Providers

Prima needs AI models taken from the environment — there is no init step. Multiple AI providers are supported (OpenRouter, OpenAI, Anthropic, Groq, Mistral, Google).

To inspect all supported providers, their recommended models per role, and see which API keys are already configured in the environment, run:

```bash
npx prima-cli recommended-models
```

Always use `npx prima-cli recommended-models` to guide the user in setting up their keys and provider choice.

### 1. By Provider (recommended)

Export the API key and set the provider variable. Prima will automatically select that provider's recommended models for all three roles (`model` for fast execution, `visionModel` for screenshots, `agenticModel` for smart planning):

```bash
# OpenRouter
export OPENROUTER_API_KEY="sk-or-..."
export PRIMA_CLI_AI_PROVIDER=openrouter

# OpenAI
export OPENAI_API_KEY="sk-..."
export PRIMA_CLI_AI_PROVIDER=openai

# Anthropic
export ANTHROPIC_API_KEY="sk-ant-..."
export PRIMA_CLI_AI_PROVIDER=anthropic

# Groq
export GROQ_API_KEY="gsk_..."
export PRIMA_CLI_AI_PROVIDER=groq

# Mistral
export MISTRAL_API_KEY="..."
export PRIMA_CLI_AI_PROVIDER=mistral

# Google
export GOOGLE_GENERATIVE_AI_API_KEY="..."
export PRIMA_CLI_AI_PROVIDER=google
```

### 2. By Pinning Individual Models

To pin every role explicitly without a provider variable, or to mix providers, use `provider/model-id`:

```bash
export PRIMA_CLI_AI_MODEL=openrouter/openai/gpt-oss-20b:nitro        # fast / general
export PRIMA_CLI_VISION_MODEL=openrouter/openai/gpt-5.6-luna         # screenshots
export PRIMA_CLI_AGENTIC_MODEL=openrouter/openai/gpt-5.6-luna        # smart / agentic
```

### Vision Model

Screenshot analysis needs a vision model:
- When using `PRIMA_CLI_AI_PROVIDER`, the provider's recommended vision model is picked automatically.
- When pinning individual models, set `PRIMA_CLI_VISION_MODEL` (or pass `--vision-model <model>` for a single run). Without it prima still runs, but `check` settles outcomes from the run log rather than inspecting the screenshot.

### Inspecting Configuration

- `npx prima-cli config` prints what this directory resolves to; `--json` for machine form.
- Every `PRIMA_CLI_*` variable mirrors the `EXPLORBOT_*` variable (`PRIMA_CLI_AI_PROVIDER` / `EXPLORBOT_AI_PROVIDER`, `PRIMA_CLI_AI_MODEL` / `EXPLORBOT_AI_MODEL`, `PRIMA_CLI_VISION_MODEL` / `EXPLORBOT_VISION_MODEL`, `PRIMA_CLI_AGENTIC_MODEL` / `EXPLORBOT_AGENTIC_MODEL`) and wins over it, so an existing Explorbot setup is not disturbed.

## Getting an API key

When a command reports that no AI model is usable, ask the user which provider they use and give them its line. One key is enough.

<!-- provider-keys -->

## Session

Prima attaches to the session playwright-cli has open and disconnects when done, never closing it on its own:

```bash
playwright-cli open <url>      # start
npx prima-cli <command> ...    # drive
playwright-cli close           # end
```

- With no session open, every prima command fails and prints the `playwright-cli open` command to run. Run it, then retry.
- `npx prima-cli browser start <url>` opens the page through playwright-cli and hands over to it; prima only attaches. `browser stop` closes it, `browser clear` removes the profile kept for this directory.
- `npx prima-cli browser start` on an open session reports it.
- `--pw-session <title>` picks the session when several playwright-cli sessions are open. `--endpoint <ep>` attaches to a browser server directly, skipping discovery.
- Prima requires Node.js 22+.
- Every command is logged as it runs; `npx prima-cli report` turns the session into an html and markdown report, browser open or not. `--purpose "<goal>"` groups commands; `report` and `video` build from it.
- `npx explorbot prima <command>` runs the same tool if explorbot is already installed.

## Tiers

Start at `check`. Come down a rung only when the one above cannot hold the work.

```bash
npx prima-cli check "a workflow can be created and appears in the list" --expected "the new workflow is listed"
npx prima-cli do "open the account menu" "choose settings" "switch the theme to dark" "check it took effect"
npx prima-cli pw "({ page }) => page.click('[data-test=submit]')"
```

- **Pass `do` the whole remaining sequence, never one step per call** — that is the entire cost advantage.
- `pw` takes executable code only. Never give it a description; never give `check`/`do` a locator.
- **`check` settles outcomes; it does not report.** Asking it to "list the fields" or "report what is shown" gives it nothing to settle and comes back `not verified`. Questions go to `ask`, navigation to `do`.
- `verify` takes exactly **one** assertion — several arguments is an error, not several claims. Repeat the command, or write one sentence.
- `check` and `do` legitimately run for minutes. Do not kill and retry.
- `check` runs on the page already open and never reloads it, so an open dialog, a selected tab or a filled form survives it.
- `--expected` is repeatable for several outcomes; without it the scenario text is the single expected outcome.
- Below `pw` sits playwright-cli itself.

Pick the command by intent:

- Does this behaviour work? → `check "<outcome>" --expected "<result>"`
- Put the app into a state → `do "<step>" "<step>" ...`
- Is this true of the page now? → `verify "<one claim>"`
- What does the page show? → `ask "<question>"`
- Where am I, is a dialog open, give me the files? → `state`: no AI, nothing touched; prints url, state, open overlay and paths to aria, html and screenshot
- What is on this page, with locators → `research`
- Is this area usable? → `ux [focus]`
- Get to a page → `go <url | path | page in words>`
- No wording can reach it → `pw "({ page }) => ..."`

Also, with the argument each takes:

```bash
npx prima-cli ask "<question>"        # --no-vision answers from structure only
npx prima-cli verify "<assertion>"    # alias assert
npx prima-cli go "<target>"           # a url, a path, or a page described in words
npx prima-cli ux [focus]              # a page area in words
npx prima-cli status <hash>
```

`research`, `state`, `report`, `video`, `config`, and `recommended-models` take no argument, and `browser` takes only its subcommand. `research` maps the whole page it is on — `--data` includes extraction, `--deep` expands hidden elements, `--fresh` re-maps past the cache; a question about that page goes to `ask` instead. Run `npx prima-cli <command> --help` for each.

## Reading the envelope

- **Trust the verdict in `### Result`.** Re-verifying a PASSED outcome with another command is the waste this tool exists to remove.
- `ok: true` means the action you asked for landed; nothing is substituted or retried along a different route.
- `verdict:` opens `### Result` on `check` and `do`: PASSED, FAILED, or INCONCLUSIVE when the run settled nothing about the app (re-run it rather than reporting a bug); the exit code follows `ok`.
- `### Steps` marks each line `ok`, `FAIL` or `??`. `??` is an instruction that ran but the run ended without confirming — the actions that ran are listed above it, judge from those. Only `FAIL` and an instruction the page could not carry out fail the command.
- `not verified` means the run never checked that outcome — not that it is false, and not a failure.
- **When the run and the picture disagree, the page structure breaks the tie.** An outcome followed by a `resolved:` line was disputed and settled: the accessibility tree sided with the screenshot, so the run log was wrong and the PASSED or FAILED stands. Trust it like any other verdict; both sides stay quoted beneath it.
- **`CONTRADICTION` is a finding, not a verdict to argue with.** It remains only when the tie could not be broken, or when the tree sided with the run: the page holds something it does not display, and its `resolved:` line names that as a likely rendering bug. Both sides are quoted under the outcome, and `### Artifacts` names the html, aria and screenshot on disk — read those and judge the page yourself. Treat it as a bug in the app and look at it before anything else.
- **`go` to a url does not chase redirects.** `(redirected: <target> → <url>)` under `### Page` is the result: a login wall or an access rule sent the browser elsewhere. When that is not what you are testing, sign in with `do` first and go again.
- A `### Warning` saying the outcomes came from the run log alone means no screenshot backed them: set `PRIMA_CLI_VISION_MODEL` (or pass `--vision-model`), and until then do not trust a visual claim from `check`.
- A run that could not complete says so, rather than reporting it as a failure of the app.
- `npx prima-cli config` shows which model answers for each role.

## Artifacts

Every command writes down what it saw. The envelope's last line names it — `details: prima status <hash>` — and `do` prints the directory outright as `page after each step:`. Under `<site>/output/prima/<hash>/`:

- `aria.yml` — the whole page's accessibility tree, **with values and states**: `switch "Click elements" [checked]`, `spinbutton "Max pages": "20"`, `combobox "Scope": Default`.
- `page.html` — the DOM as it stood.
- `status.json` — url, title, state, visit count.
- `page.png` — only when a vision model ran.
- `do` adds a set per step: `N-<action>.aria.yaml`, `N-<action>.html`, and `N-<action>.diff.yaml`, which names what that step changed as `toggled` / `added` / `removed`.

**Never take a `playwright-cli snapshot` after a prima command.** The tree is already on disk, it carries values and states that snapshot does not, and grepping it costs nothing:

```bash
grep -nE "Scope|Click elements|Advanced" <dir>/aria.yml
```

`prima status <hash>` prints the paths, but it drives the browser — read it while the session is still open, or go to the directory yourself.

## Before you drop to `pw`

Most `pw` calls are a question the tiers above have already answered.

- **A control's state or value** — grep `aria.yml` from the last command. Do not query the DOM for something already written down.
- **What a click changed** — `do`'s `N-*.diff.yaml`, not a snapshot before and after.
- **A locator** — `research` returns verified ones for the page.
- **Something missing from a screenshot** — the shot is the viewport, so anything below the fold is absent from it. Scroll it into view with `do`, or read `aria.yml`, which covers the whole page. A vision model that cannot see a control has not shown it is not there.

`pw` earns its place only where no wording can reach: seeding `localStorage`, reading a computed style, forcing a reload. It returns under `### Value`. A locator matching nothing costs a 3000ms timeout and fails the command, so read through `page.evaluate` and act through locators.

## Visual questions

Layout, position, colour, overlap, whether something is cut off — an accessibility tree does not carry any of it, and neither does an assertion that passed.

- `check` settles its outcomes against a screenshot of the final page. What a user can see is the proof; the run log only says what was done.
- `ask "<question>"` — reads a screenshot, answers in prose. Use for anything open-ended about appearance.
- `verify` proves claims with assertions; each comes back PASSED or FAILED with its playwright form, no overall verdict — read the lines and decide. A FAILED line carries its error beneath it: a missing text or element settles the claim as false, but a syntax or locator error means the assertion never ran, so the claim is still open. When no assertion can express a claim it reports "none ran" instead of judging it failed.

## Record video

- Record with `--video` only when the user asks for a video, and only once the flow works; a check or verification runs without it. The video is evidence, not a debugging aid
- Record only through `--video` and join with `video`: a recording started any other way, such as `playwright-cli video-start`, shows no action cursor and keeps no step times to cut by
- Never build a recorder of your own, such as a screencast, frame grabs or a page composited over a recording: what Prima records is what `video` cuts, captions, zooms and renders. When Prima cannot give the video something, tell the user instead
- Prima's pointer moves to each element a step acts on and presses it, and that shows the click: draw no rings, ripples, cursors or other click marks of your own, on the page or in a scene
- `--blur <selector>` with `--video`, repeatable, blurs what a CSS selector matches for the whole recording, across pages: names, photos and other details of real people
- A video of a working feature shows only the steps that prove it: leave out failed, retried and recovery steps
- A video of a defect shows the steps that lead to it and the moment it appears; leave out automation trouble before them
- Record the whole flow in one `do`, one argument per step, then run `video` once. Splitting the flow into commands only adds start-up time to each
- `video --list` numbers each command's steps with their time; pick them with `--steps <command>=<steps>`, or a span in seconds with `--steps <command>=@4.0-9.5`, caption them with `--caption <command>.<step>=<text>`, and give the result time to be read with `--hold <command>=<seconds>` and slow a flow that plays too fast with `--speed <command>=0.5`
- Moments where a page only shows it is loading (spinners, skeletons, busy progress bars that come and go while the pointer rests) are cut out by `video` itself, and `video --list` shows where: do not cut them by hand. `--keep-loading` keeps them, for a video about loading
- Asked for the same video with a change: run the steps that worked last time again, with the change in them. No rehearsal, no exploring
- Judge a recording only by whether it shows what the user asked to see. Anything else on the page that moved or changed meanwhile is not a finding: do not investigate it, do not record again because of it
- Record again only when the steps or their result cannot be made out; cutting, captions and `--hold` fix the rest
- `--step-time` caps how long a step plays; `--overlay <kind>`, repeatable, shows a step's console-errors, console-logs, network or network-errors over that step only
- When the video must be the original take, untouched, such as evidence attached to a bug report: rehearse the steps without `--video`, then record them once with `pw --video` as one Playwright function. A script runs without pauses to think, so the take shows only the steps. Say what each step does with `await caption('text')`, which the function gets beside `page`: it shows the caption on a dark plate at the foot of the frame, as styled videos do, until the next one, and `caption('')` takes it away. Write no caption markup of your own. End with `page.waitForTimeout(1500)` on the result. Hand over the `video:` file that `pw` prints as it is: `video` cuts and encodes again, so it makes a montage, not an original take. The take has the size of the browser window: `playwright-cli resize 1280 720` gives 720p

## Presentation video

- For a video that will be shown to other people add `--style presentation` to `video`: a title, the recording over the whole frame with a caption for each step at the bottom, and the results of every `check` of the purpose, as a 1920x1080 WebM at 30 frames a second
- When `video --style` answers that the video editor is not installed, run `npx prima-cli install video-editor` once and repeat the command. When that fails, make the video without `--style` and tell the user why it is a plain montage
- Record the flow with one `do --video`, run `check` with an `--expected` for each thing worth proving, then run `video --style presentation` with `--title` and a `--caption` for each step. Write `--expected`, title and captions in the language of the viewers: they are shown as written
- Start the browser with `prima-cli browser start <url> --scale 1.5` and run `playwright-cli resize 1920 1080` before the `do`: the page is laid out at the size of the video and recorded with 1.5 times its pixels, so the video stays sharp, also where `--zoom` moves the camera in up to 1.5 times. `browser start` prints the size recordings come out at; a browser open without that scale has to be stopped first
- `--subtitle` puts one short line under the title on the cover; each `--end` adds a line to an end card, such as the product, what the video showed and an address. The cover opens into the first screen of the recording and the end card closes over its last one
- Waits inside a step are cut down to a beat without being asked. Give the result 1.5 to 3 seconds with `--hold`: the camera moves in on it slowly meanwhile
- Keep a caption to a few words: what the user does or gets in that step
- Effects take a place: `3` is command 0003, `3.2` its step 2, `3.2-4` steps 2 to 4, `1>3` the cut from command 1 to 3, `3.2>3.5` a cut inside a command. `--zoom 3.2` (or `3.2=1.3`) moves the camera onto the element the step clicked or filled, and `--zoom 3.2=1.3@0.1,0.2,0.3,0.15` onto an area of the recording instead, as x,y,width,height in fractions of a frame, when the step shows more than its element or acted on none, `--focus 3.2` dims all around it, `--transition 1>3=slide` (`cut`, `fade`, `slide`, `zoom`, optionally `:seconds`) moves on at a cut; `--transition fade` without a place sets every cut. `--speed` and `--hold` take a step as well: `--hold 3.4=1`
- `video --list` marks the steps that acted on an `element`: only those can be zoomed or focused. Zoom or focus only the steps the story turns on, not every step
- The results are shown as they were judged. A check that failed and was fixed is run again with the same `--expected` text: the latest result of a text counts
- The command prints a project folder. Look at `sheet.jpg` there; when the picture needs work, read `STYLE.md`, edit `preset.json`, `style.css` and `scenes/*.js`, check single moments with `--frames 4s,50%`, and run the same `video` command again. It keeps those edits and renews the recordings and results
