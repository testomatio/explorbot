# prima-cli

Prima is a high-level AI browser driver. You describe the behaviour you want checked, and it works out how to reach it — instead of writing selectors and step-by-step click paths.

It drives a browser opened by [playwright-cli](https://www.npmjs.com/package/playwright-cli), or one of its own.

```bash
npx prima-cli check "a workflow can be created and appears in the list" --expected "the new workflow is listed"
```

## Install

```bash
npm install -g prima-cli      # install it
npx prima-cli --help          # or run without installing
```

Install it when an agent drives it: `npx` adds about 5 seconds to every call.

Prima also ships inside [explorbot](https://www.npmjs.com/package/explorbot), so `npx explorbot prima <command>` runs the same tool if you already have it.

Requires Node.js 22.13+. Playwright browsers come from `npx playwright install chromium`.

## Session

Prima drives a browser opened by `playwright-cli` and never launches one itself. `browser start` and `browser stop` hand over to `playwright-cli open` and `playwright-cli close`:

```bash
prima-cli browser start https://app.example.com
prima-cli check "the settings page saves a changed theme"
prima-cli browser stop
```

`browser start` reports the session when one is already open. `--pw-session <title>` names the session to open or close. A session you opened with `playwright-cli open` yourself works the same way.

`browser start` keeps one browser profile per directory, so a login survives `browser stop` and the next `browser start` in that directory is already signed in. Profiles live in `~/.explorbot/profiles`, one per directory and `--pw-session`. `--incognito` opens a clean profile instead; `browser clear` closes the session and removes the kept one.

`browser start --scale 1.5` starts the browser drawing 1.5 device pixels for each page pixel, as a high-density screen does: the page keeps its layout and recordings come out 1.5 times larger, so a presentation video stays sharp where the camera moves in. A session already open at another scale has to be stopped first.

## Commands

| Command | What it does |
| --- | --- |
| `check <scenario>` | Run a scenario end to end as a test, verify it, and report the steps it took |
| `do <instructions...>` | Run high-level instructions tester-style, one argument per instruction |
| `verify <assertion>` | Assert a statement about the current page |
| `ask <question>` | Answer a question about the current page |
| `state` | Capture the current page without acting on it: url, state, open overlay, and the aria, html and screenshot files |
| `research` | Map the current page and return verified locators |
| `ux [focus]` | Review the area being worked on for UX issues at the current width, 768px and 375px |
| `go <target>` | Navigate to a url, a path, or a page described in plain words |
| `pw <fn>` | Run a Playwright function expression against the open page |
| `status <hash>` | Print the output of an earlier command again, with its artifacts |
| `status --purpose <text>` | Show the current page and every command run with that purpose, with its verdict |
| `report` | Turn every command of a session into one html and markdown report |
| `video` | Join and edit the `do` and `check` recordings of a purpose into one video |
| `install video-editor` | Install what `video --style` needs |
| `browser start [url]` | Open a playwright-cli session for prima to drive, or report the one already open |
| `browser stop` | Close the playwright-cli session |
| `browser clear` | Close the session and remove the profile kept for this directory |
| `config` | Show models, config file and paths used by this run |
| `skill` | Print the skill that teaches a coding agent to use prima, or install it with `--install` |

`check` takes an outcome rather than a click path. It runs on the page you are already on and never reloads it, so an open dialog survives the check. Each `--expected` outcome comes back as PASSED, FAILED, CONTRADICTION or not verified — settled against a screenshot of the whole page, because what a user can see is the proof.

`do` accounts for every instruction you gave: each is reported as ok, FAIL or ??. Nothing runs past the last instruction.

`check` and `do` open with a `verdict:` line: PASSED, FAILED, or INCONCLUSIVE when the run could not settle anything about the app, such as when it stopped before finishing or the model call failed. A console error raised during a step is listed under that step.

`--json` prints the result as JSON instead of text, on every command that prints a result.

`ux` reviews one area, not the whole page. A named focus is shown first with at most one click, which may open a dialog, tab or section or go to another page; nothing is submitted, and when no click leads to it the command fails without reviewing. The area reviewed is the dialog or region open on the page, else the focus you named, else the area your session's commands on this page acted in, else the main content. It measures target sizes, spacing, overflow, text size, zoom and motion at each width, runs axe on the area, and asks the model to judge copy, forms and navigation against the rules in `rules/quartermaster/ux/`. Findings are ranked Critical to Low. It reports problems only: no replacement wording and no colors or styles, since the project owns those. Override a rule by placing a file of the same name in `./rules/quartermaster/ux/`, or add your own with `ai.agents.quartermaster.rules`.

## Purpose and video

`--purpose <text>` marks a series of commands as working toward one goal. Every command run with the same text joins one Langfuse session, and `report --purpose <text>` reports just those commands, even across browser restarts.

Each command run with a purpose gets a number, `#0001`, `#0002` and so on in hex, printed on its `purpose:` line.

`--video` on `do`, `check` or `pw` records the command; `pw --video` records a Playwright script as one take, without pauses for the model to think; the function gets `caption(text)` beside `page`, which shows a caption on a dark plate until the next one. `--blur <selector>`, repeatable, blurs what a CSS selector matches for the whole recording, such as names and photos of people. `video --purpose <text>` joins the recordings into one webm and prints its path:

```bash
prima-cli do "add an item to the cart" --purpose "checkout" --video
prima-cli check "the cart total updates" --purpose "checkout" --video
prima-cli video --purpose "checkout"
```

While `--video` records a `check`, each step is printed with `@12.4s`, its offset into that command's `video.webm`. Every recording also keeps the time of each browser step, with what the page logged and requested during it, so `video` can cut by step.

Without options, every command that passed is joined in run order. Waits are condensed, so a still frame holds for at most a second, and a recording where nothing moved on screen is left out. Recording needs `ffmpeg` on PATH.

Edits refer to commands by number:

| Option | Effect |
| --- | --- |
| `--list` | List the purpose's commands with number, result and whether a recording exists, and each recorded step with its number and time |
| `--only 0003,0001` | Join only these commands, in this order; failed ones may be picked |
| `--steps 0002=1,3-5` | Keep only these steps of a command; `0002=@4.0-9.5` keeps a span in seconds. Without `--only`, the commands named here are joined, in this order |
| `--step-time 1s` | Longest a step plays; a 5s step is sped up 5 times, a shorter one keeps its speed |
| `--overlay console-errors` | Show what each step logged over that step only: `console-errors`, `console-logs`, `network` or `network-errors`; repeat for several |
| `--keep-loading` | Keep the moments a page only shows it is loading. By default they are cut out: spinners, skeletons and busy progress bars that come and go while the pointer rests, and what `playwright.spinnerSelectors` in the config matches. `--list` shows where they were found |
| `--caption 0001="Add to cart"` | Show a caption over one command; `0001.3="Add to cart"` shows it from step 3 until the next captioned step |
| `--speed 0001=2` | Play one command faster (`2`) or slower (`0.5`); `1.2-4=0.5` slows steps 2 to 4 only |
| `--hold 0003=3` | Hold the last frame of one command for 3 seconds; `3.4=1` holds step 4 for a second |

`--caption`, `--speed`, `--hold` and `--steps` repeat for several commands:

```bash
prima-cli video --purpose "checkout" --only 0002,0001 --caption 0002="Cart total updates" --speed 0001=2 --hold 0002=3
prima-cli video --purpose "checkout" --caption 0001.1="Add to cart" --caption 0001.4="Check the total" --hold 0001=3
prima-cli video --purpose "checkout" --steps 0001=2-4 --steps 0003=1,5 --step-time 1s --overlay console-errors --overlay network-errors
```

A step is cut from its start until the next step starts, at most 1.5 seconds past its end, so the page has time to show the result.

The quickest way to a finished video is one `do --video` with every step as its own argument, then one `video` with a caption per step.

### Presentation videos

`--style presentation` makes a WebM to show to other people instead of a plain montage: a cover, the recording over the whole frame with a caption for each step at the bottom, the results of the purpose's checks and an end card. Waits inside steps are cut down to a beat.

```bash
prima-cli do "add tea to the cart" "open the cart" "place the order" --purpose "checkout" --video
prima-cli check "the order is placed" --expected "a confirmation is shown" --expected "the cart is empty" --purpose "checkout"
prima-cli video --purpose "checkout" --style presentation --title "An order takes three clicks" --caption 0001.1="Add tea to the cart" --caption 0001.2="Open the cart" --caption 0001.3="Place the order"
```

| Option | Effect |
| --- | --- |
| `--style presentation` | Make a styled video. All options above work with it |
| `--title "<text>"` | Title of the video; the purpose when not given |
| `--subtitle "<text>"` | One short line under the title on the cover |
| `--end "<line>"` | A line of the end card; repeat for each line, such as the product, what the video showed and an address. No end card without it |
| `--evidence 0002,0003` | Show check results of these commands only. By default every check of the purpose is shown, with the latest result when the same `--expected` text was checked more than once. Failed and unverified ones are shown as such |
| `--zoom 1.2` | Move the camera onto the element step 2 of command 1 clicked or filled, and back; `1.2=1.3` zooms 1.3 times instead of 1.5. Zoomed steps next to each other keep the camera close |
| `--zoom 1.2=1.3@0.1,0.2,0.3,0.15` | Move the camera onto an area of the recording instead, as `x,y,width,height` in fractions of a frame: for a step that shows more than its element, or acted on none. An area that leaves out the element the step acts on is approached once the action is done, so the click itself stays in view |
| `--focus 1.3` | Dim all around the element step 3 clicked or filled |
| `--transition fade` | How the video moves on at every cut: `cut`, `fade`, `slide` or `zoom`, optionally with seconds, `fade:0.6`. With a place, only there: `1>3=slide` between commands 1 and 3, `1.2>1.5=zoom` where steps 3 and 4 are cut out. Without it, cuts dissolve in a quarter of a second |

Effects take a place written the same way: `3` or `0003` is a command, `3.2` its step, `3.2-4` a range of steps, `1>3` and `3.2>3.5` a cut. Every flag repeats:

```bash
prima-cli video --purpose "settings" --only 1,3,4 --style presentation --speed 3=2 --transition fade --transition 3>4=zoom --zoom 1.2 --focus 4.1
```

Zoom and focus follow the element a step clicked or filled, which recordings keep since this version; `video --list` marks those steps with `element`.

The video is 1920x1080 at 30 frames a second, the rate Prima records at, encoded once to WebM (VP9). A recording made in a 1920x1080 window fills it; a smaller 16:9 one is enlarged and looks soft. Started with `browser start --scale 1.5`, the browser records 1.5 times the pixels of the video, so the picture stays sharp up to a 1.5 times zoom. One of another shape is shown whole with empty margins, and Prima names it in the output. Resize the window with `playwright-cli resize 1920 1080` before recording, or cut an edge of the recording with `recording.crop` in `preset.json`.

Next to the video Prima keeps a project folder, `<purpose>-presentation`. Edit `preset.json` (sizes, times, colors, labels, scene order and length), `style.css` and `scenes/*.js` there, or let your coding agent do it, and run the same command again: edits are kept, recordings and results are renewed. `STYLE.md` in that folder describes the scenes and the style, and `sheet.jpg` shows pictures from the whole video at a glance. Add `--frames 4s,50%` to draw only these moments, as pictures, in a few seconds.

#### Video presets

What a video looks like is a preset: a folder with `preset.json`, where every group of numbers says in `why` what they are for, and for a styled video `style.css`, `scenes/` and `media/`. Three come with Prima:

| Preset | Used by | For |
| ------ | ------- | --- |
| `montage` | `video` | The recordings joined one after another, with captions and logs |
| `presentation` | `video --style presentation` | A finished video for people who did not take part |
| `evidence` | `pw --video` | An untouched take for a bug report; styles only the caption |

To make your own, write `./video-presets/<name>/preset.json` with only what differs, and pass `--style <name>`:

```json
{
  "name": "release",
  "extends": "presentation",
  "theme": { "cover": { "paper": "#0F766E" } },
  "labels": { "summary": "tests passed" }
}
```

Files the folder has, such as `style.css` or `scenes/cover.js`, replace those of the preset it extends. A folder named like a built-in preset replaces that one, and may extend it by the same name.

#### The video editor

`--style` needs a video editor that does not come with Prima. Install it once, about 90 MB:

```bash
prima-cli install video-editor
```

It puts [`@hyperframes/engine`](https://github.com/heygen-com/hyperframes), the part of HyperFrames that films a page frame by frame, into `~/.explorbot/video-editor`, and the headless Chromium of Playwright when it is missing. Without it `--style` stops before doing any work and says so; `prima video` without `--style` needs only `ffmpeg`.

## AI model

Prima needs a model, and one API key is all the setup there is. Export the key of the provider you use and prima picks that provider's recommended models for every role, from the list bundled with the package. There is no `init` to run and nothing is written for you.

```bash
OPENROUTER_API_KEY=your-key
```

`prima-cli recommended-models` prints every supported provider, the key each one reads, the models it gets per role, and which keys are already set. Prefer it to any model name written down elsewhere: the recommendations change between versions.

When several keys are exported, name the provider:

```bash
PRIMA_CLI_AI_PROVIDER=openrouter
```

To pin a role yourself, write the model as `provider/model-id` in `PRIMA_CLI_AI_MODEL`, `PRIMA_CLI_VISION_MODEL` or `PRIMA_CLI_AGENTIC_MODEL`, or pass `--model` and `--vision-model` for a single run. `PRIMA_CLI_DECISION_MODEL` or `--decision-model` sets the [decision model](https://github.com/testomatio/explorbot/blob/main/docs/web-testing/decisions.md), which answers narrow yes/no and pick-one questions so the main model is called less often.

Prima is usually run by a coding agent, so the best home for the key is the agent's own config, where it reaches every command the agent runs.

Claude Code, in `~/.claude/settings.json`:

```json
{
  "env": {
    "OPENROUTER_API_KEY": "your-key"
  }
}
```

Codex, in `~/.codex/config.toml`:

```toml
[shell_environment_policy]
set = { OPENROUTER_API_KEY = "your-key" }
```

`set` is applied after Codex filters the inherited environment, so the key survives even where names containing `KEY` are stripped.

To run prima yourself, or from any agent that inherits your shell, export it in `~/.bashrc` or `~/.zshrc`:

```bash
export OPENROUTER_API_KEY=your-key
```

Fish uses `set -gx` in `~/.config/fish/config.fish` instead of `export`.

A provider that serves no vision model leaves screenshot analysis off. Prima still runs then, but settles `check` outcomes from the run log rather than from the page as seen; set `PRIMA_CLI_VISION_MODEL` to add one.

Every `PRIMA_CLI_*` variable mirrors the `EXPLORBOT_*` one of the same name and wins over it, so prima can be pointed at a different provider, model or URL without disturbing an explorbot setup on the same machine.

Where [explorbot](https://www.npmjs.com/package/explorbot) is already configured, prima reads its config too — a project's `explorbot.config.js` first, then `~/.explorbot/config.js`. A bare API key applies only when neither exists; `PRIMA_CLI_AI_PROVIDER` and `PRIMA_CLI_AI_MODEL` win over the global config. `prima config` prints what a directory resolves to, and `--ephemeral` keeps no state between runs, writing output to a temp directory.

Without a model `pw` still works, since it runs Playwright directly.

## Agents

Prima is built to be called by a coding agent: one call takes a whole job, and the reply is a compact report rather than a browser transcript. Prima ships its own skill, which teaches an agent to describe behaviour instead of scripting clicks:

```bash
prima-cli skills                   # print the bundled skills
prima-cli skills install           # install the prima skill into this project
prima-cli skills install --global  # into your home directory
```

The skills ship inside the package, so an installed skill always matches the installed CLI. `skills install` writes `prima/SKILL.md` into `.claude/skills` and `.agents/skills`, which Claude Code, Codex and OpenCode read; name another bundled skill, such as `skills install explorbot-plan`, to install it too. `prima-cli skill` and `prima-cli skill --install [local|global]` are kept as aliases.

## License

Elastic-2.0. Part of [explorbot](https://github.com/testomatio/explorbot).
