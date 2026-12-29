# Changelog

## 2026-12-28

### New CLI Options
- **`--requirements <path>`** — A folder of requirements to plan from, such as a wiki, product requirements or a copy of a documentation site. Scout searches the whole folder; its files need no front matter and no particular layout, and none of them is checked. A folder that does not exist stops the run before the browser opens. Can be repeated. Web commands treated it as another name for `--spec` before; now `--spec` is only for the documentation Docbot collects.
  ```bash
  explorbot explore /shares --requirements ./requirements
  explorbot plan /shares --requirements ./wiki --requirements ./product-docs
  ```

- **`prima install video-editor`** — Installs what `prima video --style` needs, once and only when asked: the capture engine of HyperFrames, about 90 MB, and the headless Chromium of Playwright when it is missing. Nothing is downloaded on its own.
  ```bash
  prima-cli install video-editor
  ```

- **`prima video --frames <moments>`** — With `--style`, draws only these moments as pictures, in seconds or percent of the video, to check an edit without making the whole video.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --frames 4s,50%
  ```

### Changes
- Prima: how a video looks is now a preset in `boat/prima/video/presets`: a `preset.json` whose groups say what each number is for, and `style.css` and `scenes/*.js` for a styled video. `montage`, `presentation` and `evidence` are built in. Your own go to `./video-presets/<name>/` and may extend another. A styled video also leaves a contact sheet, `sheet.jpg`, in its project folder.
- Prima: `--caption` with a place that is not a command and a step, such as `0002.x`, is refused with the shape it should have, as `--zoom` and `--hold` are, instead of being dropped without a word.
- Prima: `prima video --style` checks for its video editor before anything else and stops with how to install it when it is missing. A render gives up after 30 minutes.
- Prima: while a video is recorded, only the recorded page shows the pointer and glides to what it acts on; once recording ends, Playwright works exactly as without Prima.
- `--spec` and `EXPLORBOT_SPEC` no longer stop with `Invalid application spec format` when the folder also holds ordinary markdown with a `url`, `version` or `format` in its front matter. Such files are left to Scout. Docbot's own pages are still checked for their version and URL.
- [Scout] Searches the documentation folders directly instead of loading their files first. There is no limit of 500 files anymore, files whose front matter cannot be parsed are no longer skipped, and `rg` or `grep` does not have to be installed.

## 2026-12-24

### New CLI Options
- **`prima video --keep-loading`** — Keeps the moments a page only shows it is loading. Without it `prima video` now cuts them out by itself: spinners, skeletons and busy progress bars that come and go on one page while the pointer rests, and what `playwright.spinnerSelectors` in the config matches. `prima video --list` shows where they were found, and the video's summary what was cut. For recordings made from now on.
  ```bash
  prima-cli video --purpose "slow search" --keep-loading
  ```

### Changes
- Prima: a caption a `pw --video` function shows with `caption()` is taken away once its command is done, so the next command starts without it.
- Prima: `--blur` warns when a selector matches nothing on the page a recording ended on, so a wrong selector shows before the video is made.
- Prima: in a styled video, `--zoom` with an area that leaves out the element the step clicks or fills moves the camera there once the click or typing is done, so the action itself stays in view; an area around that element is approached while the step acts, as before. When `--steps` cuts such a step into pieces, the camera goes on from where the piece before left it instead of jumping.
- Prima: a caption in a styled video moves to the top only when the element under it is really behind the caption, not merely at the same height off to the side.
- Prima: a caption in a styled video fades out when no other caption takes its place, instead of vanishing at once.
- Prima: in a recording the page scrolls to an element out of sight smoothly, the way a person would, before the pointer moves to it, instead of jumping there. This covers clicks, typing and `I.scrollTo`; whole-page scrolls such as `I.scrollPageToBottom` still jump.
- Prima: in a styled video, a `--zoom` area that the camera approaches after the click no longer zooms onto the old page when the click ends its piece of the recording, as when the page loads something new right after it; the camera moves there once the new page shows. Camera moves take 1 second instead of 0.8, the first screen grows from the cover into the full frame in 1.5 seconds instead of 0.9, and the last one shrinks onto the end card as slowly. 

## 2026-12-23

### New CLI Options
- **`prima browser start --scale <factor>`** — Starts the browser drawing more device pixels for each page pixel, as a high-density screen does. The page keeps its layout, recordings come out that much larger, and a presentation video stays sharp where the camera moves in. `browser start` prints the size recordings come out at, and says so when the open browser was started at another scale.
  ```bash
  prima-cli browser start https://app.example.com --scale 1.5
  ```
- **`--blur <selector>`** on `do`, `check` and `pw` — With `--video`, blurs what a CSS selector matches for the whole recording, across pages, such as names and photos of people. Repeat it for several.
  ```bash
  prima-cli do "open the team page" --purpose "team" --video --blur ".avatar" --blur ".user-name"
  ```
- **`prima pw --video`** — Records a Playwright script as one take, without pauses for the model to think: the way to an untouched evidence video. The function gets `caption(text)` beside `page`: a caption on the dark plate of styled videos, part of the take until the next one.
  ```bash
  prima-cli pw --video "async ({ page, caption }) => { await caption('Open the cart'); await page.getByRole('link', { name: 'Cart' }).click(); }"
  ```
  ```bash
  prima-cli pw "async ({ page }) => { await page.getByRole('button', { name: 'Save' }).click(); await page.waitForTimeout(1500); }" --purpose "save bug" --video
  ```
- **`prima video --zoom <place>=[level]@<area>`** — In a styled video, moves the camera onto an area of the recording instead of the element the step acted on, given as `x,y,width,height` in fractions of a frame. For a step that shows more than one element, such as a name together with its buttons, or a step that only checks or waits.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --zoom 1.3=1.4@0.1,0.2,0.3,0.15
  prima-cli video --purpose "checkout" --style presentation --zoom 1.5=@0.55,0.1,0.4,0.5
  ```

### Changes
- Prima: `--hold` on a step is no longer lost when `--steps` leaves only a sliver of that step at its end, or when the step shows nothing new and is left out of a styled video: the video rests on the piece before it.
- Prima: a recording stops as soon as the last step is done, so it no longer ends on seconds of a still page.
- Prima: a recording made with `--scale` no longer flashes a small picture on gray when Prima takes a screenshot between steps.
- Prima: waits are now found in every recording, whatever its size, and cut down to a beat in styled videos. Before, small changes such as a blinking text cursor kept them in.
- Prima: in a styled video a caption moves to the top of the frame by itself when the element its step acts on is under it.
- Prima: the cover and the end card of a styled video stand on a purple background, and the screen of the app on them has rounded corners and an edge. Their colors are under `theme.cover` in the video project's `preset.json`.
- Prima: areas hidden with `--blur` have rounded corners.

## 2026-12-17

### New CLI Options
- **`prima video --style <name>`** — Makes a 1920x1080 WebM at 30 frames a second to show to other people instead of a plain montage: a cover that opens into the first screen of the app, the recording over the whole frame with a short caption for each step at the bottom, the results of the purpose's checks, with failed and unverified ones shown as such, and an optional end card. Waits inside steps are cut down to a beat, and a held result is approached slowly by the camera, so the picture does not freeze. The video is encoded once, straight to WebM. All other `video` options work with it. The built-in style is `presentation`; your own go to `./video-presets/<name>/`.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --caption 0001.1="Add tea to the cart" --caption 0001.2="Place the order"
  ```
- **`prima video --title <text>`** — Title of a styled video. Without it the purpose is shown.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --title "An order takes three clicks"
  ```
- **`prima video --subtitle <text>`** — One short line under the title on the cover of a styled video.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --title "An order takes three clicks" --subtitle "No account, no second form"
  ```
- **`prima video --end <line>`** — Adds a line to the end card of a styled video; repeat it for each line. Without it the video ends on the last recording or result.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --end "Shop" --end "Orders in three clicks" --end "shop.example"
  ```
- **`prima video --zoom <place[=level]>`** — In a styled video, moves the camera onto the element a step clicked or filled and back, 1.5 times larger unless a level is given. Zoomed steps next to each other keep the camera close and move it from one element to the next.
  ```bash
  prima-cli video --purpose "settings" --style presentation --zoom 1.2 --zoom 1.4=1.3
  ```
- **`prima video --focus <place>`** — In a styled video, dims everything around the element a step clicked or filled.
  ```bash
  prima-cli video --purpose "settings" --style presentation --focus 1.3
  ```
- **`prima video --transition <kind>`** — In a styled video, how the video moves on at a cut: `cut`, `fade`, `slide` or `zoom`, with optional seconds. Without a place it sets every cut; with one, a single cut between two commands or between two steps of one command.
  ```bash
  prima-cli video --purpose "settings" --style presentation --transition fade --transition 1>3=slide --transition 3.2>3.5=zoom:0.8
  ```
- **`prima video --speed`, `--hold` for steps** — Both take a step or a range of steps as well as a whole command, and command numbers may drop their leading zeros.
  ```bash
  prima-cli video --purpose "settings" --speed 1.2-4=0.5 --hold 1.4=1
  ```
- **`prima video --evidence <numbers>`** — Commands whose check results a styled video shows. Without it every check of the purpose is shown, with the latest result when the same outcome was checked more than once.
  ```bash
  prima-cli video --purpose "checkout" --style presentation --evidence 0002,0003
  ```

### Changes
- [Prima] A styled video keeps a project folder next to the video. Colors, labels and scenes can be edited there, by you or your coding agent, and running the same command again keeps the edits while it renews recordings and results.
- [Prima] A styled video names the recordings that do not fill the frame because their window was not 16:9, and how to fix that. In the project's `preset.json`, `recording.crop` cuts the top or bottom edge of such a recording and `recording.raisedCaptions` moves a caption to the top when it covers what the step shows.
- [Prima] Recordings made with `--video` run at 30 frames a second, and a styled video shows every frame of them once, so scrolling and opening dialogs do not stutter. A cut between steps of one recording dissolves for a quarter of a second instead of jumping.
- [Prima] Recordings made with `--video` draw their own pointer instead of the browser automation one: it travels to each target on a soft arc and takes the shape the page shows there (a hand over buttons and links, a text cursor in fields). It rests on the control for about half a second, presses, and stays on screen between pages. Nothing else is drawn over the page: no outline around the clicked control and no line naming the action. Session screencasts are unchanged.
- [Prima] Recordings made with `--video` remember the element each step clicked or filled, and `video --list` marks those steps with `element`.
- [Prima] `video` refuses a command number followed by other characters, such as `0002x`, instead of reading it as `0002`.
- [Prima] `video --only` says which value is not a command number instead of reporting a missing recording.
- [Prima] The `prima` skill explains how to make a presentation video. Run `prima-cli skills install` to update it.

## 2026-12-23

### Configuration
- **`ai.reasoning`** — Default reasoning effort per model role, for example `{ model: 'low' }`. Roles: `model`, `visionModel`, `agenticModel`. An agent's own `reasoning` wins. Default: unset, or the recommended effort when the models come from `ai.recommendedModels` or `EXPLORBOT_AI_PROVIDER`.

### Changes
- [Provider] Mistral recommendations moved to `mistral-5-nano` for `model` and `mistral-5-flash` for `visionModel` and `agenticModel`. Nano runs at low reasoning effort by default.
- [Provider] A `low` reasoning effort now reaches Mistral 5 models. It was sent as `high` before.
- `recommended-models` shows the recommended reasoning effort, and `init --global` writes it into the config.

## 2026-12-18

### Changes
- [Tester] With Langfuse tracing on, every finished test attaches a `test_result` score (`passed`, `failed` or `skipped`) to its `test: <scenario>` trace, with the test summary as the comment. The trace output now shows the result, the summary and the notes, so tests can be filtered and charted by verdict in Langfuse.

## 2026-12-24

### A run streamed over `--ws` can be drawn, not only read

`--ws` sends a picture of the visible page after every action, inside the frame, so a UI on another machine can show it. Each step that touched an element carries its `target`, the point and the box in page coordinates, so a UI can move a cursor over the picture. A run without `--ws` takes no such pictures.

### Changes
- `--ws` sends a `request` frame for every API call Explorbot makes itself and a `check` frame for every check of an API response, so an `api` run reports its calls without its log being parsed.
- `screenshot` frames name the `area` of the page they show when it is not the whole page.

## 2026-12-20

### New CLI Options
- **`api --requirements <path>`** — A folder of markdown requirements, a requirements workspace or a Docbot spec. Before Chief plans an endpoint, Scout finds what the folder says about it, and Chief plans scenarios that check those rules. Environment twin: `EXPLORBOT_SPEC`.
  ```bash
  explorbot api explore /shares/tests --requirements ./requirements
  ```
- **`--requirements <path>`** — Another name for `--spec` on web commands, so the same flag gives requirements to web and API runs.
  ```bash
  explorbot explore /shares --requirements ./requirements
  ```

### Changes
- [API] Test messages in the report (`finish` summary, `stop` reason, recorded notes, final review verdict) are one scannable line with the conclusion first, instead of step-by-step recaps with ids and timestamps.
- [API] The final review no longer fails a test whose main goal was reached when the only failures are minor; it names them in the summary instead.
- Recommended OpenRouter models: `meta/muse-ember-1.1` for reading and vision, and `deepseek/deepseek-v4.1-flash-1214` instead of `anthropic/claude-haiku-5.5` for planning and test supervision. On the regression scenario it passed every test and costs about a quarter less for planning.

## 2026-12-23

### Changes
- [Planner] A blocked page, one that shows what prevents access instead of the content its URL is for, is now reported before it is researched. Before, the page was researched first and only then found to be blocked. Planning with a focus still researches the page first, so the blocking page itself can be tested on purpose.
- [Researcher] A page section without a meaningful class, role or id can now be located by its semantic tag, such as `main`, `header` or `aside`. Before, such sections were often reported as broken, and the page was researched up to three times.

## 2026-12-21

### New CLI Options
- **`explorbot skills install [name...]`** — Installs the skills that teach a coding agent (Claude Code, Codex, OpenCode) to use Explorbot: `explorbot-fundamentals`, `explorbot-plan`, `explorbot-setup` and `prima`. The skills ship inside the package, so an installed skill always matches the installed Explorbot version. Each one is written as `<name>/SKILL.md` into `.claude/skills` and `.agents/skills`; running it again overwrites the skill files and leaves everything else in those folders alone. Name one skill to install only that one.
  ```bash
  explorbot skills                        # print the bundled skills
  explorbot skills install                # all of them into this project
  explorbot skills install explorbot-plan # one of them
  ```
- **`explorbot skills install --global`** — Installs the skills into the home directory instead of the project, for every project on the machine.
  ```bash
  explorbot skills install --global
  ```
- **`prima skills install [name...]`** — The same command for the prima CLI: installs the `prima` skill by default, or any other bundled skill by name, with the same `--global`.
  ```bash
  prima skills install                    # the prima skill into this project
  prima skills install --global           # into the home directory
  prima skills install explorbot-setup    # another bundled skill
  ```

### New TUI Commands
- **`/skills`** — Print the skills this version ships.
  ```
  /skills
  ```

### Changes
- [Prima] The `prima` skill is now one file shipped with the package, in place of the two versions that had drifted apart. `prima skill` and `prima skill --install [local|global]` keep working as aliases of `prima skills install`.
- The bundled Explorbot skills now cover `freesail`, `runs` and `rerun`, `--focus`, `--max-duration`, `--auth`, `help-json`, `recommended-models`, the docs and API boats, and how to install the skills of the installed version.

## 2026-12-16

### New CLI Options
- **`prima video --caption <command>.<step>=<text>`** — Shows a caption from that step until the next captioned one, so a whole flow recorded by one `do` can be explained step by step. A number without a step still captions the whole command.
  ```bash
  prima-cli video --purpose "checkout" --caption 0001.1="Add to cart" --caption 0001.4="Check the total"
  ```
- **`--engine <name>`** — Browser engine to drive: `playwright` (default), `moli` or `lightpanda`, lighter browsers that Explorbot starts and drives over the Chrome DevTools Protocol. Environment twin: `EXPLORBOT_ENGINE`, or `defaultEngine` in a config file.
  ```bash
  explorbot explore /login --engine moli
  ```
- **`--engine-endpoint <url>`** — Attach to a running engine server instead of starting one; the server is left running when the session ends.
  ```bash
  explorbot explore /login --engine moli --engine-endpoint http://127.0.0.1:9222
  ```

### Configuration
- **`defaultEngine`** — Engine a run uses when neither `--engine` nor `EXPLORBOT_ENGINE` is set. Default: `playwright`.
- **`engine.<name>`** — Settings of one engine — `endpoint`, `binary`, `args` — read when a run drives it. Default: none.

### Changes
- [Prima] Recording a video is faster. Each recorded command no longer re-encodes its clip when it ends, joining takes less time, and key presses are shown for a quarter of a second per action instead of half. Session screencasts show actions for the same shorter time.
- [Prima] The wait before the first action is now cut when clips are joined, so the recording of a single command keeps it and the times in `video --list` include it.
- [Prima] A joined video ends on the true last frame. Small final changes, such as a tab becoming underlined, used to be missing.
- [Prima] `do` settles its steps as soon as the AI acts and says it is finished, instead of asking it again to report each step.
- [Prima] The installed skill tells agents to record a whole flow in one `do`, to repeat the steps that worked when asked for the same video with a change, and not to investigate or record again because of unrelated changes on the page. Run `prima-cli skill --install` to update it.
- Clicks by ref work on code editors that draw their text over the real input field. Before, such a click waited for a timeout, failed, and could scroll the page sideways.
- [Navigator] Checks and clicks scoped to a dropdown, menu or popover no longer fail with "was not found" or "is not visible" when its wrapper has no size of its own but its content is on screen. Collapsed and hidden blocks still count as not visible.
- [Navigator] Verification can check how many elements are visible, and is told how to tell which group an item belongs to when headings and items form one flat list.
- [Navigator] When some checks of a claim pass and others fail, the verdict is now settled against the page itself, so one badly chosen locator no longer fails a true claim.
- [Navigator] When the AI answers with an explanation instead of a check, the claim is no longer reported as failed with `No valid I.* or page.* commands found in code block`. It is treated as a claim no check could express.
- [Prima] `verify` exits with `ok: false` when no check could express the claim and the decision model did not confirm it. Before, it exited with `ok: true`.
- [Prima] `do` no longer tends to repeat a click that already worked, which closed the menu it had just opened. When a click by ref does undo the previous one, the step says so.
- [Prima] `do` is told not to put page refs into form code and selectors, which made the first attempt at filling a form fail.
- Short labels (up to 5 characters) inside links, buttons and other controls are no longer missing from the page HTML the AI reads.
- [Explorer] The browser comes from an engine. `playwright` behaves exactly as before, including the persistent browser server; `moli` starts a Moli server, drives it over the DevTools Protocol and leaves the rest of a run unchanged. An engine switches off what it cannot do — on Moli nothing is switched off; see [Browser engines](docs/web-testing/engines.md).
- `bunx bunosh engine:probe --engine <name>` checks an engine against the fixture app (connection, ARIA refs, events, every capability) and writes `output/engine-probe-<engine>.md`.

## 2026-12-10

### Changes
- [Prima] Video commands also find `ffmpeg` and `ffprobe` on Windows when they are installed as `.cmd` wrappers, the same way `playwright-cli` is found.
- [Provider] Explorbot no longer adds an internal `commentary` tool to every tool call. Providers of `meta/muse-ember`, the default OpenRouter model, had started refusing requests that offer it, so Tester and Navigator failed every step with `[Meta] The request contains invalid parameters` or `[Google] internal server error`.
- [Provider] Tool names written in the `gpt-oss` channel format (`click<|channel|>commentary`) are no longer repaired. A `gpt-oss` model that answers this way gets the call rejected and has to try again.
- [Provider] When an OpenRouter model rejects a request as invalid, the provider's reason is now passed to the model before the retry, as it already was for other providers.

## 2026-12-09

### New CLI Options
- **`api --styles <list>`** — Planning styles to use, comma-separated. `api explore` runs every listed style in that order, `api plan` takes the first; a name that does not exist stops the run with the available list. Environment twin: `EXPLORBOT_STYLES`.
  ```bash
  explorbot api explore /users --styles psycho,hacker
  ```

### Changes
- [API] `--max-tests` has an environment twin, `EXPLORBOT_MAX_TESTS`, and also caps `api plan` (the scenarios of one plan) and `api test` (the tests taken from a plan file). `api explore` stops before the next style once the limit is reached.
- Prima and session screencast videos no longer flash a shrunken page with a grey strip after page-changing actions. While a page is being recorded, evidence screenshots cover only the visible part of the page; outside recordings they still capture the whole page.
- Clicks by ref no longer substitute an unnamed element for a target named by its text: when no ref carries the expected name, the AI clicks by role and name on the live page instead.
- Playwright updated to 1.65.2. Page snapshots now keep the names of buttons that older versions dropped (for example a status button rendered next to an icon), so the AI no longer clicks a neighbouring icon by mistake. Run `bunx playwright install chromium` once after updating.
- [Prima] `--video` recordings start one second before the first action instead of with several seconds of a still page; step times in `video --list` and the joined video shift with them.
- [Prima] The installed skill tells agents to record only when the user asks for a video, and only through `--video` (a `playwright-cli video-start` recording has no action cursor and no step times).
- When a click by ref fails because another element covers the target, the AI is now told so and warned not to retry that ref. It is told to look for a visible element with the same name or to close the covering layer. Before, it was told the ref was stale, so it refreshed the page context and clicked the same covered element again.
- Actions that already ran are no longer lost when the AI provider fails mid-call, for example when the model calls a tool that does not exist. The run keeps the clicks and fills that happened and goes on from there, so reports no longer say "failed after 0 steps" while the page has moved on.
- [Prima] `do` accepts instruction numbers that the model sends as text (`"1"`). Before, it dropped them silently, and a satisfied instruction could end up as `??` (unconfirmed).

## 2026-12-08

### Changes
- Full-page screenshots no longer close open dropdowns, selects and popovers. Taking a screenshot of the whole page used to make the page think the window was resized, and many UI libraries close their open menus on resize — so a click that opened a dropdown was undone before the next step could pick an option. Screenshots still capture the whole page.
- [Prima] `do` reports `verdict: INCONCLUSIVE` instead of `PASSED` when some instructions were never confirmed (`??` rows). The command still exits with `ok: true`, as before.

## 2026-12-08

### New CLI Options
- **`api --focus <text>`** — Test only one thing on an endpoint: a field, a parameter or a change, described in free text. Chief plans only scenarios about it, and Curler treats the rest of the request as setup. The focus becomes part of the plan's file name, so a focused plan does not replace the plan of a full run. Environment twin: `EXPLORBOT_FOCUS`.
  ```bash
  explorbot api explore /testruns/42 --focus "the suite_id field"
  explorbot api plan /users --focus "pagination"
  ```
- **`api --body <json|@file>`** — Bring a request you already have. Takes a request body as inline JSON, as `@file.json`, or as a whole Postman collection. Chief and Curler test that body, changing only the part a scenario is about. Environment twin: `EXPLORBOT_API_BODY`.
  ```bash
  explorbot api explore /users --body '{"name": "John", "email": "john@example.com"}'
  explorbot api explore /testruns/42 --body @testruns.postman_collection.json
  ```

### Configuration
- **`api.spec`** — Optional now. Without a spec, Explorbot learns each endpoint from its responses. Default: none.

### Changes
- [API] `api plan` and `api explore` run without an OpenAPI spec on a concrete endpoint: Chief reads what the endpoint has — its records and the methods it announces — and plans from that and your knowledge. `api init` lets you skip the spec. A pattern or a path parameter (`/*`, `/users/{id}`) still needs a spec or a concrete value.
- [Curler] Without a spec there is no `schemaFor` tool; Curler checks each response against the shape it observes.
- [API] A `{parameter}` in the endpoint is filled from the base endpoint path: with `--endpoint https://api.example.com/v1/acme`, `/v1/{project_id}/runs` is planned as `/runs`. Without a spec, `api plan` and `api explore` stop on a parameter that still has no value, instead of planning against a literal `{id}`.
- [Curler] `verifyData` assertions written with `expect()` now run. Before, every one of them failed with `expect is not a function`, so value checks never passed.
- [Curler] A request the API rejected (4xx or 5xx) is reported to the model as not successful, with its status. Before it was reported as a success, and a rejected request could be sent again and again.
- [Curler] A test no longer burns its whole run on a model that got stuck. When a step only repeats the previous one, Curler tells the model so, and on the second repeat goes to the final review instead of the iteration limit.
- [Curler] A write request (POST, PUT, PATCH, DELETE) that the model sends twice in the same step is sent once; the second call gets the first answer back, so a model that repeats itself no longer creates duplicate records. A request sent again later, after the model saw its answer, is always sent.
- [Curler] `verifyData` called with no assertions no longer counts as a passed check. It answers that nothing was verified and shows the shape of the response, so the model can write the assertion.

## 2026-12-07

### Changes
- [Analyst] The session report ends with a `## States` section: a Mermaid flowchart of the pages the session's tests went through. Each page block shows its heading, path, visit count and the tests (`ET-n`) that reached it. Pages with more than 5 visits are marked as tested, the rest as visited. Arrows show the moves tests made between pages.

## 2026-12-07

### Changes
- [API] `api explore` takes `--max-tests <n>` and `--max-duration <minutes>` (or `EXPLORBOT_MAX_DURATION`). Like `explore`, it starts no new planning or test in the budget's last 8 minutes, so plans and the report are written before a CI job's timeout.
- [API] `api` commands stopped by `SIGTERM` or Ctrl+C save the current plan and finish the report before exiting.
- [Docs] `docs collect` takes `--max-duration <minutes>` (or `EXPLORBOT_MAX_DURATION`): it stops documenting new pages before the limit and still writes the spec.

## 2026-12-06

### New CLI Options
- **`--reporter [pipes]`** — Turns the reporter on for one run without a `TESTOMATIO` key or a config change. Optional comma-separated pipes: `html` and `markdown` write local reports, `github` posts a summary to the pull request (needs `GH_PAT`). Overrides `reporter.enabled: false` and keeps pipes the config already enables. Works on `explorbot` commands and `apibot`.
  ```bash
  explorbot explore / --reporter                          # reporter on, pipes as configured
  explorbot explore / --reporter markdown,html            # write local markdown and HTML reports
  GH_PAT=$GITHUB_TOKEN explorbot test plan.md --reporter github   # comment on the PR
  ```

## 2026-11-30

## 2026-11-24

### Changes
- ARIA snapshots sent to the AI no longer repeat the same text down the tree. A table row's name (its cells joined), a cell name equal to its link's, and a `text:` line equal to its parent's name are dropped; button and link names and all element refs are kept. Across 400 recorded snapshots they are about 22% smaller, and 11% smaller in interactive-only mode.

## 2026-11-22

### New CLI Options
- **`--docs <source>`** — Documentation for the Scout agent: a markdown directory or a git repository URL such as `https://github.com/org/repo/tree/main/wiki` (repeatable). Repositories are cloned under `output/scout/repos`, refreshed once a day, and only the named sub-path is searched.
  ```bash
  explorbot explore / --docs https://github.com/testomatio/doc-map/tree/main/wiki
  ```
- **`explore --prefer <patterns>`** — Name deep pages by URL pattern instead of by URL; Explorbot navigates to a matching page by itself and tests it before the start page. Use it for pages several clicks away whose URL holds a dynamic id.
  ```bash
  explorbot explore / --prefer "**/launch"
  explorbot explore / --prefer "**/launch,/settings/*"
  ```
- **`explore --max-depth <levels>`** — How many page levels below the start page sub-page discovery may follow. Default: `3`.
  ```bash
  explorbot explore / --max-depth 5
  ```
- **`freesail --prefer <patterns>`** — Steer the roam toward pages matching the patterns while none has been visited.
  ```bash
  explorbot freesail --prefer "**/launch"
  ```
- **`docs collect --prefer <patterns>`** — Deep pages to document first; Docbot navigates to a matching page by itself and documents it before the crawl.
  ```bash
  explorbot docs collect / --prefer "**/launch"
  ```

### Configuration
- **`explore.prefer`** — URL patterns (same grammar as knowledge `url:`) of pages `explore` and `freesail` go to first. Default: none; `--prefer` on the command line overrides it.
- **`explore.maxDepth`** — Page levels below the start page that sub-page discovery may follow. Default: `3`.
- **`ai.agents.scout.dirs`** — Entries may now be git repository URLs (`https://…/org/repo/tree/branch/path`, `git@…`), cloned under `output/scout/repos`.
- **`ai.recommendedModels: 'cloudflare'`** — Runs Explorbot on Cloudflare Workers AI through AI Gateway: `@cf/zai-org/glm-4.7-flash` reads pages, `@cf/deepseek-ai/deepseek-v4.1-flash-1017` reads screenshots and plans, and Cloudflare's `clef-flash` answers decision questions. Reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; `CLOUDFLARE_GATEWAY_ID` picks the gateway. Default gateway: `default`. Needs the `agents` package installed next to Explorbot (`npm i agents`).
- **`ai.decisionModel: { provider: 'cloudflare', model: 'clef-flash' }`** — Cloudflare's clef decision models (`clef-flash`, `clef-omni`, `clef`) can answer Explorbot's yes/no and pick-one questions. Default: off unless `recommendedModels` is `cloudflare`.

### Changes
- [Planner] Sub-page discovery is recursive: pages found while testing a sub-page, and the links on every explored page, become candidates up to `explore.maxDepth` levels down. Before, only pages the start page's tests landed on were considered.
- [Planner] Scenarios carry a priority again (`critical` … `low`, by business value), and pending tests run critical first so a test budget goes to the most valuable scenarios. An unknown priority in a plan file falls back to `normal`.
- [Navigator] New `reach(pattern)` navigation: follows a link on the page that matches the pattern, otherwise plans the way there with the model, and verifies the arrival against the pattern.
- [Planner] During sub-page discovery a page matching a preferred pattern is taken before the planner's own pick, even when it lies outside the start page's path.
- [Planner] Deep pages are remembered between runs: every page with a dynamic id that has a saved plan becomes a `--prefer` pattern for the next run, so a page reached once is reached again with a fresh id without configuration. `--sitemap` runs reach preferred pages before the listed ones.
- [Docbot] `--prefer` reaches a page by pattern before crawling and documents it first, so its links are followed too; a pattern that cannot be reached is listed under `Skipped`.
- With `CLOUDFLARE_API_TOKEN` set and no other provider key, Explorbot picks Cloudflare without a config file, and any role can name a Workers AI model as `cloudflare/@cf/author/model`.

## 2026-11-29

### Changes
- [Pilot] Every final verdict is checked against a fresh screenshot when a vision model is configured, not only a requested pass. A stop or a failed outcome can now be rejected with "continue" when the page shows the goal is reachable, and failed verdicts carry the screenshot in the report.
- [Tester] A completing `record()` no longer asks Pilot for the verdict while other tools of the same step (such as `see()`) are still running; the verdict waits for the whole step, so the screenshot analysis is part of the evidence.
- [Tester] A requested finish/stop review is honored before the stalled-execution check instead of being dropped and replaced by the generic final review.

## 2026-11-22

### New Commands
- **`prima status --purpose <text>`** — Show the current page, then every command run with that purpose, numbered, with its verdict, the first failed step and the hash to open it with `prima status <hash>`. The history prints even when no browser is open.
  ```bash
  prima status --purpose "checkout"
  ```

### Configuration
- **`experience.forgetUnusedAfterDays`** — The compactor removes experience records that were never used this many days after they were added. Defaults to 15. Set it to `0` or `false` to keep unused records.
  ```js
  experience: { forgetUnusedAfterDays: 30 }
  ```

### Changes
- [Prima] `check` and `do` open `### Result` with a `verdict:` line: PASSED, FAILED, or INCONCLUSIVE when the run settled nothing about the app, such as stopping before it finished, verifying no outcome, or a failed model call. The verdict is kept in the purpose log.
- [Prima] `prima status <hash>` prints the full output of the earlier command again, with steps, outcomes and failure, not just the page.
- [Prima] A console error raised during a `check` or `do` step is listed under that step. Only errors outside any step stay under page issues.
- [Prima] While `--video` records a `check`, each step shows `@12.4s`, its offset into that command's `video.webm`, for cutting with `ffmpeg -ss`/`-to`.
- [Prima] `--json` prints the result of any command as JSON instead of text.
  ```bash
  prima status 1a2b3c4 --json
  ```
- [Prima] `check` without `--expected` splits the scenario into the outcomes it asks to confirm and verifies each one separately.
- [Prima] A state's aria file keeps its latest non-empty capture; a state never captured shows `aria: not captured`.
- [Prima] `prima video` cuts by step. A `--video` recording keeps each browser step's time, with what the page logged and requested during it, and `video --list` numbers the steps of every command. `--steps` keeps chosen steps or a span in seconds, `--step-time` speeds up any step longer than the cap, and `--overlay` shows `console-errors`, `console-logs`, `network` or `network-errors` over the step they belong to and clears with the next one.
  ```bash
  prima video --purpose "checkout" --steps 0001=2-4 --steps 0003=@4.0-9.5 --step-time 1s --overlay console-errors --overlay network-errors
  ```
- [Prima] The prima skill explains what a video should show: the steps that prove a feature works, or the steps that lead to a defect, without automation trouble.
- Each experience record now stores when it was added and when it was last used, as `<!-- added -->` and `<!-- used -->` comments under its heading. A record counts as used when an agent reads it, or when the same recipe is recorded again after it worked. The used date updates at most once a day.
- Agents see how long ago each experience record was last used (`used 2 days ago`, `never used, added 9 days ago`), so they can prefer recipes that worked recently. `explorbot experience` shows the same.
- AI compaction keeps the last-used date, so a used record does not get removed just because the compactor rewrote it.

## 2026-11-19

### New Commands
- **`prima browser start [url]` / `prima browser stop`** — Open and close the browser prima drives. Both hand over to playwright-cli: `start` runs `playwright-cli open`, or reports the session when one is already open, and `stop` runs `playwright-cli close`. `--pw-session <title>` names the session. A bare `prima browser` still behaves as `start`.
  ```bash
  prima browser start https://app.example.com
  prima browser stop
  ```
- **`prima browser clear`** — Close the session and remove the browser profile kept for this directory, with its logins.
  ```bash
  prima browser clear
  ```

### Environment Variables
- **`EXPLORBOT_TELEMETRY`** — Sets up Langfuse tracing in one value: the host with both keys as the URL's user and password, an optional `site` list of host globs to trace, or `off`. Prima reads `PRIMA_CLI_TELEMETRY` and the API boat reads `APIBOT_TELEMETRY` first, so each boat can trace to its own project or not at all; put them in `~/.explorbot/.env` to set it for the whole machine. `ai.langfuse` in a config still wins, and `LANGFUSE_*` keep working as the fallback.
  ```bash
  EXPLORBOT_TELEMETRY="langfuse=https://pk-lf-xxx:sk-lf-yyy@cloud.langfuse.com; site=*.staging.example.com"
  PRIMA_CLI_TELEMETRY=off
  ```
### Changes
- [Prima] `prima` with no arguments prints its version on the first line, also when run as `explorbot prima`. Its command list follows a regular check in order: `browser start`, `go`, `do`, `check`, `ux`, `video`, `browser stop`, then `state`, `verify`, `ask`, `research` and `pw` for a closer look at the page. `prima --help` lists commands in the same order.
- [Prima] `prima browser start` prints the AI model in use on an `ai:` line, or says that none is configured.
- [Prima] `prima browser start` keeps one browser profile per directory, so a login survives `browser stop` and the next start in that directory is already signed in. Profiles live in `~/.explorbot/profiles`, one per directory and `--pw-session`. `--incognito` opens a clean profile:
  ```bash
  prima browser start https://app.example.com --incognito
  ```
- [Prima] The `--session` option of prima is removed. It never took effect on a playwright-cli browser.
- [Prima] The `assert` alias of `prima verify` is removed. Use `prima verify`.
- [Prima] `prima` with no arguments, `--help`, `--version`, `skill` and `recommended-models` start in about 0.4 seconds instead of 1.5. The browser-driving code is loaded only by a command that uses it.

## 2026-11-18

### Configuration
- **`ai.decisionModel`** — Two more providers: OpenAI's Decisions API and Google's Gemini Decisions API, authenticated with `OPENAI_API_KEY` and `GOOGLE_GENERATIVE_AI_API_KEY`. For example `decisionModel: { provider: 'openai', model: 'gpt-6-luna' }` or `decisionModel: { provider: 'google', model: 'gemini-decision-1' }`. Both models are also served by OpenRouter: `{ provider: 'openrouter', model: 'google/gemini-decision-1' }`.
- **`ai.recommendedModels`** — `openai` and `google` now recommend a decision model (`gpt-6-luna` and `gemini-decision-1`), so `recommendedModels: 'openai'` or `EXPLORBOT_AI_PROVIDER=google` turns the decision model on. Anthropic has no decision model and stays without one.

### Changes
- The decision model is now called through the Vercel AI SDK (`experimental_decide`) for every provider. `openrouter` and `typesafe` configs keep their provider names and API keys. On the `judge.decide` span the `judgeEndpoint` metadata is replaced by `judgeProvider`.
- Requires `ai` 7.0.173 or newer. That version rejects a response without a tool call when a tool call was required; Explorbot retries such a request once with automatic tool choice, as it already did when the provider itself rejected it.

### New Commands
- **`prima state`** — Captures the current page without acting on it and without calling an AI model. Prints the url, title and state hash, an `overlay:` line naming the open dialog or region (or `none`), and the paths to the aria tree, html and a fresh screenshot.
  ```bash
  prima state
  ```

## 2026-11-17

### New Commands
- **`prima skill`** — Prints the skill that teaches a coding agent to use prima: describe behaviour with `check` and `do` instead of scripting clicks through playwright-cli. `--install` writes it as `prima/SKILL.md` into `.claude/skills` and `.agents/skills`, which Claude Code, Codex and OpenCode read; `local` (the default) installs into the project, `global` into the home directory.
  ```bash
  prima skill                    # print the skill
  prima skill --install          # install into this project
  prima skill --install global   # install into your home directory
  ```

### Changes
- [Config] One provider API key is enough to run without a config file. When no project or global config exists and neither `EXPLORBOT_AI_PROVIDER` nor `EXPLORBOT_AI_MODEL` is set, the provider is taken from the exported key and its recommended models are used for every role. Applies to `explorbot` and `prima`.
  ```bash
  OPENROUTER_API_KEY=your-key prima check "the settings page saves a changed theme"
  ```
- [Prima] `prima verify` exits with code 1 when its assertions ran and the claim was not verified. It used to exit 0 whatever the assertions reported.
- [Prima] Running `prima` with no arguments prints a short summary instead of the full help, and an unknown command is reported as such. The per-command notes that followed `--help` moved into the skill.
- [Prima] A command that finds no usable AI model lists, for each provider, where to create a key and which variable to export.
- [Prima] When prima is run through `npx`, it suggests installing it, since `npx` adds about 5 seconds to every call.

## 2026-11-16

### New CLI Options
- **`prima --purpose <text>`** — Marks a series of prima commands as working toward one goal. Commands with the same purpose share one Langfuse session, and each gets a number in hex, `#0001`, `#0002` and so on, printed on its `purpose:` line. `prima report --purpose <text>` reports only those commands, even across browser restarts.
  ```bash
  prima do "add an item to the cart" --purpose "checkout"
  prima report --purpose "checkout"
  ```
- **`prima do --video` / `prima check --video`** — Records the command for `prima video`. Needs `--purpose` and `ffmpeg` on PATH; both are checked before the command runs.
  ```bash
  prima check "the cart total updates" --purpose "checkout" --video
  ```
- **`prima video --purpose <text>`** — Joins the recordings of a purpose into one webm. Without options every command that passed is joined in run order. Waits are condensed so a still frame holds for at most a second, and a recording where nothing moved on screen is left out. `--list` shows the commands by number; `--only` picks and orders them; `--caption`, `--speed` and `--hold` edit one command each and repeat for several.
  ```bash
  prima video --purpose "checkout" --list
  prima video --purpose "checkout" --only 0003,0001 --caption 0001="Add to cart" --speed 0001=2 --hold 0003=3
  ```

### Changes
- Nested traces keep the session of the run that started them, so every AI call of one test or prima command lands in one Langfuse session.

## 2026-11-13

### Changes
- [Planner] Stress tests in the `psycho` style no longer expect the app to reject strange values such as SQL-like text. Saving the value and showing it as plain text passes; a crash, an error, lost data or executed markup fails.
- [Prima] `prima browser` opens a playwright-cli session when none is open, instead of only printing the command to start one. It runs `playwright-cli open`, or `npx @playwright/cli open` when playwright-cli is not installed, at `--url` or the configured base URL. A `--pw-session` name that is not open yet is opened under that name. When several sessions are open and none is named, it still asks you to pick one.
  ```bash
  prima browser --url https://app.example.com   # browser: playwright-cli session "default" at ...
  prima browser --pw-session staging            # opens or reuses the "staging" session
  ```
## 2026-11-12

### Changes

- Updated CodeceptJS to 4.2.4, which ships chained step options. When a locator matches several elements, the agent now picks one as `I.click('Delete').at(2)` instead of `I.click('Delete', step.opts({ elementIndex: 2 }))` — same behavior, modern syntax.
- Generated tests now record the element picked for an ambiguous click as `I.click('Delete').at(2)`, so they stay short and replay without failing on multiple matches.
- [Prima] `do` and `check` now see the knowledge for the current page: knowledge files, `--knowledge` and `--auth`. Before, a sign-in step blocked with "no auth details" even when `--auth` was given.
## 2026-11-11

### Changes
- [Navigator] A step the Tester hands over with `interact` no longer counts as done just because its code ran without an error. If nothing on the page changed and the app sent no request of its own, the Navigator tries the next solution instead of reporting success, so a click on the wrong element is no longer reported back as the step being done. A change that shows up late, or a request to the app's own domain or subdomains, still counts; third-party calls such as analytics do not.
- Test plans: the Prerequisite URL of a plan keeps underscores (`?assets_host=…`, `/my_project/`). They were stripped before, so tests opened a different URL than the one written in the plan.
## 2026-11-12

### Changes
- **`verify()` can check the clipboard** — A claim about copied content is now checked with `I.seeInClipboard` / `I.seeClipboardEquals` against the real system clipboard, instead of a copy notification that may already have closed. A passing check is saved into the generated test.
## 2026-11-11

### Changes
- **`EXPLORBOT_URL`** with a path or query (`https://app.example.com/projects/demo/?preview=pr-42`) now sets the base path and pinned query, the same as `web.url` in a config file or `--base-url`. Before, relative navigation was appended to the whole URL and opened pages like `/projects/demo/?preview=pr-42/projects/demo/settings`.
- [Pilot] The action history Pilot reviews before a pass/fail verdict is now in the order things happened. Returning to a page shows it as a new visit instead of merging it into the first one, and checks made right after a navigation appear under the page they ran on. Actions are numbered across the whole log. A check from an earlier visit is no longer mistaken for the final state.
- **Pilot sees notifications when it decides pass/fail** — A toast, alert or other message that appeared after an action is now part of the action log Pilot reads for its final verdict and for reset decisions. A test whose confirmation closed before it could be checked is no longer failed for showing "no confirmation".

## 2026-11-10

### Configuration
- **`ai.toolChoice`** — Sets how every agent picks tools: `'auto'`, `'required'` or `'none'`. Use `'auto'` for a model whose provider accepts no other mode. When unset, each agent keeps its own choice. `recommendedModels: 'openrouter'` and `EXPLORBOT_AI_PROVIDER=openrouter` set it to `'auto'`, and `explorbot init` writes it for OpenRouter.
- **`ai.agents.<agent>.toolChoice`** — The same setting for one agent, for example `agents: { tester: { toolChoice: 'auto' } }`. Takes priority over `ai.toolChoice`.

### Changes
- OpenRouter's recommended models are now `meta/muse-ember` for the main and vision models, with `anthropic/claude-haiku-5.5` kept as the agentic model. Against the previous defaults on the regression scenario, with muse-ember in the main slot (vision stayed on gpt-5.6-luna), it passed 10/10, ran about 20% more checks, and was about 20% faster and 25% cheaper per check.
- OpenAI's recommended models are now `gpt-6-luna` for all three roles, replacing `gpt-5-nano` as the main model.
- [Tester] The `reasoning` and `providerOptions` settings under `ai.agents.tester` now apply to the Tester's test steps too.

## 2026-11-07

### Changes
- [Planner] Works out what a website is for and plans its main user flow first, such as buying or reserving, managing records, communicating, multi-step applications or reporting. Steps of that flow that are not visible yet are still planned. Sign-in, FAQ and support pages come afterwards, unless they are the main flow.

## 2026-11-06

### Changes
- [Researcher] Closes cookie consent, paywall, marketing and similar popups before researching a page. Regular dialogs stay open and are researched as before.
- [Planner] No longer plans tests for cookie consent, marketing, announcement or notification popups, unless you plan that feature explicitly.

## 2026-11-05

### Changes
- [Navigator] Gets through flows spread over several pages, such as a sign-in that asks for the email, the password and a one-time code on separate pages. When a step moves the page on, Navigator now looks at the new page instead of spending its remaining attempts on the old one.

## 2026-11-05

### New CLI Options
- **`prima --version`** — Shows the installed prima version. Running `prima` with no arguments also prints it, above the help.
  ```bash
  prima --version
  prima
  ```

### Changes
- [Scout] Works when Explorbot is installed from npm. It used to stop with `Scout requires ripgrep or grep on PATH` even though grep was installed, so any run with `--spec` planned no tests.
- [Planner] A Scout failure no longer stops planning. The log shows a warning and the plan is made without documentation.
- Prima: `npx prima-cli` releases are published again. Nothing newer than 0.5.4 reached npm because a release test failed, so fixes such as treating `localhost` and `127.0.0.1` as one site were missing from it.

## 2026-11-01

### Changes
- [Explore] A page that cannot be opened (for example a sign-in form with no credentials) is now skipped as a whole: no more planning styles or tests run on it, and pages that look the same are skipped without trying again, listed as "matches a blocked page". Exploration stops after 3 such pages.
- [Explore] When the start page itself is blocked, the run ends right away and suggests how to unblock it: pass credentials with `--auth`, or save them with `learn`. If knowledge for the page exists but did not help, it suggests updating it.
  ```bash
  explorbot explore /workspace --auth 'login: admin@example.com password: secret123'
  explorbot learn /workspace "login: admin@example.com password: secret123"
  ```
- [Captain] Takes over a blocked page once. It no longer gets the same blocked page again each time the Planner words the problem differently.
- Console output: blocker messages stand out with an empty line before and after, and empty lines no longer stack up.

## 2026-10-31

### New CLI Options
- **`plan --tests <count>`** — Generates exactly this many tests for the page.
  ```bash
  explorbot plan /users --tests 5
  ```
- **`plan --min-tests <count>` / `--max-tests <count>`** — Sets the smallest and largest number of tests the planner proposes for a fresh plan. Without them the planner proposes 3 to 12.
  ```bash
  explorbot plan /users --min-tests 4 --max-tests 8
  ```
- **`--spec <path>` can be repeated** — Load several documentation folders in one run. A spec folder no longer needs an `index.md` and a `pages/` directory: any folder of markdown files works. Files with a `url` in their frontmatter are matched to pages as before; the rest are searched by Scout.
  ```bash
  explorbot explore /orders --spec docs/product --spec docs/api
  ```
- **`test <plan name>`** — The plan file can be given by name; it is looked up in `output/plans`, or in `<path>/output/plans` with `--path`. Without an index, all tests of the plan run.
  ```bash
  explorbot test login                  # runs output/plans/login.md
  explorbot test login 2                # runs test #2
  explorbot test login --path example   # looks in example/output/plans
  ```
- **`explorbot env`** — Prints the environment variables for running without a config file.
  ```bash
  explorbot env
  ```

### New TUI Commands
- **`/test [planfile] [scenario|number|*]`** — Loads a plan file and runs its tests. Autocomplete now suggests plan names.
  ```
  /test login.md
  /test login.md 2
  ```
- **`/plan --append`, `/plan --tests <count>`, `/plan --min-tests <count>`, `/plan --max-tests <count>`** — Same as the CLI flags: add tests to the page's existing plan file, or control how many tests are planned.
  ```
  /plan --append
  /plan --tests 5
  /plan --focus checkout --max-tests 6
  ```

### Configuration
- **`ai.agents.planner.minTests`** — Smallest number of tests in a fresh plan. Default: `3`.
- **`ai.agents.planner.maxTests`** — Largest number of tests in a fresh plan. Default: `12`.
- **`dirs.spec`** — Now also accepts a list of paths, e.g. `spec: ['docs/product', 'docs/api']`.
- **`ai.agents.scout.enabled`** — Scout now turns on by itself when a spec is set with `--spec` or `dirs.spec`. Set it to `false` to keep it off.

### Changes
- [Tester] When the browser page is lost and can't be restored, the test stops as failed at the next browser step instead of running on against a closed browser. Console errors and native dialogs keep being recorded on a page restored after a crash.
- [Tester] A test stops for final review after three steps in a row with no progress on the same page, including steps where the model called no tools. Pilot steps in after two such steps. A successful `interact` or `visualClick` now counts as progress.
- [Scout] Searches the docs for the facts a tester needs: roles and permissions, prerequisites, accepted values and limits, error messages, duplicates, state changes, side effects, failure and retry behavior, list and bulk behavior, deletions, file formats and differences between variants. For vague words such as "valid" or "supported" it looks for exact definitions with examples of valid and invalid values.
- [Scout] Each digest is saved to `output/scout/` and reused for 6 hours for the same page and focus, so repeated planning doesn't search the docs again. The log shows how many words were found, the file path and the first lines of the digest.
- [Planner] Writes the plan as markdown in the plan file format. If the format is off, the planner is asked to fix it, up to 3 times.
- [Planner] No longer assigns priorities: new tests are saved with `normal` priority and run in the order they were planned.
- [Planner] Skips pages that look read-only, degraded or have no usable controls. Tests that need existing records use API data preparation when it is configured, or a record visible on the page, or one created through the UI. Verification-only tests that change nothing are no longer proposed. Documentation from the spec is used in planning when available.
- [Planner] The log shows how many words of application spec and Scout docs were added to planning.
- [Planner] Plan summary lists scenarios as a numbered list without priority tags. Suggested next commands use the plan name (`explorbot test login`) and keep your `--path` and `--session` flags.
- [Navigator] Proposes CSS and XPath locators only after the page HTML is provided; until then it uses ARIA and text locators. When no solution is possible it stops with a reason instead of generating failing code. Verification may use any CodeceptJS command when the listed ones don't fit.
- [Tester] A failed `verify` now reports every assertion tried and why it failed. Locators are picked in the order ARIA, text, CSS, XPath, and clicks inside a container try the ARIA locator first. Select-all uses one shortcut that works on every OS. `pressKey` accepts `Esc` and `Del`. After filling a form, the suggestion is to check the values with `verify` and then submit with `click`.
- Console output: documents and digests are printed in a framed block, long step lines wrap to the terminal width and are cut after 10 lines. "Next steps" lists the recommended command first, highlighted.
- CLI help: commands are grouped (Explore, Steps, Results, Knowledge & rules, Setup, More tools, Help), shared flags appear under global options, and the help ends with usage examples.
- `plans`: suggests `explorbot test <plan> 1` instead of `--from-plan`.
### Configuration
- **`ai.decisionModel`** — The OpenRouter recommendation is now `~typesafe/jev-latest`. The previous one, `typesafe/jev-latest`, does not exist on OpenRouter, so with `recommendedModels: 'openrouter'` every decision quietly failed and Explorbot ran as if no decision model were set. To pin it yourself: `decisionModel: { provider: 'openrouter', model: '~typesafe/jev-latest' }`.

### Changes
- A decision model that fails now prints one warning per session (`Decision model … failed …; continuing without it`) instead of failing silently.
- `explorbot config` and the models table shown at startup now list the decision model.
### Changes
- [Captain] One `plan()` tool now covers planning in the TUI, replacing `updatePlan()`. Ask Captain to plan the current page and the planner writes the tests, optionally with a focus and one of your configured planning styles; dictate tests and Captain adds exactly those. Tests go into the current plan when it is for this page, otherwise a new plan starts. Dictated tests are added to the plan instead of replacing it, unless you ask Captain to replace them.
- [Planner] [Captain] When `explore` hits a page the planner can't plan, such as a sign-in form at the URL you asked for, Captain gets the planner's report: the page, the focus, the planning style and what blocks it. Captain works out from the browser session how to get past it, then re-plans the page itself. If Captain adds no tests, the page is skipped.
- [Captain] Captain takes over when another agent is blocked, then the work continues. This applies wherever Explorbot opens a page, plans a page or starts a test, including `explore` and `freesail`. Captain is told what the agent was asked to do, where it stopped, why, and what was already tried. If Captain can't resolve a blocker, the page or test is skipped, and that blocker isn't handed to Captain again in the same run.
- [Captain] When Captain re-plans a page the planner reported blocked, the plan keeps the focus and planning style the planner was originally asked for. Before, the text describing the blocker, such as the sign-in step, could become the plan's focus.
- [Navigator] A page the Navigator can't reach after all its attempts goes to Captain before the page is skipped.
- [Tester] With `ai.decisionModel` set, the judge checks before each test that the open page is where the test can start, given the scenario, its expected outcomes, planned steps and notes, for example that the session hasn't expired. If it isn't, the test doesn't start. In `explore` and `freesail`, Captain resolves it and the test runs again; otherwise, and in `test`, the test is skipped.
- [Researcher] A dialog or drawer left open while a test runs is researched once per page, not again on every step. Before, a dialog that showed nothing new was re-researched on each attempt, which made tests that submit the same form repeatedly much slower.
- [Pilot] A search, filter or other change that only alters the URL's query string (`/issues` → `/issues?q=login`) no longer counts as moving to a new page, so Pilot doesn't review the page again. A different path or a different `#/route` still gets a review.

## 2026-10-28

### Changes
- [Researcher] A page that is still blank or barely rendered when it opens is no longer researched as an empty page. Explorbot keeps waiting, up to `ai.agents.researcher.errorPageTimeout` seconds (default 10), with the same readiness checks it runs after every action: network requests settle, the DOM stops changing, `playwright.spinnerSelectors` disappear, and the page shows visible text or a control. A small page that has rendered doesn't wait the full time. With `ai.decisionModel` set, a page that still looks unfinished goes to the judge, which decides whether it is still loading, an error page or loaded; while it is still loading, Explorbot waits for the page to change and asks again.
- Page readiness: a page counts as rendered only when it shows visible text or a visible control or media element. An app shell holding only scripts or an empty root element no longer counts as loaded.
- [Planner] [Captain] `explore` on a page that shows a sign-in form at the URL you asked for, instead of redirecting to a login page, now gets past it. The planner reports that the page is blocked and names the step needed first. Captain decides which agent completes it, using your knowledge or `--auth` details, then the page is reopened and planned. If it is still blocked, the page is skipped with the planner's reason.
- [Researcher] Deep research, which opens every menu, dropdown and panel on the page, now runs only when the AI, looking at the page and a screenshot, sees hidden content to expand. A bare form is researched without it. If that check fails, deep research runs as before.
- [Captain] Answers quick yes/no questions about the page with one lightweight AI check of the page and a screenshot, instead of a full visual analysis or page snapshot.

## 2026-10-26

### New CLI Options
- **`--auth <text>`** — Passes login details for one run in free form: credentials, a token, whatever the app asks for. They apply on every page and API endpoint, stay in memory, and are never written to disk. Works on `explorbot`, `explorbot api`, `explorbot docs`, `apibot`, `doc-collector` and `prima`, anywhere on the line. `init` now suggests it as a quick way to start on an app behind a login.
  ```bash
  explorbot explore /dashboard --auth 'login: admin@example.com password: secret123'
  apibot explore /orders --auth 'Bearer: eyJhbGciOi...'
  prima check "the editor saves" --auth 'login: admin password: secret'
  ```

### Configuration
- **`EXPLORBOT_AUTH`** — Environment twin of `--auth`, e.g. `EXPLORBOT_AUTH="login: admin@example.com password: secret123"`; the flag wins when both are set. Unlike `EXPLORBOT_KNOWLEDGE`, nothing lands in the knowledge directory, and `explorbot config` shows it only as `set`.

## 2026-10-23

### New CLI Options
- **`prima ux [focus]`** — Reviews one area of the current page for UX problems. A named area is shown first with at most one click, which may open a dialog, tab or section or go to another page; nothing is submitted. The area reviewed is the dialog or region open on the page, else the area you named, else the area your session's commands on this page acted in, else the main content. The area is measured at the current width, 768px and 375px (target size and spacing, overflow, zoom, small or cramped text, truncated text, motion), checked with axe, and judged against accessibility, interaction, responsive, navigation, copy, forms, readability, motion and chart rules. Up to 6 short findings, ranked Critical to Low. It reports problems only, never replacement wording or colors and styles. The viewport is restored afterwards. Screenshots are reviewed when `ai.visionModel` is set.
  ```bash
  prima ux
  prima ux "the top navigation"
  prima ux "checkout form"
  ```

### Configuration
- **`rules/quartermaster/ux/*.md`** — The rules `prima ux` judges against. Put a file with the same name in your project's `./rules/quartermaster/ux/` to replace one, or add your own rules with `ai.agents.quartermaster.rules`.

## 2026-10-22

### Changes
- prima `check`: before the scenario runs, the decision model (or the agentic model when none is configured) decides whether the page needs preparing first — reaching the page where the scenario starts, or setting up a precondition it relies on. Preparation runs through `do`, its steps appear under `### Steps` prefixed `prepare:`, and a failed preparation stops the check with the reason.
- prima `check`: `### Steps` lists the CodeceptJS commands the run executed, in order, passed and failed — a failed command shows its error — instead of the tester's notes.
- prima `check`: each step is marked with the page state it ran in (`// state 2`), and a new `### States` section lists every state the run visited with the path to its saved ARIA snapshot.
- prima `go`: a URL that redirects (for example to a sign-in page) is recovered using knowledge — logging in and returning to the requested page. When it cannot be reached, `go` returns `ok: false` instead of reporting success on the wrong page.
- prima `do`: when the model writes its actions as text instead of performing them, it is told nothing has run yet, and the failure says the model replied with text, instead of looking like a completed step.
- Explorer: hidden duplicate elements (such as a second copy of a sign-in form) no longer make clicks and fills fail with "multiple elements found"; only visible elements are matched.
- prima `config`: shows the site config file path.
- AI: structured answers no longer print the AI SDK's "generateObject is deprecated" warning and stack trace on every call.

## 2026-10-19

### Changes
- Sites: `localhost`, `127.0.0.1` and `[::1]` on the same port are now one site, so knowledge and experience saved for `http://localhost:3000` also apply when exploring `http://127.0.0.1:3000`.
- [Pilot] An expected outcome the run never got to test — because it could not get past an earlier step or could not reach a control — is reported as "not verified" with the reason, instead of as a failure of the application.
- prima `check`: `### Steps` lists only failed steps, each once — a step that failed several times shows its count; the "further steps ran without failing" line is gone.
- [Navigator] When some assertions behind a verification pass and others fail, the decision model (or the agentic model when none is configured) decides whether the claim holds, instead of a majority vote. One badly written assertion no longer fails a claim the others prove.
- [Navigator] `I.seeInSource` / `I.dontSeeInSource` are used for plain text only, never for markup copied from the page.
- [Tester] A verification that passed is recorded as passed. Before, a batch of checks was recorded under the first check's message with the whole batch's status, so a passing check could appear as "Verification failed".
- [Tester] A failed action is no longer logged twice (once as the action, once as "Failed to … (tool)") when the action already recorded its own failure.
- prima `check`: console errors and other problems noticed on the page go under their own `### Page issues` section instead of `### Answer`.
- prima `check`: every "not verified" outcome shows what kept the run from checking it, and a check that verified none of its outcomes returns `ok: false`, naming the outcome under `### Failure` without repeating the reason.
- [Planner] Sign-in, sign-up and password-recovery pages are now ignored during exploration; the run prints `Page is not plannable: <reason>` and moves on. With `--focus` (e.g. `--focus login`) these pages are still planned. To change the list, put your own `rules/planner/ignored-pages.md` in the project.
- [Planner] When a page gets no tests, the reason is printed.
- `explore` and `freesail` print the last page on a failed exit: URL, title, ARIA snapshot, and the paths of its saved screenshot, HTML and ARIA files.
- AI connection errors name the missing environment variable (e.g. `ANTHROPIC_API_KEY is not set`). A rejected key is shown masked, e.g. `ANTHROPIC_API_KEY=sk-an**123 was rejected, check the key`.

## 2026-10-13

### Changes
- [Pilot] Expected outcomes are now judged against the scenario they belong to. An outcome that names something the scenario chooses ("the user I picked") no longer passes when the run took a different route or never managed to choose it — `prima check` reports it FAILED instead of PASSED.
- [Pilot] An expected outcome the run recorded as failed is no longer reported as passed just because another outcome of the same test passed.

## 2026-10-10

### New CLI Options
- **`--sitemap <source>`** on `explore` — Explores every page listed in a sitemap, one after another, instead of discovering sub-pages on its own. The source is a file, a URL, or `-` for stdin; a sitemap piped to stdin is read automatically when no page path is given, so the path argument is now optional. XML sitemaps, sitemap indexes and plain-text lists of URLs are supported. Pages on other sites are skipped with a warning.
  ```bash
  explorbot explore --sitemap sitemap.xml
  explorbot explore --sitemap https://app.example.com/sitemap.xml
  explorbot explore < sitemap.xml
  ```
- **`--sitemap <source>`** on `docs collect` — Documents only the pages listed in a sitemap; links found on those pages are not followed. `--max-pages` and the `includePaths`/`excludePaths`/`deniedPathSegments` settings still apply.
  ```bash
  explorbot docs collect --sitemap sitemap.xml --max-pages 50
  cat sitemap.xml | explorbot docs collect
  ```
- **`--url-filter <spec>`** on `explore`, `freesail` and `docs collect` — Picks which pages get explored, written as `key:value` pairs separated by `;`, like `--configure`. `filter:<pattern>` keeps only matching pages, `exclude:<pattern>` drops matching pages (both repeatable, same patterns as knowledge `url:`), and `limit:<n>` caps how many pages are explored beyond the start page. With `--sitemap`, `sort:priority` or `sort:lastmod` orders the pages by the sitemap's priority or last-modified date. The start page is always explored. In `freesail`, the limit covers the whole run.
  ```bash
  explorbot explore / --url-filter "filter:/admin/*;exclude:/admin/logs/*;limit:10"
  explorbot freesail / --url-filter "exclude:/billing/*;limit:20"
  explorbot explore --sitemap sitemap.xml --url-filter "filter:/admin/*;sort:priority;limit:20"
  ```

### New TUI Commands
- **`/explore --sitemap <source> --url-filter <spec>`** — Same as the CLI options above, from the TUI.
  ```
  /explore --sitemap sitemap.xml
  /explore --url-filter "filter:/settings/*;limit:5"
  ```
- **`/freesail --url-filter <spec>`** — Keeps free sailing on pages that pass the filter and stops once its limit is used.
  ```
  /freesail --url-filter "exclude:/billing/*;limit:20"
  ```

### Changes
- [Navigator] While free sailing, the Navigator is told which URL patterns to stay within and is asked for another page when it suggests one the URL filter rejects.

## 2026-10-09

### Configuration
- **`ai.recommendedModels`** — Name a provider and every model role takes its bundled recommendations: `ai: { recommendedModels: 'openrouter' }` fills `model`, `visionModel`, `agenticModel` and `decisionModel`. An explicit role set alongside it wins, so one pinned model mixes freely with the recommendations. `explorbot init` now writes this instead of listing model ids. Default: unset — roles behave as before.

### Changes
- `explorbot init` in a terminal is now a full setup wizard: it asks for the AI provider, the API key (optionally checked with one test AI call), and the app's URL, then writes everything itself — the key into `.env`, the URL into `web.url`. No manual file editing is left.
- Outside a terminal, init prints the exact paths of the files that still need attention — the API key in `.env` and the app URL in the config — instead of a generic checklist. The non-interactive path accepts `--url` and `--api-key`, so CI and agents get a complete config in one command:
  ```bash
  explorbot init --provider openrouter --api-key sk-... --url https://app.example.com
  ```
- Init now ends with a "What's next" block: a demo command to watch Explorbot work on a sample app (`npx explorbot explore https://todomvc.com/examples/react/dist/`), commands to explore your own app, the knowledge hint for logins, and links to the VS Code extension and the docs at testomat.ai.
- An `explore` run ends with an "Explore more" section suggesting `explorbot explore /` to cover the whole site, plus a link to the docs.
- Init makes it explicit how to connect the AI: the `.env` template and the missing-key warning point to the provider's key page (e.g. `https://openrouter.ai/keys`) and show the exact line to paste — `OPENROUTER_API_KEY=<your-key>`; the setup wizard shows where to create the key too.

## 2026-11-09

### Changes
- [Tester] Non-standard interaction tools — `dragAndDrop()` and `rightClick()` — are now explicit tools: off by default, so they never grow the Tester's context for ordinary scenarios. The Planner decides per scenario (via the decision model) whether a drag or a context menu is needed and arms the tools for exactly those scenarios; the choice is stored in the plan file (`tools:` line in the `<!-- test -->` comment) and survives re-runs. Mid-run, the Pilot can also arm the tools by including `ENABLE_TOOLS: <names>` in its instruction when a scenario turns out to need an interaction `click()`/`form()` cannot express.

## 2026-10-08

### Changes
- [Tester] New `dragAndDrop()` tool, so scenarios that drag something onto something else can be tested: reordering lists and trees, moving cards between columns, dropping items into folders or zones — and dragging slider handles or drawing on canvas, where nothing can be addressed by a locator. The tool takes visual descriptions of what to grab and where to drop it, the vision model locates both points on the screenshot, and the drag runs as a real mouse press between them through the Playwright API. When the drop changes nothing, the same points are retried with HTML5 drag events — covering pages whose drag libraries cancel the mouse press.
  ```javascript
  dragAndDrop({ from: 'card labeled Bug 5 in the first column', to: 'column labeled Done' });   // move or reorder
  ```
  Copy-drag: pass the modifier (e.g. `Control`) to the tool; the generated test records the drag as a plain CodeceptJS `I.usePlaywrightTo` mouse sequence — so it replays and heals in rerun like any other step.

## 2026-10-06

### Configuration
- **`ai.decisionModel`** — OpenRouter now recommends JEV (`typesafe/jev-latest`) as the decision model. Choosing OpenRouter through `EXPLORBOT_AI_PROVIDER=openrouter` turns it on automatically, and `explorbot init` with OpenRouter writes it into the generated config. `EXPLORBOT_DECISION_MODEL` or `--decision-model` still override it. Other providers have no recommended decision model, so it stays off for them unless set.
  ```bash
  EXPLORBOT_AI_PROVIDER=openrouter explorbot start https://app.example.com
  ```

### Changes
- Anthropic's recommended model is now Claude Haiku 5.5 (`claude-haiku-5-5`), used for the base, vision and agentic models. `EXPLORBOT_AI_PROVIDER=anthropic` and `explorbot init` with Anthropic pick it up.
- OpenRouter's recommended agentic model is now Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`).
- OpenAI's recommended vision and agentic model is now GPT-6 Luna (`gpt-6-luna`).
- `explorbot recommended-models` lists the decision model and its `EXPLORBOT_DECISION_MODEL` env line for providers that recommend one.
- A `url` in the config file can now point to an app in a subfolder, such as `https://example.com/apps/todo/`. The folder becomes the base path for the run, just like `--base-url`: `explorbot start` opens the app itself, and relative paths such as `/active` resolve to `/apps/todo/active`. Previously every navigation was built as `https://example.com/apps/todo///…` and the Navigator had to guess its way back, sometimes ending on the wrong page. `--base-url` still takes precedence over the config `url`.
- Generated tests no longer break on a locator that contains quotes, such as `li:has-text("Item 2")`: executed commands are recorded with the quotes escaped, so the test file stays valid code and reruns instead of failing to load.

## 2026-10-05

### Changes
- [Prima] `prima browser start` is replaced by `prima browser`, which no longer launches its own browser. It checks that a playwright-cli session is open and prints it, or fails with the command to open one. The `--show` and `--headless` flags are removed, and so are `prima browser stop`, `status` and `list`: playwright-cli manages the browser.
  ```bash
  playwright-cli open https://app.example.com
  prima browser                # browser: playwright-cli session "default" at ws://...
  ```
- [Prima] When no browser is open, prima commands now suggest only `playwright-cli open <url>`, filled in with `--url` when given.
- prima-cli now runs on Node.js 22.13 and later. It previously required Node.js 24.
- mdq selectors can be joined with `&&` and `||`, so one `mdq-cli` call can check several conditions. With `&&`, the call exits with `1` when any condition is missing.
  ```bash
  npx mdq-cli 'comment(/^suite/) && section("Steps") && section("Expected")' plan.md   # all must exist
  npx mdq-cli 'section("Install") || section("Setup")' README.md                          # either section
  ```
- mdq: `parseQuery()` now returns a `QueryExpression`: a list of `||` alternatives, each a list of `&&` operands, each a list of segments. For a selector without operators, the segments are at `parseQuery(selector)[0][0]`.
## 2026-10-02

### Changes
- [Navigator] No longer guesses logins or passwords. On a page with a password field, or with `login`, `sign_in` or `auth` in its URL, it signs in only with credentials it was given (for example in `knowledge/`). When none are given it stops and names what is missing; in the TUI you are then asked to step in.
  ```bash
  explorbot learn /login "Credentials: admin@example.com / secret123"
  ```

## 2026-09-28

### Changes
- [Tester] When a click matches several elements and the decision model's pick is clicked, the tester is now told the click succeeded and which element index was used. Previously it saw the ambiguous attempt as failed and clicked again, which switched toggles such as filter tabs back off.
- Generated tests now keep the element index chosen for an ambiguous click, as `step.opts({ elementIndex: N })`, so they replay without failing on multiple matches. Step options the tester writes itself are kept as well.
## 2026-09-29

### Changes
- Page HTML given to the AI no longer includes parts of the page hidden by CSS, such as a mobile layout hidden on a desktop screen. On sites that render the same form twice (mobile and desktop), the AI used to pick the hidden copy and fail to fill it. Hidden checkboxes and file inputs operated through their labels, and options of a closed dropdown, are still included.
- [Navigator] The first attempt to reach a page or recover from a failed step now sees only the page's accessibility tree, not its full HTML, and uses role and text locators, which only match elements on screen. The full HTML is added only if those attempts fail. This makes the first request several times smaller. When the HTML is added, it now reflects the page after the first attempts, not the page as it was before them.
## 2026-09-30

### Changes
- The mdq npm package is `mdq-cli`, and so is the command it installs. Earlier notes that said `npx mdq` and `import from 'mdq'` now read `npx mdq-cli` and `import from 'mdq-cli'`.
  ```bash
  npx mdq-cli 'h2' README.md       # run without installing
  npm install -g mdq-cli           # then: mdq-cli 'h2' README.md
  ```
- `mdq-cli --help` prints the usage and options. It used to print only `(outputHelp)`.

## 2026-09-29

### Changes
- [Docbot] Static doc collection now researches each page in a single light pass — one AI call per page, without locator verification, repair conversations, or screenshot annotation. Interactive collection keeps the full verified pipeline. Static pages with no interactive elements no longer trigger research retries, so page costs are predictable.
- [Researcher] New `light` mode: stage 1 runs as usual while locator testing, AI fixing, visual annotation, backfills, and pagination probing are skipped. A light run never writes to the shared research cache, so it cannot replace a verified research result.
- Link-only images (banners, icon links) are no longer missing from extracted page links — their `alt` text is used as the link title when the link has no text or `aria-label`. This makes doc collector page Navigation sections complete.
- The mdq app icon joins the other product logos in `assets/logos/`, in two lettering variants, as SVG and PNG.

### Configuration
- **`docs.research`** — Overrides the doc collector's automatic research depth: `'light'` forces the single-pass mode even in interactive collection, `'full'` always verifies locators. Default: automatic — light for static collection, full for interactive.

## 2026-09-26

### Changes
- [Tester] When a click hits a disabled button, the tester now hovers it and reports the text the app shows (usually a tooltip explaining why it is disabled). Previously it guessed a missing precondition, such as an unset field nearby, and chased the wrong cause.
- [Pilot] Sees the text shown on hover of a disabled button, so test results name the real reason an action was unavailable.
- Screenshots used for visual checks no longer include the screencast's step captions. The AI previously read those captions as part of the page and tried to click them.

## 2026-09-25

### Changes
- [Tester] With the decision model on, the tester is now told when to use it: quick checks about the current page, such as whether the last action already took effect or which of several similar elements the scenario means. These used to go to the slower screenshot check or were guessed. Final assertions and visual state still go through `verify` and `see`.
### Configuration
- **`ai.decisionModel.threshold`** — How sure the decision model must be before Explorbot acts on its answer, between 0 and 1. A value outside that range stops Explorbot at startup. Default: `0.7`.

### Changes
- [Pilot] The decision model is asked whether a routine progress review can be skipped only when the run is not struggling. After a run of failed or empty steps, Pilot reviews right away.
- [Pilot] To decide whether to skip a review, the decision model now sees the scenario, its planned steps, which expected outcomes are checked and which remain, the run log, the pages visited and the current page. It is asked one question: whether the recent actions advance the scenario toward its remaining outcomes.
- [Tester] When a click matches several elements and the decision model names the one meant, that element is clicked right away. The tester no longer needs another turn to repeat the click.
- [Tester] When the matching elements look identical, the decision model is not asked. The tester is told to click by appearance with `visualClick()`. Previously a pick among identical options always resolved to the first element.
- When the decision model chooses from a list, the question now tells it to answer "undecided" if it is not sure or no option fits, instead of picking the closest one.
- Tracing: each decision model call in Langfuse records the exact request as its input and the raw answer as its output, so a decision can be found by its question and replayed. A failed call is marked as an error.

## 2026-09-24

### Changes
- The decision model can be turned on without a config file: set `EXPLORBOT_DECISION_MODEL=openrouter/typesafe/jev-1.13` or pass `--decision-model typesafe/jev-latest` to `explorbot` or `prima-cli`. Either overrides `ai.decisionModel` for that run; `PRIMA_CLI_DECISION_MODEL` works too.

## 2026-09-23

### Changes
- [Tester] Can now check what a copy button put into the clipboard: whether it contains a text or equals it exactly. The tester clears the clipboard before copying, so an old value cannot pass the check. Needs CodeceptJS 4.2.
- [Tester] A test now starts from a page loaded after planning, so data prepared for it through the API is on screen from the first step. Previously the tester read the page as it looked before the data was prepared, concluded the item was missing, and went off to create its own through the UI.
- [Pilot] When Pilot prepares data for a test, it now tells the tester what was created — type, name and id — and to use it rather than create the same thing through the UI. This arrives even when Pilot spends its whole turn on tool calls and writes no plan.
- [Pilot] Data prepared while a test is already running now comes with a request to reload the page, since the open page cannot show it yet.
- [Tester] A scenario that deletes something is no longer told to create an item first when one was already prepared for it. It is told to delete only that item.
- [Tester] Reloading a page works again: both the tester and Pilot were pointed at a command that does not exist.
- The name of a created item is now read from APIs that nest it under `attributes`, so prepared data is referred to by name instead of by id alone.
- Docs: new Decisions page on the optional decision model (`ai.decisionModel`): the 70% confidence rule, every built-in decision point and what Explorbot does when the answer is rejected, and the `judge` tool. Setup is in the AI providers guide.

## 2026-09-22

### New TUI Commands

- **`/explore <url>`** — `/explore` now takes the page to explore as its first argument, like
  `explorbot explore <path>`. An argument starting with `/`, `http://` or `https://` opens that page first, and the
  rest of the line is the focus. Without one, `/explore` explores the current page as before. `/start` accepts the
  same argument.
  ```
  /explore /login
  /explore /checkout guest payment
  /explore https://app.example.com/settings
  ```

### Changes

- TUI: commands that take an argument now suggest one as soon as the command is picked. `/test` lists saved plans
  and inserts `--from-plan <file>`, `/plan:load` and `/plans` list saved plans, `/rerun` lists generated test files,
  and `/navigate`, `/research` and `/explore` list the pages visited in this run followed by pages Explorbot learned
  in earlier runs. Typing narrows the list. Each plan is listed on its own line with the page path it starts from and
  how many tests it holds; a name too long for its column keeps its beginning and its end, so plans that share a
  prefix stay apart. Short suggestions such as command names stay in columns.
- TUI: while argument suggestions are shown, Enter runs what you typed. Move through the list with the arrow keys to
  run a suggestion with Enter, or press Tab to insert it. Completing a command name with Tab now adds a space after
  it, so its suggestions appear right away.
## 2026-09-20

### Configuration
- **`ai.decisionModel`** — Opt in to a decision model: a cheap model that answers one narrow question. Explorbot acts on its answer only when it is more than 70% sure, and otherwise does exactly what it does today. Set as `{ provider, model }`, through OpenRouter or direct to TypeSafe — for example `{ provider: 'openrouter', model: 'typesafe/jev-1.13' }` or `{ provider: 'typesafe', model: 'jev-latest' }`. Default: unset, and with it unset nothing changes.
- **`ai.decisionModel.tool`** — Whether the AI can ask the decision model itself, mid-run. Default: `true`.
- **`ai.decisionModel.direct`** — Whether Explorbot consults it at the fixed points listed below. Default: `true`.

Authenticates with `OPENROUTER_API_KEY` or `TYPESAFE_API_KEY`, depending on the provider.

### Changes
- [Tester] New `judge` tool. When a decision depends on reading the page rather than running a command, the tester can ask it to confirm a statement or pick one option instead of guessing. "Not confirmed" means the page doesn't settle it, never that the statement is false. Available to Pilot as well.
- [Tester] When a locator matches several elements, Explorbot now tries to work out which one was meant and points the tester at it. If the matches genuinely cannot be told apart it falls back to the numbered list and the visual-click route, as before.
- [Pilot] A progress review is skipped when the decision model is confident the run is healthy, saving the expensive model call. When it isn't sure, Pilot reviews as before.
- [Navigator] A claim already checked on the page is recognised even when it is worded differently, skipping a repeat check. Claims that no assertion can express — previously a dead end — are now reported as confirmed when the page clearly shows them, kept separate from assertions that actually ran.
- Prima: `prima go` with a page description rather than a URL can now pick the control that leads there directly. It confirms it arrived before reporting success, and otherwise falls back to the usual navigation.
- Prima: `prima check` settles the expected outcomes the decision model is sure about without calling the larger model; the rest are settled as before.
## 2026-09-22

### Changes

- [Chief] Apibot now sends the credentials and parameters your endpoint knowledge describes. Before planning, it
  reads the knowledge files that match the endpoint and picks out the headers, query parameters and body fields they
  say to send — an API token written in plain prose becomes an `Authorization` header. Each value is then sent with
  every request whose path matches that file's `endpoint:` pattern, including the sample data fetched before
  planning, which used to fail with 403. Values from `--header` or `api.headers` still win over knowledge, and a
  request's own values win over both. Body fields fill in only what a JSON request body leaves out.
  ```markdown
  ---
  endpoint: '*'
  ---
  Authenticate with the Bearer token abc123. Every request needs workspace_id 42.
  ```
- AI: when a model answers a structured request with nothing — gpt-oss served by Groq does this often — Explorbot
  asks the same model again for plain JSON and checks it against the expected shape, instead of failing the
  step. Plans that used to stop with "No object generated: the model did not return a response" now complete.
- AI: retries of a failed model call now wait 1s, then 2s, instead of firing back-to-back. `ai.retryDelay` still
  overrides the wait.
- README: the Explorbot logo is replaced with the new design, and GitHub now shows a light-text version of it in
  dark mode.
- New logos for Explorbot, API bot, Doc bot and Prima are now kept in `assets/logos/`, one folder per product: the
  app icon and the wordmark, each for light and dark backgrounds, in SVG and PNG. The old logo files are removed.

## 2026-09-18

### New CLI Options

- **`--base-url <url>`** — Point one run at one area of a site without editing any config file. The origin selects the
  site, so the knowledge and experience already stored for that host still apply. The path is prepended to relative
  paths coming from plans and commands, so a plan written against `/runs` runs inside the area you name. The query
  parameters are added to every page load, which keeps a preview deployment selected for the whole run. Absolute URLs
  are left alone, so a login page outside the area still works.

  ```bash
  explorbot test plans/runs.md '*' --base-url 'https://app.example.com/teams/acme/'
  explorbot test plans/runs.md '*' --base-url 'https://app.example.com/teams/acme/?preview=pr-42'
  explorbot explore /settings --base-url 'https://app.example.com/teams/acme/'
  ```

### Changes

- Reporter: internal page-inspection calls Explorbot makes on its own — `I.grabBrowserLogs()`, `I.grabSource()`,
  `I.saveScreenshot()` and the like — no longer appear among a test's steps or in its log on Testomat.io. Reported
  tests now list only the actions the test actually performed.
- Reporter: browser console errors and failed network requests are no longer reported as failed steps. They are
  collected in the test log instead, so a page that logs errors in the background no longer makes a passing test
  read as broken. Pilot and the session report still receive them as before.
- Reporter: a console or network error arriving at the very end of a test no longer replaces the test's summary
  message in the report.
- [Rerunner] `explorbot rerun` no longer prints or records Explorbot's own page-inspection calls between the steps
  of the test being re-run.
- Observability: each step in a Langfuse trace is now named after the command it ran (`I.click`, `I.fillField`)
  instead of a generic `I.step`.
- [Navigator] A site that redirects to another host under the same domain — a bare domain sending the browser to
  its `www.` host, for example — no longer fails every navigation. Explorbot used to compare the landing host to the
  configured one exactly, so it rejected the page it had just loaded and reported `expected /, got /`. A host now
  counts as the same site when it is the configured one or a subdomain of it; the port still has to match, the
  scheme no longer does.
- [Navigator] When a navigation does land on a different site, the failure now names the full URL it reached
  instead of just the path, so the mismatch is visible in the log.
- Network calls and API requests recorded during a run are matched against the site the same way, so calls made
  from a redirected host are captured instead of silently dropped.

## 2026-09-17

### Changes

- [Tester] A test now opens its start URL before it reads the page, so its first action is chosen from the
  page the scenario actually starts on. Previously the opening step was planned from whatever page the previous
  test left open — a test starting on a create form could spend its whole run on the list page behind it,
  never filling the form.

- [Pilot] When the app reports an action succeeded but the record is not visible on the page, Pilot now asks
  the API whether it was stored instead of failing on what the screenshot shows. A record the API cannot find
  is still a failure. Needs API access configured; without it, Pilot judges from the page as before.
- [Pilot] A test is now marked failed only when the app itself misbehaved. When the page shows the app was
  never built the way the scenario assumed — the field is optional, the constraint does not exist, the feature
  belongs to a different part of the app — the test is reported as skipped instead of as a defect.

## 2026-09-16

### Configuration

- **`~/.explorbot/sites/<host>/explorbot.config.js`** — Every site in a global installation now has its own config
  that extends `~/.explorbot/config.js`. Keep the models, browser, and reporter settings every site shares in the
  global file, and put anything one site needs differently in its own. The two are merged section by section and the
  site wins, so a site that overrides `ai.model` still uses the global `ai.visionModel`. The file is written the first
  time a site is explored and is never rewritten afterwards; a site without one runs on the global config unchanged.
- **`web.url`** — Required in a per-site config, and must name the site whose folder holds it. Explorbot stops and
  names the file when it is missing or points at a different site, instead of running against a site the config does
  not describe. The site's directories and base URL stay owned by the site folder and cannot be overridden.

### Changes

- `explorbot sites` now shows which config each site uses, or says it inherits the global one.
- `explorbot config` and `explorbot api config` print the per-site config file alongside the global one.
- `explorbot init` now always writes configs as ES modules. A project without `"type": "module"` in its
  `package.json` previously got a CommonJS config, and `init --global` always wrote one.

### Fixes

- A configuration error is now reported instead of being swallowed. `explorbot config` could print a configuration
  that had in fact failed to load, because a failed load left its half-resolved settings behind for the retry to
  pick up.
### Fixes

- [Tester] A click that matches several elements the page renders identically no longer turns into a
  guessing game. When a locator matched more than one element, the list handed back to the tester numbered
  them and asked it to pick one by number — but where the matches carry the same text, the same markup and
  the same visible state, that number means nothing. A row of bare toggles would be clicked at random, one
  after another, every click reported as a success while the setting under test never moved. The list now
  marks which matches are identical to one another and points to clicking by sight, which is the only thing
  that tells them apart.
- Page snapshots: the HTML given to agents now carries the state of the control it describes — whether a
  switch is on, a section expanded, a tab selected, a button pressed, or a control disabled. That state was
  being stripped along with the framework noise, so two toggles set to opposite values looked like the same
  element, and no agent could read from the markup whether its click had changed anything.
- [Pilot] The evidence Pilot weighs when deciding pass or fail now says what each check found, rather than
  only that it ran. A visual check was listed back as a restatement of the question it had been asked, so
  its answer reached the final review buried at the end of the session log — and a test that had already
  established the outcome on screen could still be failed with a vague "could not be confirmed" in place of
  the result it observed. Verdicts now cite what was seen, and the evidence takes less room for it, because
  a passed assertion is no longer repeated back several times over.
- A slow browser action no longer causes the step running it to be abandoned and repeated. The AI
  request timeout measured the whole turn, time spent in the browser included, so a field that took
  longer than the timeout to fill looked like a model that had stopped responding: the turn was dropped
  and retried while its commands were still running on the page. Up to three copies of the same step
  then interleaved in one browser session and each reported the other's error, so work that had gone
  through — a record created and saved — came back as a failed step and the test was reported as failed.
  The timeout now counts only time spent waiting on the model.

## 2026-09-15

### New CLI Options

- **`mdq`** — A new command for reading and editing markdown from the shell, the way `jq` reads JSON.
  It ships as its own npm package, so it runs without installing anything: `npx mdq 'h2' README.md`.
  It also works as a library — `import { mdq } from 'mdq'` — on Node 18 or newer.
  The first argument is a selector, the second an optional file (stdin is used when it is omitted).
  Matched markdown is printed by default. Exit codes compose like `grep`: `0` when something matched,
  `1` when nothing did, `2` for a bad selector or bad usage.

  ```bash
  mdq 'h2' README.md                             # print every h2
  cat plan.md | mdq 'section("API") table'       # read from stdin
  mdq 'comment(~"test")' plan.md --count         # how many test comments
  ```

- **`--json`, `--count`, `--text`, `--frontmatter`** — Change what is printed: table rows as JSON,
  the number of matches, the text with its markdown stripped, or the file's frontmatter as JSON.

  ```bash
  mdq 'section("API") table' --json README.md
  mdq 'h2' --count README.md
  mdq --frontmatter knowledge/login.md
  ```

- **`--remove`, `--replace`, `--insert-before`, `--insert-after`, `--prepend`, `--append`, `--add-row`, `--add-item`, `--set`** —
  Edit the file instead of reading it. The whole document is printed with the edit applied; one edit at a
  time. `--add-row` takes a JSON object and lines the table's columns back up; `--add-item` copies the
  list's existing bullet or numbering; `--set` takes `Key=value` and drops the entry when the value is empty.

  ```bash
  mdq 'section("FAQ")' doc.md --remove
  mdq 'table[0]' api.md --add-row '{"Method":"GET","Path":"/users"}'
  mdq 'list' plan.md --add-item 'check the dashboard'
  ```

- **`-i`, `--in-place`** — Write the edit back to the file instead of printing it.

  ```bash
  mdq 'section("Draft")' notes.md --remove -i
  ```

### Changes

- Knowledge and experience files are now read correctly when they start with a `---` block. The
  frontmatter used to be read as a heading titled `url: /login`, so the first fact in every such file
  could be mistaken for a section title.
- Blank lines are no longer lost or doubled when a block is deleted or inserted, and blank lines inside
  fenced code blocks are left exactly as they were.
- A mistyped selector now fails with a message naming the unknown word, instead of quietly matching
  nothing and looking like an empty file.
- A search written as `/pattern/` is now case-sensitive unless it ends with `i`, matching how quoted
  searches already behaved. Previously every `/pattern/` ignored case whether it said so or not.
- Searching a table now looks at its cells, not only its column titles.
- Reading a file no longer waits on standard input. Passing a filename while standard input was an
  open pipe used to abort with an `EAGAIN` error on Node; input is now read only when no filename
  is given.

### Fixes

- [Pilot] A control the page has disabled is no longer read as one missing required field. Pilot had a
  single explanation for a disabled control, so it attributed the block to whichever field the scenario
  happened to be about and steered the whole test at that field — hunting validation feedback that the
  app never had a reason to show. It now identifies which precondition is unmet from what the page
  states: other disabled controls name the unsatisfied constraint, and the form marks its required
  fields. Where the page names a constraint the scenario did not predict, Pilot reports the difference
  instead of testing a premise the app contradicts.
### Changes

- [Pilot] A test that stops part-way through a multi-step flow is no longer failed outright when the
  control for the next step is still on the page. Pilot now tells the tester which step is missing and
  lets it continue, so flows that pass through a dialog, confirmation, or wizard step reach their goal
  instead of ending at the intermediate screen. A test is still failed when nothing on the page can take
  it further.
### Fixes

- [Researcher] A list that already shows everything it holds is no longer described as paginated. The page
  map could claim a "load more" or next-page control for such a list, and Planner then proposed a test to
  load further entries — a test that could never pass, because there was nothing left to load.
- [Tester] A test that falls back to clicking an element by sight is no longer cut short as stuck. Clicks
  placed from a screenshot did not count as progress, so a page whose control carries no accessible name —
  where every locator-based click misses by design — ran out of patience after a few turns and was sent to
  final review, often before the form had been submitted at all.
- [Pilot] [Tester] A test no longer stops when the button or menu label a planned step predicted is absent
  from the page. When another control on the page reaches the same outcome for the same item, it is used and
  the difference is recorded; a feature counts as missing only when no control reaches the outcome at all.

## 2026-09-14

### Changes

- [Tester] A page can now be reloaded during a test, with `I.reloadPage()` in a `form` batch. Reloading
  was on the tool's do-not-use list, leaving no way to re-read a page from the server, so a scenario
  asking whether a change survives a reload could not be answered — the run would press F5 instead,
  which a browser ignores when the key comes from the page.
- [Pilot] Told that reloading is not a tool of its own, so it instructs Tester to run `I.reloadPage()`
  through `form` rather than naming a tool that does not exist.
- [Planner] Edit and reconfiguration scenarios no longer include record creation as part of every plan;
  Pilot can select suitable data or prepare it when execution starts. Expected outcomes remain verifiable
  through the interface without inventing details for pages and subpages that have not been visited yet.
- [Planner] Test plans now describe which record a scenario needs without fixing its ID or unique name;
  Pilot chooses the record when execution starts. A plan names a specific record only when the page shows
  a small, complete list of available records.
### Fixes

- [AI] When a provider rejects required tool choice, the retry now uses automatic tool choice with the
  Harmony channel fallback. This lets tool-driven agents recover from `gpt-oss` channel output instead of
  repeating the same rejected request.
- [Apibot] API test scenarios no longer mutate or delete records discovered as sample data. Chief plans a
  scenario-owned target for destructive checks, and Curler stops when it cannot create one safely.
- [Navigator] A verification that could not run because the model call itself failed is now reported as
  a failure, naming the error. It used to be swallowed and reported as a claim no assertion could
  express, so a rate limit or a timed-out request reached Tester as a verdict about the page, and
  Tester rewrote a correct assertion and asked again. Each such claim also retried the model up to
  three more times on top of the retries the request already does, which made a rate limit worse
  rather than passing it on.
- [Navigator] A verification is no longer reported as impossible to express when the answer shows a
  snippet of page markup before its assertions. A code block written in any language other than
  JavaScript used to shift the reading of every later block, so all the assertions the model had
  written were dropped and a claim it had answered correctly came back as one no assertion could
  express.
- A batch of browser commands now reports every command it ran. CodeceptJS hands a passing step its own
  return value, which was read as an error, so the first command of every successful batch was reported
  as failed with `[object Promise]` and the commands after it were left out of the report entirely. A
  batch that worked came back looking part-failed and part-missing, which is what the AI reads before
  deciding what to do next, and only the first assertion of a check reached the generated test.

## 2026-09-11

### Changes

- `--ws` no longer hangs a command that ends by returning instead of exiting. The open socket held the
  process alive, so `explorbot config`, `plans`, `runs` and `sites` never came back once a UI was
  attached; they now close the connection and exit as they always did without the flag.
- [Scout] A Scout that kept exploring until its iteration limit now produces its digest instead of
  silently returning nothing. The forced wrap-up turn was guarded by a condition the loop counter
  could never reach, so a thorough scan ended with the findings discarded — the planner got no
  documentation and nobody was told why.
- [Apibot] Runs now send traces to Langfuse when `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are set in
  the environment, the same way explorbot runs do. Apibot used to read Langfuse settings only from
  `ai.langfuse` in its config file, so a run started by a host that passes its environment along produced
  no traces at all.
- [Apibot] Traces are sent before the process exits, also when a run fails. The last planning or test trace
  of a run used to be lost on exit.
- [Apibot] Each API test is now one trace that includes its final review. The review used to arrive as a
  separate trace with no link to the test it judged, and its tokens were counted under `unknown`. Settings
  under `ai.agents.curler` (`providerOptions`, `reasoning`) now apply to the review as well.

## 2026-09-10

### Changes

- [Planner] The session test list now says how each test ended, and a failed or unfinished test carries the
  last thing it observed, with a warning not to re-propose the behavior it attempted on another page. The
  planner used to see only scenario titles, so a pattern that failed on one page — verifying a state the
  interface never shows — was planned again on every page that had a similar control, all night long. Tests
  that were started but never finished are named as unfinished rather than left looking unrun.
- [Researcher] A list is now checked for how it continues past what is on screen, and the answer is
  recorded beside that list in the UI map: either it has controls that move between pages, or it grows
  when scrolled. Lists that scroll inside their own box are covered, not just the page.
- [Tester] Can now scroll to reach items further down a list, including a list that scrolls inside its
  own box rather than the page. Previously nothing scrolled at all, so an item below the fold was
  reported as absent.
- [Tester] Loading more of a list no longer reports "MAJOR PAGE CHANGE. Page entered a different mode."
  A batch of new rows is the same page with more in it; only a page that replaces what was there is a
  change of mode.
- [Tester] Reaching the end of a list is no longer recorded as a failed step. The message now says what
  was actually observed, and names an exhausted collection as one reading of it, instead of telling the
  tester to re-locate an editable control whatever it had just run.
- [Researcher] A section container that gets corrected during research is no longer lost. The correction
  used to leave the line unreadable, so everything relying on that container silently fell back to having
  none.
- [Planner] When a dialog or detail panel is open on the page being planned, the planner is now told which
  one it is and plans tests for it first. It used to see every section of the page with nothing marking
  the one on screen, and could fill a plan with controls that panel covers.
- [Pilot] Text an app shows in a tooltip now reaches Pilot along with alerts and status messages. When a
  page refuses an action and explains why in a hover bubble, that sentence used to stay in the page HTML,
  which Pilot never sees — so a run could be judged, and reported, on a reason the app had already
  contradicted on screen.
- [Tester] After one locator in a click succeeds, the ones that were not tried are now listed as skipped.
  The list is fallbacks for a single element, so a batch written as "click this, then click that" only
  ever clicked the first — and reported success, giving no sign the second half never ran.
- [Tester] When a locator matches both an element and the container wrapping it, the match list now marks
  which one wraps the other. Those are one control listed at two depths rather than two candidates, so
  neither is worth retrying after the other has been clicked.
- [Researcher] A dialog or panel that opens is now described with the container that bounds it, taken from
  the area the page capture already worked out. Those sections used to arrive with no container at all, so
  every step aimed at something inside the dialog had to be written without one, and matched the page
  behind it just as readily.
- Region detection: when a dialog cannot be told apart from a similar panel behind it because both carry
  the same class, no container is reported instead of the largest thing inside the dialog. Naming an inner
  list as the dialog's edge left its Cancel and confirm buttons outside the very scope meant to hold them.
  Dialogs wrapped only in unnamed or utility-class layers resolve as before.

## 2026-09-09

### Changes

- [Prima] Clicking an element by the ref the page context gave it works again after the first action of a
  run. Capturing the page after every action replaced the browser's index of those refs, so each later ref
  matched nothing and the click sat waiting until it timed out. Prima now restores the index before
  clicking, and a ref that really has gone says so at once instead of after a three second wait.
- [Prima] When a run ends with instructions still unaccounted for, the step log now says whether the model
  was asked to account for them and answered with none. Those rows used to read as if the run had simply
  stopped early. The end-of-run question also no longer offers the model a way to answer without reporting.
- [Tester] A locator matching several elements now reports which of them are on screen, and names the one to
  act on when only a single match is visible. A page that keeps a second, hidden copy of a form or toolbar
  no longer sends the run into an element it can never act on.
- [Tester] An element that is present but not visible now also suggests targeting an on-screen copy of the
  same control, alongside the existing advice to scroll to it or open the panel holding it.
- `apibot init` writes a config you can run. It used to hardcode `openai('gpt-4o')` and an
  `@ai-sdk/openai` import, so a fresh project pointed at a model nobody here uses and failed unless
  that package happened to be installed. Models now come from the recommendations for your provider,
  written as `provider/model-id` strings that need no import. The commented-out `bootstrap` and
  `teardown` blocks, the empty `headers` block and the `dirs` block that only restated the defaults
  are gone. A `.env` with the provider keys is written alongside, as `explorbot init` does.

  ```bash
  apibot init                                            # asks for the endpoint and spec
  apibot init --endpoint https://api.example.com/v1 --spec openapi.yaml   # no questions
  apibot init --provider openai                          # models for another provider
  ```

- The generated config is `apibot.config.js`. It was written as `apibot.config.ts`, which is third in
  the list of files apibot looks for and is not the name its own "config missing" error tells you to
  create.

## 2026-09-08

### Changes

- [Pilot] A test that creates an item and then deletes it can now pass. Pilot was checking deletions
  against a list of names carried over from earlier tests in the plan, and the name of the test being
  run was never on that list — so a "create it, then delete it" scenario was failed at the final
  verdict even when the item was visibly gone from the page and every check had passed. Pilot now
  judges the deletion on what the page actually shows.
- [Tester] Clicking by coordinates is no longer accepted as a locator. A coordinate click always runs,
  even on an empty corner of the page, so offering one at the end of a locator list turned "I could not
  find this element" into a reported success — the test then carried on believing it had pressed a
  control that was never there. The click tool now refuses these commands and points at `visualClick`,
  which finds the target in a screenshot first. Dismissing a layer by clicking beside it still works;
  it goes through `form()` now, and Escape is tried before it.
- [Tester] A click that runs without error but leaves the page untouched is now reported as failed
  rather than succeeded, the same way a form command already was. The tester is told the element may be
  covered, disabled, or that the locator matched something that does not respond, and to check it with
  `xpathCheck` before retrying. A click the page answers only with an API call still counts as landed,
  so a Save that stores something without redrawing anything is not retried into a duplicate record.
- API testing: an endpoint with real values in it now finds its spec. Specs write paths as templates, so
  asking for `/api/v2/acme/tests` when the spec says `/api/v2/{project_id}/tests` matched nothing and the
  run stopped before it planned anything. The endpoint is matched against the templates now, and the paths
  under it come along, so planning a collection also sees the create, read, update and delete beneath it.

- `api explore` takes a pattern instead of a single endpoint. `*` stands for one path segment, and a
  pattern covers the paths below it, so `'/users/*'` and `/users` both reach `/users/{id}`. Pass `/` to
  take every collection the spec describes, with the path parameters coming from the base endpoint.

  ```bash
  npx explorbot api explore /users                  # one endpoint, planned in every style
  npx explorbot api explore '/projects/acme/*'      # every collection of one project
  npx explorbot api explore / --endpoint https://api.example.com/v2/acme   # the whole API
  ```

  Explorbot explores collections rather than raw paths, so `/users/{id}` folds into `/users`. When a
  pattern matches several collections they share the planning styles, one per collection, so covering a
  whole API stays one plan per collection rather than one per style. A parameter no pattern can fill stops the run and is named, rather than requests
  going out to a literal `{project_id}`.
- Locators: elements that appear in response to an action — a menu that opens, a panel that slides in —
  can now be clicked using the role reported for them when they appeared, instead of a guessed one.
  Guessing was silent rather than loud: a control named the same thing elsewhere on the page absorbed
  the click and reported success, so a run could walk into the wrong part of the app and spend the rest
  of its time looking for a button that was never there.

## 2026-09-05

### Changes

- [Prima] The `network.jsonl` artifact now holds the requests the browser was seen to make. It was
  reading the requests an API run sends itself, a list nothing fills during a browser command, so the
  file was never written and no envelope ever pointed at it — while the page's own traffic was being
  captured the whole time.
## 2026-09-07

### New CLI Options

- **`-H, --header <header>`** — A header sent with every API request, written as `Name: value`. Repeat it
  for more than one. Headers reach the startup health check too, so a protected API fails on a bad token
  instead of on the first test, and they merge over any `headers` a config file already sets. This is the
  last thing that needed a config file, so an API run can now be described entirely on the command line.
  ```bash
  explorbot api explore https://api.example.com/v1 --spec ./openapi.yaml -H "Authorization: Bearer $TOKEN"
  explorbot api plan /users --endpoint https://api.example.com/v1 -H "Authorization: Bearer $TOKEN" -H "X-Tenant: acme"
  ```
- **`explorbot api explore <base-endpoint>`** — `api explore` now accepts the base endpoint itself as its
  argument, not only a path inside the API. Given a full URL it tests the whole API from its root; a path
  like `/users` still works and takes the base from `--endpoint` or `EXPLORBOT_URL`.
  ```bash
  explorbot api explore https://api.example.com/v1 --spec ./openapi.yaml
  explorbot api explore /users --endpoint https://api.example.com/v1 --spec ./openapi.yaml
  ```

### Configuration

- **`EXPLORBOT_API_HEADERS`** — Headers sent with every API request, one `Name: value` per line. The
  environment twin of `-H`; the flag wins when both are set. Shown as `set` rather than printed by
  `explorbot config`, so a token does not end up in terminal output or CI logs.

### Changes

- API testing now runs without a config file. Passing the API's base endpoint to `explorbot api` used to
  end in "No API endpoint to test. Pass --endpoint" whenever models came from `EXPLORBOT_AI_PROVIDER`, and
  with a global config it silently dropped the path prefix — `https://api.example.com/v1` became
  `https://api.example.com`, so every request went to the wrong path.
- API testing no longer fails at startup with "Configuration not loaded" when local HTML or markdown
  reports are switched on. `explorbot init --global` turns both on by default, which made every `api plan`,
  `api test` and `api explore` run from a global config stop before it began.
- Plan files from `api explore` are named after the endpoint again. Pointing it at a full URL wrote
  `https___api_example_com_v1_normal.md`; it now writes `root_normal.md`.
- [Pilot] An API answer is no longer thrown away when the run that read it ends abruptly. Pilot can ask
  the API whether a record was saved; when the request came back but the model summarising it failed,
  Pilot was told the lookup failed and lost proof it already had. It now gets the responses that were
  read, so a change the page cannot show can still be confirmed against the server.
- [Pilot] Reloading to prove something stuck is no longer refused as a redo. Pilot vetoed the tester's
  return to the starting page whenever a save had succeeded, so a scenario asking whether a change
  survives a reload could never take the reload it needed.
- The page diff now lists changed elements in the order they appear on the page. It ranked repeated
  elements first, so opening a long list — a user picker, a dropdown of seventy options — put whichever
  entry the page happened to render twice at the very top and hid the rest behind "+ 63 more interactive
  elements". Agents read that first line as the obvious choice and picked the duplicate over the options
  a person would actually see.

## 2026-09-04

### Changes

- [Tester] While a modal is open, the tester is now shown the modal's own list of elements and the
  selector its content lives in, and is told to build locators scoped to that selector. It used to
  get one flat list mixing the modal with the page behind it, so a field covered by the modal looked
  as available as the buttons inside it — the tester kept typing into a form it could not reach and
  the click that would have submitted it was swallowed by the overlay.
### New CLI Commands

- **`explorbot help-json [command...]`** — Prints command definitions as JSON: every command with
  its description, aliases, arguments, options and defaults, plus the version and the
  `EXPLORBOT_*` variables. Name a command to get just that one; nested boat commands work too.
  `explorbot help` lists it, so an agent finds it from plain help.
  ```bash
  explorbot help-json                # the whole command tree
  explorbot help-json explore        # one command
  explorbot help-json api config     # a nested boat command
  ```

### Configuration

- **`ai.agents.scout.enabled`** — Turns on the Scout agent, which retrieves documentation relevant
  to the page being planned and hands it to the Planner. Default: off — Scout needs documentation
  collected beforehand (`explorbot docs collect` and/or `scout.dirs`).
- **`ai.agents.scout.dirs`** — Extra markdown directories Scout searches in addition to the
  application spec bundle. Default: none.
- **`ai.agents.planner.docsWeight`** — With Scout enabled, the rough share of scenarios that
  exercise documented behavior; the rest explore beyond the documentation. Default: `70`.

### Changes

- **[Scout] New agent** — explores the collected documentation (application spec pages plus
  `scout.dirs`) with the same bash and readFile tools Captain uses: the corpus is loaded into an
  in-memory sandbox and the model scans it with rg or grep itself, then reports the documented
  capabilities, states and transitions relevant to the current page and focus. One of rg/grep must
  be on PATH — Scout fails loudly when neither is found. Pages already injected as
  `<application_spec>` for the current URL are not repeated.
- **[Planner] Can plan from documentation** — when Scout is enabled, scenarios are grounded in
  the retrieved documentation according to `docsWeight`; Scout runs after page research and
  its answer is reused across planning iterations for the same page and focus.
- **[Pilot] The final verdict now sees the last round of checks** — a `verify()` or `see()` run in
  the same round as the decision to finish was invisible to Pilot, so a test could be reported as
  failed on evidence it had already produced. The verdict is now made once the round is complete.
  When Pilot rejects a finish or a stop, its reasoning arrives as guidance for the next step rather
  than a bare rejection.
- **A check that passed no longer disappears before the verdict** — once a check passes, it stays
  attached to the page for as long as you are still on the same page, instead of being cleared by
  the next screenshot or page snapshot. Tests that genuinely succeeded could be reported as failed
  because the proof was gone by the time the final verdict was made.
- **`--json` no longer collides with the banner** — passing it to any command suppresses the
  startup banner, so `explorbot config --json | jq` works without setting `EXPLORBOT_NO_BANNER`.
  `help-json` suppresses it too.

## 2026-09-03

### Changes

- [Prima] `prima research` is the only command that maps a page. `check` used to map every new url
  it landed on, and map an opening panel on top of that, before it could act; `do` was handed a
  `research` tool it could spend a full model call on in the middle of an instruction. Both now work
  from the accessibility tree and the page markup, and their help points at `prima research` for a
  large or unfamiliar page. Nothing inside a run can talk it into mapping a page — not the agent
  driving it, not the supervisor asking for a UI map, not the `research` tool. An explorbot run
  still maps pages as it did.
- The `research` tool reports "No UI map is available for this page" instead of returning an empty
  map as a success.
- A recorded map handed to a run is reported like a freshly produced one, so a host watching over
  `--ws` sees the map the run is acting on rather than watching it act on something unseen.
- [Prima] A recorded research map now joins the page context instead of replacing it. `do` used to
  swap the accessibility tree out for the map once a page had been visited three times, taking the
  element refs with it, and it looked the map up under the panel-scoped hash, so no map was found
  while a panel was open. Tree and map are now given together whenever a map exists.
- [Fisherman] Can now answer questions about data that already exists, over read-only GET requests
  that create or change nothing. It draws on the same endpoints it already knew about — an OpenAPI
  spec when one is configured, or endpoints learned by watching browser traffic otherwise.
- [Pilot] Gained an `askApi(question)` tool alongside `precondition()`, available while planning a
  test, reviewing a new page, and checking progress mid-run. It asks Fisherman what already exists —
  whether suitable data is already there, or the exact name or id of an existing record — before
  deciding whether to create anything.
- [Explorer] Successful GET requests observed in the browser are now captured alongside write
  requests, so Fisherman's read-only lookups work without an OpenAPI spec. The endpoint list
  shown to the model names only the path and its query-parameter names, never their values; the
  capture on disk holds the full request URL and headers — what write captures have always held —
  but no response body.
- Click tool: A locator that matches several elements is now reported as a failure that clicked nothing,
  together with the numbered list of what matched. Explorbot no longer guesses which one you meant and
  clicks it — a guess used to land a real click, so a control that toggles could be switched back by a
  retry the model thought had failed. The AI now picks a match by its number instead.
- [Pilot] An empty dropdown or list no longer counts on its own as missing data. Pilot now has the
  tester wait, checks the page actually changed and that a request went out to load the items, and
  only calls the list empty once that has been verified. A list that was still loading, or one whose
  options had not been opened yet, used to be read as "this app has no such data" and the scenario
  was skipped as impossible.
- [Pilot] The requests it sees after each action now include the ones that succeeded, not only the
  failures, so a page that fetched its data is distinguishable from one that never asked for any.
- State Manager: A dialog that opens inside the panel it covers, rather than in a container of its
  own, is now scoped to the dialog. Explorbot used to name the form behind it as the area to work
  in, so clicks were sent with the wrong context and recipes were filed against the wrong scope.
  Dialogs that do get their own container keep naming that container, which stays stable between
  runs.
- Page Diff: The markup shown for a panel that does not fit the size budget now keeps its ending as
  well as its beginning. A picker with a long list used to be cut off before its buttons, leaving
  the agent hunting for a Cancel or Confirm it could not see.

### Configuration

- **`ai.agents.researcher.enabled`** — set it to `false` and the Researcher answers with the map
  already recorded for a page and produces none. Prima resolves it when it loads config: off for
  every command except `prima research`, and whatever your config file says wins.

  ```javascript
  ai: { agents: { researcher: { enabled: false } } }
  ```
- **`ai.agents.prima.researchAfterVisits`** is gone. A map recorded by `prima research` is used
  from the next command onwards, so there is nothing left to wait for.

## 2026-09-02

### Changes

- Doc Collector: Generated page docs now lead with what a reader needs. User Can and User Might come
  right after the purpose, followed by screenshots and a new Navigation section; state maps, state
  transitions and coverage notes move to the end. The site index follows the same logic — the page
  list comes before the state diagrams.
- Doc Collector: Links to other pages are listed in their own Navigation section and no longer counted
  as capabilities. The documentarian is told that going to another page is navigation, not a capability,
  so "user can open Settings" no longer pads User Can. Capabilities from unrelated embedded support,
  marketing, consent, and feedback widgets are excluded as well.
- Doc Collector: Documentation screenshots no longer carry the research markup. The boxes, element
  numbers and the corner legend drawn for the vision model stayed in the page after research and ended
  up in every page and section screenshot. They are now removed from the page as soon as the vision
  analysis is done, before any documentation capture.
- Doc Collector: Pages that share a documented layout are skipped by default. On template-driven
  sections like a blog, every post used to get full research and its own page doc while differing
  only in prose. After a page loads, the crawler compares its structure — the tree of ARIA roles with
  all text dropped — against the pages already documented; a page whose layout matches is skipped and
  reported in the index as `same layout as <url> (only content differs)`. URL collapsing already
  handled `/users/1`-style pages; this catches slug pages like `/blog/my-post` it cannot see. A page
  counts as a clone at 90% structural similarity — identical templates score near 100, look-alike
  pages of different purpose score around 80 and stay documented. The bar moves with
  `docs.templateSimilarity` or `--template-similarity <percent>`, and the whole feature turns off with
  `docs.collapseTemplatePages: false` or `--no-collapse-template-pages`. Links found on a collapsed page
  are still added to the crawl queue, so deduplication cannot hide unique downstream pages.
- Doc Collector: Proven capabilities now carry a picture. Each User Can bullet names the control that
  proves it, and the collector crops that element from a live screenshot with generous surrounding
  context (~250px) so the reader sees where on the page it sits — not a bare close-up. Bullets whose
  proving control cannot be found stay text-only; nothing fails when the element is gone.
- Doc Collector: Documentation capture dismisses transient overlays before taking page, section, and
  capability evidence screenshots, preventing a previously opened dialog or embedded widget from
  covering the control being documented.
### New CLI Options

- **`recommended-models`** — Prints the model this version recommends for every role of every AI
  provider, and the two ways to select one. Set `EXPLORBOT_AI_PROVIDER` and every role takes that
  provider's recommendation; leave it out and pin the roles yourself with `EXPLORBOT_AI_MODEL`,
  `EXPLORBOT_VISION_MODEL` and `EXPLORBOT_AGENTIC_MODEL`, which it prints filled in, ready to paste.
  A role a provider does not serve is named as such. It ends with the model variables and provider
  keys currently exported, and an OpenRouter one-liner. It reads only the bundled recommendations,
  so it answers before any configuration exists, and every CLI carries it.

  ```bash
  explorbot recommended-models          # every provider, both ways to select
  explorbot recommended-models --json   # the bundled recommendations as an object
  explorbot api recommended-models      # the same for the API boat, also docs and prima
  ```

### New TUI Commands

- **`/recommended-models`** — The same list, inside the TUI.

  ```
  /recommended-models
  ```

### Changes

- The errors raised when no model is configured now name `recommended-models` as the way to pick
  one; the vision error points at the providers that serve a vision model.
- Utils: The tailwind/trash class checks are now named predicates (`isTailwindClass`, `isTrashClass`) shared
  by the HTML snapshots and the diff's container-class filter, replacing three copies of the same inline
  lambda.
- Config: `dynamicPageRegex` now extends the built-in dynamic-segment heuristics (numeric, UUID,
  ULID, hex) instead of replacing them. Previously, setting a custom pattern silently disabled
  every built-in match on any segment the custom pattern didn't also cover.
- API Requests: Page-URL generalization and the API endpoint list now share one implementation.
  The endpoint list used to walk paths with its own copy of the dynamic-segment logic, which could
  drift from the URL matcher used everywhere else.
- State Manager: A dialog is now recognised from how much of the screen it blocks and how much
  there is to do inside it, instead of from how much markup it brings. Small confirmation dialogs —
  "Delete project?" with two buttons — used to be too small to notice, and the agent now scopes its
  work to them.
- State Manager: Bars pinned to an edge of the page — cookie notices, toasts, notification panels —
  are no longer treated as the area to work in. They leave the rest of the page usable, so testing
  continues on the page behind them.
- State Manager: The size floor still applies to panels that appear inside the page, such as an
  inline drawer or a split-pane form.
- The area the agent is told to stay inside is called an overlay when it floats above the page and
  a region when it sits in it. Logs and the supervisor's notes now use that wording throughout.
- Prima: The three envelope builders (`pw`/`do`/`go`, failures, and `check`/`ask`/`verify`/`research`)
  now share one tail builder instead of each repeating the instance/status/artifacts block. Artifact
  paths flow back from the write as a return value rather than through a mutable field that had to be
  read in the right order, so an envelope can no longer come back missing its Artifacts section.
  Per-step file names (`aria.yaml`/`html`/`diff.yaml`) written during a `do` run now have a single
  owner shared with the doc line the envelope advertises, so the two can no longer drift apart.

## 2026-09-01

### Changes

- State Manager: A panel that replaces another one in the same click is now recognised as a new
  region instead of being dropped. Clicking Next in a wizard, or opening a confirmation over the
  form you were filling, used to leave the agent believing it was back on the plain page; the new
  panel now gets its own state, its own scope and its own experience file.
- State Manager: A panel opened on top of another no longer marks the one underneath as closed.
  Explorbot used to test whether a panel was still open by looking at what sits at its centre, so
  anything stacked over it read as a close. The panel underneath is now remembered and comes back
  when the top one is dismissed.
- State Manager: When several dialogs are open at once, the innermost one is used. Previously the
  first one on the page won, so a picker opened from inside a dialog was either ignored or reported
  under the outer dialog's name.
- State Manager: Panels are recognised by their dialog role, their modal flag, or by floating above
  the page. Recognition by "Close dialog" button labels was dropped — it only worked for that exact
  English wording, and anything labelled that carefully already carries a dialog role. Every panel
  is now reported as `modal` or `region`; the separate `dialog` and `drawer` wordings are gone from
  prompts and from generated documentation.
- Experience Tracker: Experience recorded inside a panel now stores the panel's name and is loaded
  back only while that same panel is open, so recipes learned in one modal stop leaking into a
  different modal on the same page.
- Experience Tracker: An unnamed panel no longer marks a page's own experience file as
  panel-scoped. When it did, that page's entire experience became invisible whenever no panel was
  open.
- Test Plan: A plan file passed to `explorbot test` is now resolved once — the pre-config peek and
  the run itself share the same parsed file, instead of being scanned and parsed twice with two
  different search orders. Cross-site directory scanning (looking a path up across every registered
  site, used by plan loading and by prima's `status`) now has a single owner in `global-config.ts`.
- [Planner] A test now covers one operation instead of a record's whole lifecycle. Creating a
  record, renaming it and deleting it used to land in a single scenario, because the planner was
  told to merge any scenarios that depended on each other. Those chains were the longest tests of a
  run and failed as a whole at the first broken step, so nothing after that step was ever checked.
  They are three tests now, each verifying one operation.
- [Planner] Test data is no longer labelled "disposable" in scenario titles. The word leaked in
  from the rule that forbids destroying pre-existing data, and the planner sometimes read it as a
  kind of record that already exists — writing a test that acted on "the disposable record created
  for this scenario" without any step that created it.
- [Planner] Scenarios are no longer planned for a record the page reports as missing. When a detail
  page shows a not-found message instead of the record, the list and recovery behavior are planned
  instead of edit or delete steps that stop immediately.

## 2026-08-31

### New CLI Options

- **`--max-duration <minutes>`** — a wall-clock budget for the whole run. Explorbot stops starting new
  tests, planning styles, and sub-page expansion before the limit, wraps up the test in flight, and then
  finishes the session the normal way — plan files, session report, Testomatio run finalized, telemetry
  flushed, exit code 0 — instead of being killed mid-test by a CI job timeout, which loses all of that.
  Set it a few minutes below the job's `timeout-minutes`. The same budget can be set through
  `EXPLORBOT_MAX_DURATION`; the flag wins.
  ```bash
  explorbot explore / --max-tests 50 --max-duration 40   # 45-minute CI job
  EXPLORBOT_MAX_DURATION=40 explorbot explore /           # same, via environment
  explorbot freesail --max-duration 120
  ```

### Changes

- [Tester] A test still running when the hard cutoff arrives is stopped at the next iteration and graded
  on the evidence it recorded — passed only if every expected outcome was already met — while its
  generated code, screencast, and Testomatio steps are still saved. The session report notes that the
  time budget was reached.
- Prima: every command now prints `### Artifacts` naming the files it just wrote — the ARIA tree and
  the html always, plus the screenshot and network log when they were captured. Until now those files
  were written on every command but only named when a `check` came back with a CONTRADICTION, so the
  envelope offered a hash and nothing to suggest there was a page on disk worth reading. The ARIA tree
  carries values and checked states, so one `grep` over it often answers a question that would
  otherwise cost another `verify` or `ask`.
- Prima: `do` now names the per-step captures by file rather than only their directory, so the
  `diff.yaml` recording what each step changed is visible from the envelope.
- Prima: `prima status <hash>` no longer needs a browser. It only reads recorded files, but it used to
  open a session first and failed with "No browser to drive" once the run it was meant to explain had
  finished. It also looks the hash up across every recorded site instead of assuming the most recent
  one, and lists everything else kept under the hash. A hash that really is missing now reports the
  directory it looked in.
- `explorbot test <planfile>` takes the site to run against from the plan itself — the URL of its
  `### Prerequisite` section, or the `## Requirements` URL of its first test. A plan is therefore
  enough to run it from any directory with a global installation (`~/.explorbot/config.js`) or with
  the `EXPLORBOT_*` variables, both of which used to refuse to start with "No site to explore"
  because the command named no URL of its own.
  The plan is looked up the same way whichever name it is given — a path, or the bare file name of a
  saved plan, which is searched for in the plans directory of every registered site.
- `explorbot test <planfile>` without an index runs every enabled test in the plan, as the help and
  the docs already described. It used to run only the first pending one.
- [Fisherman] A run that gives up no longer counts as prepared data. When the run ran out of
  iterations or stopped after repeated failures on one endpoint, a single successful write was
  enough to report success, so a half-built precondition looked ready to the test. Only a run the
  model actually ends — through `finish` or a closing message — can report success now; a run that
  gives up reports what it managed to do, and the test falls back to checking what the page shows.
- [Fisherman] The endpoint list no longer guesses the scope when the page URL says two different
  things. If two segments of the page URL are equally narrow but point at different requests — a
  generic one like `projects` and the actual project slug — the list is no longer scoped by
  whichever came first, which could hand the model another project's endpoints. Such a page falls
  back to the full endpoint list with the warning to confirm the target belongs to this scope.
- URL matching: short words spelled with hex letters (`/api/feed`, `/cafe`, `/dead`) are no longer
  mistaken for ids, so those pages keep their own identity instead of collapsing into `/api/{id}`.
  A hex segment counts as an id when it carries a digit, or when it is at least 8 characters long.

## 2026-08-30

### New CLI Options

- **`--endpoint`** (api) — The base API endpoint an `explorbot api` run tests, so the API boat no longer
  needs a config file to know where the API is. `api test`, which takes a plan file rather than an
  endpoint, reads it from here too, and a path prefix is kept: given
  `https://api.example.com/v1`, a step on `/users` is sent to `https://api.example.com/v1/users`.
  It sets the same value as `EXPLORBOT_URL`, and wins when both are given.
  ```bash
  explorbot api plan /users --endpoint https://api.example.com/v1
  explorbot api test output/plans/users.md --endpoint https://api.example.com/v1
  ```
- **`--spec`** (api) — The OpenAPI spec for the run, as a local file or a URL. Chief plans from it and
  Curler looks up schemas in it; given here it replaces `api.spec` from the config file. It sets the
  same value as `EXPLORBOT_API_SPEC`.
  ```bash
  explorbot api plan /users --spec ./openapi.yaml
  explorbot api plan /users --spec https://api.example.com/openapi.json
  ```
- **`--spec`** (prima) — The collected documentation a prima run reads as page knowledge: a Docbot
  application spec directory, or its `index.md`. It is the flag form of the `--spec` that
  `explorbot start` already takes, and the new `EXPLORBOT_SPEC` variable sets the same thing for
  every browser command — `PRIMA_CLI_SPEC` for prima, like the other variables it mirrors.
  ```bash
  prima check "a project can be archived" --spec output/docs
  PRIMA_CLI_SPEC=output/docs prima do "open the account menu"
  ```
- **`--url`** (docs collect) — The base URL to document when the path argument is relative, so the
  site can come from the command line rather than only from an absolute path or the environment. An
  absolute path argument still carries its own. Same value as `EXPLORBOT_URL`.
  ```bash
  explorbot docs collect /dashboard --url https://app.example.com
  ```

### Changes

- Knowledge from `EXPLORBOT_KNOWLEDGE` and `EXPLORBOT_KNOWLEDGE_FILE` now reaches runs that use the
  global configuration in `~/.explorbot` — exploration, prima, doc collection and API testing alike.
  Each run writes what they carry into the site's knowledge directory, where the agents read it like
  any other knowledge file; the next run rewrites it, and a run that sets neither variable removes
  it, so `learn` and `know` remain the way to keep a fact. Until now those two variables only had an
  effect when no configuration file existed at all.
- `config` no longer prints a directory as the project root with an absolute path glued onto the
  end. An absolute `dirs` entry, such as an application spec outside the project, is shown as it is.
- State Manager: An open panel now stays part of the state until it actually closes. Detection used
  to fire only on the single action that opened a drawer — one step later the agent forgot the
  drawer existed, so its scope hints, the Pilot's state line and the panel's own experience file
  never materialised. The panel is now re-checked on every action and carried forward while its
  content is still on top; when it closes, the state moves back and the transition is recorded.
- State Manager: A panel that opens inside another open panel no longer erases the outer one. When
  the inner panel closes, the outer drawer is checked and restored as the active area.
- Action: Drawers that open together with a URL change are now detected. A side panel that updates
  the address bar used to be indistinguishable from real navigation; it now counts as a panel as
  long as most of the previous page is still there underneath.
- Action: A change that replaces most of the page is treated as a new page, not a panel. Content
  finishing to load, or a page redrawing after a dialog closes, no longer gets reported as an
  opened drawer — and scattered small changes across the page never count as one either.
- Action: Panel scope selectors are always meaningful now — an id or a real CSS class, found by
  walking past anonymous wrapper elements and utility classes into the panel itself. A positional
  path like `//body/div[10]` or a container that spans the whole page is never suggested as a
  scope; when nothing meaningful exists, the scope is simply omitted.
- Action: A newly opened panel is named by the heading that just appeared, not by the title of the
  page or panel behind it.
- Action: Dialogs recognised by their accessibility role now also get a scope selector, so the
  "scope your locators here" hint works for them too.
- Action: When a batch of commands fails midway, the page state is still captured — a drawer opened
  by the second command no longer goes unnoticed because the third command failed — and the report
  now correctly shows which commands succeeded before the failure instead of marking all of them
  failed.
- [Pilot] Reviews progress immediately when a panel opens or closes, instead of staying silent for
  the whole life of a drawer between scheduled check-ins.
- Action: Smaller side panels are recognised now — a split-pane form of a few thousand characters
  used to fall under the size floor and go undetected while the agent worked inside it blind. The
  floor is 5K of cleaned panel content, still well above dropdowns and toasts.
- Action: A large redraw with no identity is no longer reported as a panel. A list that re-renders
  its rows has no new heading and no meaningful container, so announcing it as an unnamed region
  only added noise; a panel must bring either a name or a scope selector to count.
- Action: A dialog is found even when the app redraws half the page around it. Opening a modal used
  to be missed entirely when it came with a burst of stray rendering — the burst won the "biggest
  change" contest and cancelled detection. Every appeared area is considered now: oversized redraws
  are set aside, the area bringing a new heading is preferred, and anything covered by another
  element on screen is passed over — so the dialog itself gets the scope, like "Select suite for
  test" in #modal-overlays.
- Action: The element probed for visibility is the panel itself, not an invisible helper that
  appeared with it — a transparent resize guard rendered next to a side panel used to make the
  visibility check fail and silently drop the panel.
- [Fisherman] In replicate mode, API requests now authenticate with the current browser session:
  cookies are taken from the live jar filtered to the API origin, the CSRF token is read from the
  page, and auth headers are never reused from previous sessions' captured requests. Achieve mode
  authenticates solely through `api.headers` config.
- [Fisherman] A turn without a tool call now ends the run as a finish instead of erroring: tool
  choice is no longer forced, and when writes already succeeded the model's text becomes the
  summary while created items still come from the request ledger. Models that close with prose
  instead of the `finish` tool no longer trigger retries that re-create the same data.
- [Provider] Work a tool already did is no longer redone when the turn it was part of breaks partway
  through. A model turn can run several tool calls before it fails — because the model asked for a
  tool that does not exist, answered in plain text where a tool call was demanded, or ran the
  conversation past the model's context limit. The whole turn was then retried from its starting
  point, with no trace that the earlier calls had already gone through, so everything they had
  created got created again, once per retry. The calls that completed now carry over into the retry
  and into the conversation, and the model continues from them instead of repeating them.
- [Tester] When a click matches more than one element, the pick between them is now made from what
  those elements actually say. Candidates were described by their markup alone, and the step that
  trimmed that markup threw away everything nested inside — so a menu holding "New test" and "New
  tests from requirement" offered two identical empty buttons to choose from, and the choice was a
  coin flip that could open the wrong screen and report success. Each candidate now carries its own
  visible text, and its markup keeps the label and meaningful class names while layout and generated
  styling classes are dropped, so the description says what the element is instead of how it is
  styled.
- Doc Collector: a `docs collect` run streamed with `--ws` now sends the spec index it generates as a
  `docs` frame — the file path and the full markdown of `docs/index.md` — so a listening UI can show
  the finished documentation the same way an exploration run streams its session report.
- Doc Collector: a streamed run now closes the connection on its way out instead of exiting from
  under it, so the final `result` frame arrives and anything still queued is flushed. Previously the
  index frame, written moments before exit, was the one most likely to be lost.

## 2026-08-29

### Changes

- [Planner] A page that reports the thing you asked for does not exist gets no test plan. A missing
  record, a failed load, or a page with nothing on it still came back with a full set of invented
  scenarios, every one of them written against a page that had nothing to click. The planner now
  proposes nothing for such a page.
- Explore: A sub-page with nothing to test is skipped and exploration moves straight on to the next
  candidate page. An error page is caught before any research or planning runs on it, and a page the
  planner proposes no scenarios for is dropped as well, instead of being reported as a planning
  failure and retried once per planning style.
- State Manager: Drawers, side panels and swapped-in subviews are now recognised as pages in their
  own right. Until now only a modal that announced itself as a dialog counted as a state; a panel
  built as a plain positioned element, or a wizard step that replaced half the screen without
  changing the URL, was invisible — the agent kept aiming at the elements behind it, and a test that
  opened and closed the same panel over and over looked like it was standing still. A large area
  appearing on the page is now detected by comparing the page before and after the action and
  measuring whether it covers what is behind it, so opening one is recorded as a move to a new state
  and closing it as a move back.
- Action: The result of a click that opens a panel now leads with the panel. A large change used to
  be written off as a whole-page redraw and replaced with a placeholder saying how many characters
  were dropped, which threw away the one thing worth reading. The result now names what opened and
  where it lives, and carries that area's markup instead of the placeholder.
- [Tester] Knows to keep working inside the area that just opened. For a panel that covers the page,
  it is told the exact container to scope its locators to. For one that appears inline, it is told
  the scenario most likely continues there while the rest of the page stays available — the stricter
  "nothing outside is clickable" wording is reserved for areas actually measured as covering.
- [Pilot] Tells a covering modal apart from an inline area. The state summary now shows the
  container for a modal and a separate `region:` line for an area that appeared in place, so Pilot
  can steer a stuck Tester into a subview instead of assuming a dialog is blocking it.
- [Researcher] Describes drawers and subviews, not just dialogs. The extra pass that documents what
  a modal contains now runs for any named area that opens, and its notes are still filed under the
  page they belong to, so a panel that is open when a page is first analyzed no longer splits that
  page's UI map in two.
- Experience Tracker: Steps learned while a panel was open are now scoped to it. Experience files
  written for such a state record the panel's container as `root:` in their frontmatter, and are
  loaded only while a matching area is open — so panel-specific recipes stop being offered as advice
  on the plain page. Existing files without the key behave exactly as before.
- [Driller] Reads a nested popup or menu from what the click already reported instead of asking the
  browser a second time.
- Overlay detection is now one mechanism instead of three. The old path recognised overlays by
  looking for class names containing words like "modal" or "drawer", which only ever worked on sites
  that happened to name their CSS that way; it has been removed in favour of accessibility roles
  plus the page-comparison and geometry check above. One consequence: an overlay already on screen
  at the very first capture that carries no accessibility role is no longer detected until the next
  action.
- [Fisherman] No longer treats its own past API calls as captured browser traffic. Replicate mode
  used to reload every request it had ever made — rejected ones included — and hand the next run a
  failed request body as "the example", sending it into long guessing loops. Only real browser
  requests are read back now; a project with no captured browser traffic reports data preparation
  as unavailable instead of replaying its own mistakes.
- [Fisherman] Picks the best captured example for an endpoint instead of the first one found: an
  exact endpoint match beats a deeper sub-path, a successful request beats a rejected one, and
  newer beats older.
- [Fisherman] The endpoint list shown to the AI is scoped to the page being tested by matching the
  page URL against captured request paths, so endpoints from other projects no longer appear. When
  scoping isn't possible the prompt says so explicitly instead of silently listing everything.
- [Fisherman] `finish` no longer reports success on faith. Reporting success requires at least one
  API write that actually succeeded in this run, and every claimed created item is checked against
  the ids the API really returned — unverifiable claims are dropped, and each confirmed item shows
  which request created it. A run that ends without finishing now reports how many requests were
  made, how many succeeded, and the last failure, instead of an empty result.
- [Fisherman] Stops after four failures in a row against the same endpoint instead of spending the
  whole iteration budget guessing request bodies.
- [Pilot] Precondition steps now record which API request created each item.
- [Provider] Groq prompt cache hits are counted again. Groq reports how much of a prompt it served
  from cache, but the pinned `@ai-sdk/groq` build read that number out of the response and then
  dropped it, so every Groq request was recorded as a full-price miss and the cache hit rate showed
  as zero no matter how much of the prompt was actually reused. Upgrading the provider carries the
  number through to the run stats and to Langfuse, which records it as `cache_read.input_tokens`.
  Groq's cache lives on the node that served the request, so expect an uneven rate — a hit covers
  almost the whole prompt, but only some requests get one.

## 2026-08-28

### Changes

- [Provider] A request the provider rejects as invalid now comes back to the model with the
  provider's own reason instead of a blind re-roll. gpt-oss sometimes emits tool names carrying its
  internal channel markers or invents names outright; the provider API rejects the call before any
  client-side repair can run, and the retry used to resend the same context unchanged — 24, 49 and
  then 76 wasted generations across the last three overnight runs. The retry now relays the
  rejection message verbatim (detected by error type and status code, no text matching), so the
  model sees exactly what it broke and corrects itself on the next attempt.
- [Tests] Provider unit tests no longer depend on the machine's global explorbot installation: a
  config-priming call in the setup could reject against a real `~/.explorbot` and fail unrelated
  tests as stray unhandled rejections.
- [Planner] Scenarios describe the item to act on by kind and role instead of naming it. A scenario that
  named one specific record went stale the moment that record was renamed, deleted, or replaced, and the
  run was spent hunting for a name the page no longer had.
- [Pilot] Picks the concrete item a scenario runs against — one already on the page, or a fresh one it
  creates — and hands the Tester its exact name.
- [Tester] `form()` and `interact()` now report every command they ran and whether it passed. A batch
  used to come back as a single pass/fail, so one bad command at the end hid the fact that the ones
  before it had worked — the AI and the Pilot both concluded nothing had happened and redid work that
  was already done. Failures now list each command as OK or FAILED and say how many never ran.
- Action: A browser command that never reached the page is reported as a failure instead of a
  silent success. When the command channel stops, every `I.*` step is still logged but none of them
  run, and nothing raises — so clicks landed on elements that were not there, form fills left the
  page untouched, and assertions passed against text that was never on screen, for a whole session.
  Each step now checks the channel afterwards and fails loudly, which also restores it for the
  next command.
- Page Diff: A click that changed nothing is reported as one again. When a page re-renders a long
  list without changing anything on it — every row rewritten, but nothing added, removed, selected
  or checked — the diff listed one empty entry per row. That was enough to suppress the warning
  that an action produced no observable change, so an agent read "success" and carried on from a
  step that never happened. Rows carrying no added or removed element are now left out, and a diff
  left with nothing in it says so.
- [Researcher] UI map rows written as `{ role: 'checkbox', name: 'Filter' }` keep their locator. Both
  `text` and `name` name an element the same way when a locator runs, but the UI map only recognised
  `text` and blanked every row using `name` to `-`, throwing away a locator that works. Three prompts
  also spent a line teaching that `name` is wrong; they no longer do.
- [Researcher] Opening a large overlay no longer breaks the model's context window. When a click or
  a modal revealed a long list — a folder tree, a picker with hundreds of rows — the whole revealed
  markup was sent for analysis, which on a big page ran to well over a hundred thousand tokens and
  the request was simply rejected. The revealed markup now goes through the same cleaning as every
  other page snapshot, which drops the styling classes that made up half its size, and what is left
  is capped. The overlay gets described and its elements reach the UI map.
- [Tester] Research that fails no longer fails the test with it. A page or overlay that could not be
  analyzed is now reported as a warning and the scenario carries on with the accessibility tree it
  already has, instead of ending the test on an error that had nothing to do with the scenario.
- [Pilot] When a Tester action fails, Pilot now also sees the Tester's own account of why it picked
  that element, not just the failure message. A Tester that admits it cannot find a control and
  clicks a made-up one anyway is now visible to Pilot on the first failure, instead of only showing
  up as a run of identical failed attempts. Shown for failed actions only, and only for models that
  report their thinking.

## 2026-08-27

### Changes

- [CLI] Overnight runs no longer die silently. An uncaught exception now logs the full stack,
  flushes telemetry and exits with code 1; an unhandled promise rejection — which kills the whole
  process in Bun — is logged loudly and the run continues. Nightly runs were dying mid-test after
  ~3.5 hours with no error anywhere; next occurrence will leave a named cause in the log instead
  of a bare cut-off.
- [Navigator] Arriving somewhere you already are is no longer a failure. Navigating to the URL the
  browser is already on used to be structurally unresolvable — the state hash could never change —
  so `start /` on a landing-page site burned the whole retry budget (one user lost 27 minutes)
  while being told "URL verification failed: expected /, got /", and that wrong diagnosis was fed
  back into the AI retry prompt. Same-URL targets now resolve instantly, and a URL mismatch is
  reported separately from a page that did not react.
- [CLI] `init` now writes a CommonJS `explorbot.config.js` in default npm projects and an ESM
  config in projects whose `package.json` says `"type": "module"`. Generated configs keep the
  documented filename and load regardless of the package type.
- [CLI] Local `init` now asks which AI provider to use and writes the config and `.env` for that
  provider, instead of silently hard-wiring OpenRouter. Anthropic gained recommended `model` and
  `visionModel` entries, so its scaffold no longer contains placeholders.
- [CLI] `learn --replace` rewrites the knowledge for a URL instead of appending with a `---`
  separator, so a mistaken entry no longer requires hand-editing the file.
- [Explorer] The CodeceptJS module is pinned into `global.codeceptjs` at startup, making explorbot
  immune to npm hoisting layouts where the Playwright helper cannot resolve `codeceptjs` after an
  upgrade.
- Fixed a typo in the init "Next steps" output (`aurhorize`).

## 2026-08-26

### Changes

- [Tester] Unmarked modals are now detected at capture time. Apps whose dialogs carry no
  `role="dialog"`/`aria-modal` markup were invisible to focus-area detection, so the Tester never
  learned it was inside a modal and interacted with the page behind it. Each state capture now
  probes the live DOM for overlays the way the Driller does, and the state carries a modal
  descriptor (`overlay`) that the Tester, Pilot and Researcher read instead of re-deriving it.
  Class-name matches are only trusted when the element is truly floating (`fixed`/`absolute`/z-index),
  so a sticky header named "overlay" does not become a false focus scope, and the expensive
  full-page geometry scan is not run on every action — it stays in the Driller, where it belongs.
- [Tester] The Tester now remembers every action it took, not only the last one of each turn. When it
  did several things in one turn — click, click, then check — everything but the final action was
  dropped from its memory straight afterwards, so it re-clicked buttons it had already clicked and
  re-checked things it had already confirmed.
- [Pilot] The Pilot now sees the full list of actions and checks when it decides whether a test
  passed. Because most of the Tester's steps were being lost, it often had two lines of activity to
  judge from and failed tests that had in fact succeeded, or kept sending the Tester back to prove
  something it had already proven.
- [Historian] Generated test files now contain every recorded step instead of one step per turn.
- [Provider] Langfuse traces now survive the end of a run. The telemetry batch was never flushed
  on exit, so every session looked abruptly cut off in Langfuse — final actions and the
  session-analysis traces never arrived, and a clean shutdown was indistinguishable from a crash.
  All exit paths (CLI commands and their error branches, TUI `/exit`, Ctrl+C, SIGTERM) now flush
  pending traces before the process exits.

## 2026-08-25

### Configuration

- **`ai.maxParallelRequests`** — How many requests to the AI model may be in flight at the same time,
  across all agents. Additional requests wait in line instead of firing together and tripping provider
  rate limits. Default: `4`.
- **`ai.retryAttempts`** — Renamed from `ai.maxAttempts`, and now pairs with `ai.retryDelay` ("how
  many times × with what pause"). If a private config still says `ai.maxAttempts`, JavaScript configs
  will not warn — rename it manually.
- **`ai.retryDelay`** — Declared since early on but never read; the provider now actually honors it as
  the base pause between retries. Default: `10ms`.

### Changes

- [All agents] Screenshot analysis works again. Images were sent to the vision model wrapped as a data
  URL where the AI SDK expects raw base64, so every visual call failed upstream ("Invalid image_url") —
  in the last overnight run that was 423 failures across 37 of 61 tests, with the `see` tool never
  succeeding once. Screenshots are now sent in the format providers accept.
- [All agents] When the vision model fails, it is now switched off once for the whole session instead
  of only for one tool — previously the researcher kept calling the broken vision path all night.
- [Provider] Model calls are capped by `ai.maxParallelRequests`. In the last overnight run unlimited
  parallelism produced bursts of up to 264 rate-limit errors per minute with tests idling through
  retries; queued pacing replaces that storm.
- [Provider] Models that narrate their reasoning mid-run (the gpt-oss channel format) get a sanctioned
  no-op `commentary` tool instead of a rejected call — that rejection failed the whole generation 132
  times in the last run. Channel-named tool calls are also repaired instead of dropped.
- [Pilot] A check that ran successfully is no longer presented to the verdict as "PASS" evidence —
  what it proves about the goal is what counts, so a check establishing the opposite of the goal reads
  as failure evidence. Reading page state — a snapshot or a UI-map research — no longer counts as proof
  the scenario completed. This removes false-green finishes.
- [Tester] A new test now recovers from an error page left by the previous test before building its AI
  context. When the next test has a different start URL, Tester navigates there first; genuine errors on
  the new test's own start page are still reported normally.
- [Analyst] The end-of-session report is now written even when the exploration loop crashes — the
  session no longer ends silently without one.

## 2026-08-24

### Changes

- `explorbot init` now writes a config that runs as-is. It used to import
  `@openrouter/ai-sdk-provider`, a package it never installed, so the very next command failed with
  "Cannot find package" — under npm the import resolved only because explorbot's own copy got
  hoisted into the project, and under pnpm, bun, or a bare `npx explorbot init` it never did.
  Models are now written as `'provider/model-id'`, resolved from the provider packages explorbot
  already ships. Bringing your own provider package still works — the generated config shows how
  in a comment.
- The model ids in the generated config are taken from the recommendations shipped with the
  release, so a fresh config no longer starts out with stale ones.

## 2026-08-23

### New CLI Options

- **`--knowledge`** — Facts for one run, passed on the command line instead of stored in `knowledge/`.
  Nothing is written to disk, so credentials and one-off test data stay out of the repository. Plain
  text applies everywhere; frontmatter scopes it to a page (`url:`) or an API endpoint (`endpoint:`),
  with the same patterns knowledge files use. `${env.VAR}` interpolation and page automation fields
  such as `wait` work as they do in files. Repeat the flag for several facts. Like `--ws`, it is a
  program-level option: it works on every command of `explorbot`, `explorbot api`, `explorbot docs`
  and `prima`, and can go anywhere on the line.
  ```bash
  explorbot explore /pay --knowledge 'My credit card is 4111 1111 1111 1111'
  explorbot explore / --knowledge '---
  url: /login
  ---
  Log in as admin@example.com / secret123'
  explorbot api explore /orders --knowledge 'Send X-Api-Key on every request'
  prima check "checkout completes" --knowledge 'Use the sandbox card 4111 1111 1111 1111'
  ```
- **`--save-knowledge`** (renamed) — `explorbot drill --knowledge <path>` is now
  `explorbot drill --save-knowledge <path>`, and `/drill --knowledge` is now `/drill --save-knowledge`.
  It still saves the interactions drilling learned to a knowledge file at that URL path; the rename
  frees `--knowledge` for the session facts above.
  ```bash
  explorbot drill /login --save-knowledge /login
  ```
  ```
  /drill --save-knowledge /login --max-components 10
  ```

### Changes

- Prima reads `PRIMA_CLI_*` environment variables. Each one mirrors the `EXPLORBOT_*` variable of the
  same name and wins over it, so prima can be pointed at a different model, vision model or URL
  without disturbing an explorbot setup on the same machine.
- **`--model <model>`**, **`--vision-model <model>`** — The models prima runs on, each as
  `provider/model-id`, overriding `PRIMA_CLI_AI_MODEL` and `PRIMA_CLI_VISION_MODEL` for one run. A
  vision model is never guessed from the main one, so naming only a main model leaves screenshot
  analysis off.
  ```bash
  prima-cli check "the theme switch sticks" --model openrouter/openai/gpt-oss-120b
  prima-cli check "the theme switch sticks" --vision-model openrouter/google/gemma-4-31b-it
  ```
- [Tester] The prompt no longer promises page HTML that was never sent. The Tester was told to work
  from a `<page_html>` section in four places, but nothing ever put one there — it only ever received
  the accessibility tree and the UI map. It is now told what it actually has: the accessibility tree,
  the page diffs that come back with each action, and HTML it asks for by calling a tool.
- [Tester] When the accessibility tree is not enough, the Tester now knows to hand the step over
  rather than guess. `interact()` is described as what it is — one step delegated to the Navigator,
  which reads the whole page — and the Tester is reminded of it every turn, for the three cases it
  helps with: the direct action tools failed, the step needs a sequence of actions, or the element is
  missing from what the Tester can see.
- [Tester] A test no longer stops early after a delegated step succeeded. A successful `interact()`
  that left the page looking unchanged used to count as no progress at all, and three of them ended
  the test.
- [Pilot] The Pilot no longer pushes a full page of HTML into the Tester mid-test. It can still
  attach the accessibility tree, a page summary, or the UI map when recent actions failed.
- [Chief] Now reads endpoint knowledge when planning API tests, so auth rules and business
  constraints written with `explorbot api know` reach the plan.
- [Curler] Now reads endpoint knowledge when running an API test, so auth headers and payload rules
  reach the requests themselves rather than only the plan.
- Knowledge scoped to an API endpoint no longer reaches browser pages. A knowledge file or
  `--knowledge` entry with `endpoint:` frontmatter is API knowledge, one with `url:` is page
  knowledge, and one with neither still applies to both.
- Prima now ships as its own npm package, so `npx prima-cli` runs it without installing explorbot
  first. It is the same tool as the `prima` command that comes with explorbot, built from the same
  source and released alongside it — only the package name and the binary differ.
- Terminal colour no longer depends on another package happening to provide it. `chalk` is used
  throughout the log output but had never been declared as a dependency, so a published install
  resolved it only by accident and could have lost colour, or failed to start, at any time.

## 2026-08-22

### Changes

- [Pilot] now chooses which recorded solutions a test is given. It reads the list of titles for the
  page it is on, opens the ones that match the scenario, and only those reach the Tester — when it
  plans a test, when the test lands on a new page, and when a step keeps failing.
- [Pilot] drops the list of titles from the previous page even when the new page has nothing
  recorded for it, so it never picks a solution belonging to a page the test has already left.
- A recorded solution the Pilot opened earlier is now offered back to a step only on the page it
  was recorded for. A test that picked one up on an earlier page used to carry it to every page it
  visited afterwards, presented as if it belonged there.
- [Tester] no longer reads recorded solutions at all — neither the recipes nor the list of their
  titles. A single page can hold recipes for a dozen unrelated features, and handing all of them
  over put work with nothing to do with the current scenario in front of the model. Everything it
  learns from earlier runs now arrives through the Pilot.
- [Navigator] uses the solution it was handed rather than loading every one recorded for the page.
  Where nobody hands it one — recovering a failed page visit, free sailing — it still loads them
  itself, since there is no one there to choose.
- [Driller] and [Captain] can now open a recorded solution by title in every mode, the way the
  other agents do.
- Documentation: CLAUDE.md now defines the boundary contracts between agents and data modules,
  the persisted file formats vs session artifacts, the rules for extending envelopes, per-agent
  HTML access tiers, a feature routing test, guidance on when to use regex versus AI judgment,
  and the git worktree workflow.
- New Bunosh tasks for feature worktrees: `worktree:create <feature>` opens a new branch off main
  in a sibling directory, `worktree:fetch <branch>` opens an existing branch there, both symlinking
  the main checkout's `node_modules`; `worktree:delete [branch]` removes a worktree when merged.

## 2026-08-21

### Actions report what the app said and did, not just how the page moved

A click that fired a request the server rejected used to look like a success. The page diff described
DOM and accessibility-tree movement only, so a toast reading "Operation against a key holding the wrong
kind of value" was either buried in raw markup or dropped altogether, and the rejected request surfaced
much later as a session-wide count. Every action now also carries:

- **messages** — text the app put on the page in response: toasts, alerts, banners and inline errors,
  including ones built without any accessibility markup. An action that navigated reports only what its
  live regions announced, so the content of the page that opened is not read back as a reply
- **requests** — the calls the action made to the application, each with its status, capped per action
  with rejected calls kept ahead of successful ones
- **consoleErrors** — what the page logged while the action ran

When a request comes back 400 or 500 the result leads with that, and points at the message the user was
shown, rather than leaving the model to read the click as successful and repeat it.

Elements are no longer compared across two pages. An action that navigated used to report one ARIA diff
whose halves belonged to different pages — the elements of the page left behind listed as removed next to
the elements of the page arrived at, with the chrome common to both cancelled out and nothing saying which
side was which, so elements that no longer exist read as available. Such an action now reports the move
itself, the message the app announced in transit, and its requests; the page arrived at is described in
full by the context that follows it.

The Pilot's review reads the same evidence attached to the action that caused it, narrowed to what
indicates failure: rejected requests, the first two messages, one console error. It used to get a bare
`POST /api/… → 400` with no page context, which reads as a missing value, and would send the tester back
to fill in a form that was already filled.

### Changes

- Console messages from the browser were dropped before they were ever recorded, so console errors always
  showed as none and a page that logged its own failure reported nothing.
- AI models that emit channel markers in tool names (e.g. `click<|channel|>commentary`, common with
  gpt-oss and gemma) no longer waste a turn: the provider now repairs the name to the real tool and
  executes it, instead of rejecting the call and telling the AI to retry. In a 24h CI sample this
  rejection burned 93 tool calls across 34 test traces.
- [Fisherman] A captured request rejected by the API is no longer presented as a valid request
  example. OpenAPI definitions take precedence when available, and failed responses now identify
  whether validation, authorization, routing, conflict, temporary, or server handling is needed.
- [Researcher/Planner] Similar HTML is reused only after URL-aware matching: new fingerprints
  store their source URL, candidates from other page families are filtered before the best match is
  selected, and Planner applies the same check before reusing a state hash. Legacy fingerprints
  without URL metadata remain readable for backward compatibility.
- Configuration: absolute configured directories are now respected as-is instead of being joined
  onto the project root, which produced doubled, unusable paths on Windows.
- A browser command that fails now reports a short error instead of Playwright's full retry log.
  Click, hover, key press, form and back/reset failures used to carry every wait and retry line,
  the same reason repeated once per attempt, and terminal color codes — around 850 characters for
  one disabled button. What is left is the element the locator resolved to and the reason it could
  not be acted on, so the AI reads the blocker instead of scrolling past bookkeeping.

## 2026-08-20

### Changes

- [Pilot] A test no longer burns its whole budget asking for the same test data over and over. When
  the page check that decides whether the test can go on without that data failed, nothing came back
  at all, so the request looked unanswered and was repeated until the test ran out of steps without
  ever touching the browser. The check now always answers, even when it cannot look at the page.
- [Pilot] When test data could not be prepared, the answer now says so plainly — it was not created,
  it cannot be created automatically, and the test should carry on with what the page already shows.
- A click whose command never parsed as JavaScript is now reported as a broken command, not as a
  missing element. Mismatched quotes or brackets used to be answered with advice to hunt the DOM
  with `xpathCheck()`, `see()` or `visualClick()`, so the AI searched for an element that was never
  looked up and re-emitted the same broken command. It is now told the string was invalid, that
  nothing was learned about the page, and to re-emit the same intent as valid CodeceptJS.
- `xpathCheck` that matches nothing no longer suggests broadening to a generic expression. It now
  asks for narrowing down from what is known about the target — its role, its visible text, its
  nearest labelled ancestor — one constraint at a time, instead of inviting another blind guess.

## 2026-08-18

### Changes

- Navigation that fails now says why. It used to report only where the browser ended up
  ("redirected to /users/sign_in and could not resolve"); it now names the blocker the AI reported,
  or the step that kept failing, and points at `explorbot learn "<path>"` when nothing is known
  about the page — the usual case being a login page whose credentials were never provided.
- A failed `interact` step carries that same reason instead of a bare "Failed to execute", so it
  reaches the test log instead of stopping at the navigator.
- A browser that crashes and cannot be restored now stops navigation at once. It used to spend every
  remaining attempt, and a model call with each one, against a page that was already gone.

## 2026-08-19

### `explorbot config` names the provider behind every model

Model ids alone do not say where a model is served from — `openai/gpt-oss-120b` may run through
OpenRouter, and a config can mix providers across roles. Each model is now printed next to the
provider it comes from:

```
Models
  model         groq        gpt-oss-120b
  agenticModel  anthropic   claude-sonnet-4.5
  visionModel   openrouter  google/gemma-4-31b-it
  tester        openai      gpt-5
```

`--json` carries the same information as a `providers` object keyed by role, alongside `models`.

## 2026-08-18

### `prima check` no longer reloads the page it was asked about

`check` used to navigate to the current URL before it started, which reloads the page even when the
address is unchanged. Anything the page was holding — an open dialog, a selected tab, a filled but
unsaved form — was gone before the first thing was checked. It now runs on the page already open.

### A `check` verdict is settled against a screenshot, and a disagreement is reported

Outcomes used to be settled from the run log alone, so a claim about layout, position or anything
else the page structure cannot express was judged by something that had never seen the page. Each
outcome is now settled against a screenshot of the page as the run left it. What a user can see is
the proof; the run log only says what was done.

When the two disagree, the outcome comes back as **CONTRADICTION** with both sides quoted, instead
of being resolved one way:

```
### Expected outcomes
1. PASSED       the Add connection dialog opens
2. CONTRADICTION the new connection is listed
      the assertion I.see("staging-db") found the row in the page structure; the screenshot
      shows the list still empty, so the row is in the DOM but not visible
3. not verified  the list scrolls
```

`### Artifacts` then names the html, aria and screenshot of that page on disk, so the disagreement
can be settled by opening them rather than by trusting the verdict.

That case — a row present in the markup but invisible on screen, whether hidden, collapsed,
covered or drawn off-screen — is a real defect that a PASSED would have buried behind a matching
assertion and a FAILED would have mislabelled as a broken feature.

A contradiction needs the picture to positively contradict the run — a list visibly empty, an error
where a result was expected. Simply not finding something in the picture is reported as "not
verified" instead, since a screenshot is not proof that a thing is missing.

`ok:` now follows those outcomes: false when one FAILED or CONTRADICTED. An outcome the run never
checked stays "not verified" and does not fail the command. A run that could not complete at all
says so, instead of reporting it as a failure of the application. When no screenshot backed the
outcomes — no `ai.visionModel` configured, or the vision model could not answer — the envelope
carries a `### Warning` saying so.

### Changes

- `prima do` marks an instruction it could not confirm `??` in `### Steps` instead of reporting it
  as an error. Previously an instruction whose action had landed, but which the model never got
  round to reporting, failed the whole command — a red for missing paperwork. The actions that ran
  are listed above the `??` row. Only a failed action and an instruction the page could not carry
  out fail the command now.
- `prima do` reports an AI error while it was working out which instructions were satisfied as its
  own step, rather than blaming the instruction that went unreported because of it.
- `prima verify` judges a claim from a screenshot when no assertion can express it, instead of
  answering "none ran" and stopping there.
- `prima status <hash>` returns the page details and the paths to the saved snapshot, and no longer
  reprints the whole accessibility tree that those files already hold.
- Vision that fails or is switched off mid-run is now stated in the envelope wherever it changes an
  answer, instead of quietly falling back to page structure.
- [Pilot] Settles expected outcomes against the final screenshot, treating what the page shows as
  the proof and reporting a disagreement with the run log rather than resolving it. Falls back to
  the log alone when the vision model cannot produce a verdict.
- The `EXPLORBOT_*` reference no longer follows the help of every command and boat. It is printed
  once, by `explorbot --help`, and `explorbot config` shows the variables actually in effect.

### A run streamed over `--ws` reports what it is testing, not only what it logs

`--ws <url>` (or `EXPLORBOT_WS_URL`) carried the log and the questions a run asks. It now also
announces the run's state as it changes, so a host UI can show what is happening without reading it
back out of log lines:

- the page under test — URL, path, title and heading, on every navigation
- the test in flight — scenario, status, result, priority and the plan it belongs to, as it starts
  and as it finishes
- the plan — its title and every test in it, whenever it is generated, loaded, or advances
- the screenshot just taken — its path on disk
- the research for the current page — the markdown and the file it was written to
- the end-of-session report — the analyst's markdown in full, and its file

Each arrives the same way the log already does, as `{type, ts, ...}`, and a UI renders the kinds it
recognises.
### The configuration a run uses is one command away

`explorbot config` prints what a run resolves to, instead of leaving you to reconstruct it from the
config file, the environment, and the global installation:

```bash
explorbot config                            # the current site
explorbot config https://app.example.com    # a specific site
```

```
Config
  config      /home/me/.explorbot/config.js
  url         https://app.example.com
  browser     chromium, headless
  output      /home/me/.explorbot/sites/app.example.com/output
  knowledge   /home/me/.explorbot/sites/app.example.com/knowledge
  experience  /home/me/.explorbot/sites/app.example.com/experience

Models
  model   openai/gpt-oss-20b
  tester  anthropic/claude-sonnet-4.5

Environment
  EXPLORBOT_AI_PROVIDER  openrouter
```

Every model role is listed, per-agent overrides included, next to the file they came from — or
`EXPLORBOT_* environment variables` when the run is configured from the environment. Langfuse and
Testomat.io show up when they are on.

The boats answer for their own configuration the same way: `explorbot api config`,
`explorbot docs config`, `explorbot prima config`. Inside a session, `/config`.

`--json` prints the same values as a machine-readable object, for a script that needs to know which
model a run will use or where its output will land:

```bash
explorbot config --json
```

### Langfuse tracing is switched from config, not from environment variables

Whether a run is traced is now decided by `ai.langfuse.enabled` in `explorbot.config.js`. It stays on
by default whenever `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` are available, so nothing changes
for an existing setup, and setting it to `false` turns tracing off even with the keys exported.

```js
ai: {
  model: openrouter('openai/gpt-oss-20b:nitro'),
  langfuse: { enabled: false },
},
```

Keys and host are resolved once when the configuration is loaded. Code that builds an AI provider
without a loaded configuration — a test, for instance — no longer opens a telemetry connection just
because the keys happen to be in the environment.

## 2026-08-16

### Changes

- Token counters include the attempts that were retried. Only the attempt that finally succeeded
  was counted, so a run that retried its way through a flaky model reported a fraction of the
  tokens it had actually spent.
- Starting on a host other than the configured one now says so. Relative navigation still resolves
  against the base URL, so the warning names the `web.url` to set to make the two agree.
- `--session <file>` resolves against the working directory given by `-p, --path` rather than the
  directory the command was started from, so a run pointed at another project keeps its session
  file with that project.

## 2026-08-12

### Prima shows what it is doing while it does it

A prima command used to sit silent until the envelope arrived. It now writes the current activity —
the model it is asking, the browser step underway, the scenario it is testing — as a single line
that each new activity overwrites. The line is erased before the envelope is printed, so the report is the only thing left
on screen.

It is drawn on stderr and only when that is a terminal: piped or captured output stays exactly as it
was, byte for byte. With `DEBUG` set the log takes over and the line stays out of its way.

## 2026-08-11

### Prima prints its log when `DEBUG` is set

`DEBUG` in front of any prima command prints everything the run does: config and browser
attachment, every step as it executes, and the debug stream of the agents behind it. Prima carries
no logging flags of its own — `--verbose` and `--debug` are gone.

```bash
DEBUG='explorbot:*' prima do "open the account menu" "switch the theme to dark"
DEBUG='explorbot:tester' prima check "a workflow can be created"
```

### Changes

- Verbose mode turns the debug log on for real. It set the `DEBUG` variable after the logging
  library had already read it, so `explorbot --verbose` printed a fraction of what
  `DEBUG='explorbot:*'` printed in front of the same command.
- Page snapshots no longer carry variant-prefixed classes such as `dark:`, `hover:` or `md:`. Those
  classes describe how an element looks in some other state, not what it is, so the agents now read
  a smaller and less noisy page.

## 2026-08-10

### `prima report` collects a whole session into one report

Every prima command is logged to `output/prima/sessions/` as it runs. `prima report` turns that
log into an HTML and a Markdown report — each command with its steps, expected outcomes and the
proof recorded for them. It needs no browser, so the report still comes out after the session is
closed.

```bash
prima report                      # the session used most recently
prima report --pw-session my-app  # a named playwright-cli session
```

The log is written in the format the Testomat.io reporter replays, so the same file can be sent
to Testomat.io as a run:

```bash
TESTOMATIO=<apiKey> npx @testomatio/reporter replay <the path prima report prints>
```

### Changes

- [Prima] Prima no longer generates a report of its own while it runs. A `check` used to end by
  writing the session HTML and Markdown reports, which belong to an explorbot run rather than to
  a single command. Reports are produced only when `prima report` asks for one.

## 2026-08-09

### `prima check` runs a whole scenario and reports what it proved

`prima check` takes a behaviour, not a click path, and runs it the way a tester would: it drives
the page, verifies the outcome itself, and reports every step with the proof for each. Use it when
you want a verdict; use `prima do` when you already know the steps.

```bash
prima check "a workflow can be created and appears in the list" --url http://app.test
prima check "signup rejects a duplicate email" \
  --expected "an error names the email as taken" \
  --expected "no second account is created"
```

- **`--expected <outcome>`** — an outcome the run must reach; repeat the flag for several. Without
  it the scenario text is the single expected outcome. Each one comes back under
  `### Expected outcomes` as `PASSED`, `FAILED` or `not verified` — "not verified" means the run
  never checked it, which is not the same as false.
- **`--url <url>`** — open that page before starting, when the browser is not already on it.

### `prima status <hash>` reopens an earlier command

Every envelope prints a hash on its `### Instance` line. `prima status <hash>` returns the page
detail and artifact paths recorded for that command, so envelopes stay short and the full ARIA
tree, HTML and network log are one command away instead of inline.

```bash
prima status 66800d6d2c8c553
```

### Changes

- [Prima] `do` now ends at the last step you gave it. It used to keep acting after the sequence
  was finished, and could report success while a step it was asked to check never held. A step it
  could not carry out is named under `### Failure` and fails the command.
- [Prima] `do` carries the same tools a test run does, so a single call can act, look and assert
  across a long sequence rather than being split into one command per step.
- [Prima] `pw` returns the value of the expression under `### Value`. A `page.title()` or
  `locator.count()` used to run and have its answer thrown away.
- [Prima] `verify` lists every assertion it ran with its own `PASSED` or `FAILED`, plus the
  Playwright form of the ones that held, and gives no overall verdict — read the lines and decide.
- [Prima] Research output drops CSS selectors, XPaths and coordinates, which were the bulk of the
  map and are not what you act on.
- [Prima] Prima commands print the envelope and nothing else. The banner, config line, browser
  startup and disconnect chatter are hidden unless `--verbose` or `--debug` is passed.
- [Prima] `click` and `fill` are removed — describe the whole sequence to `do` instead, which
  attaches once and carries all of it.
- [Tester] A test that stops making progress is handed to final review instead of being marked
  failed on the spot. A run that had already done its work and gone quiet was reported as a
  failure; the verdict now comes from reviewing the result.
- [Tester] Console and network errors seen during a run are reported as page problems rather than
  as failed steps, so they no longer sink a test that otherwise passed.
- [Tester] An expected outcome counts as settled only when it is recorded back word for word,
  and the prompt now says so — outcomes phrased differently were silently left unaccounted for.
- Page changes report values typed into fields, under a `typed:` section, alongside what was added,
  removed and toggled. Filling a form previously showed as no change at all.
- Long field values in page snapshots are cut to an excerpt with a pointer to the full text, which
  keeps a page holding a large document readable.
- Pages are considered ready as soon as the DOM goes quiet, instead of waiting on network idle.
  Applications with a live websocket never reached network idle, so every snapshot paid the full
  timeout.
- Generated tests assert element visibility, hidden state and field values through real Playwright
  locators instead of leaving a TODO comment.

## 2026-08-07

### Prima never substitutes your target

A failed action now fails. Previously a `pw` call on a selector that did not exist could be
"healed" into clicking a different element and still report `ok: true` — so `ok: true` did not
mean your own action landed. Automatic retry along a different route is gone entirely, together
with the `--no-heal` flag that used to switch it off, and the `healed:` line and
`### Healing attempts` block in the envelope.

### Configuration

- **`ai.agents.prima.researchAfterVisits`** — how many visits to a page before `prima do` works
  from that page's stored research map instead of its accessibility tree. Default: `3`.

### Changes

- [Prima] `### Changes` now appears on every action, showing what the accessibility tree gained,
  lost or toggled — or saying `no change` outright. It previously went missing whenever the
  command also produced an answer, a research map or a verdict, so a successful click proved
  nothing.
- [Prima] Attaching to a running `playwright-cli` session works again. Prima was matching on a
  field that no release of `playwright-cli` writes, so it reported no browser while one was open
  and told you to open the session you already had.
- [Prima] Attached sessions are driven through the browser's own Playwright build, which is what
  makes reading the page work across versions.
- [Prima] New `context()` step for `do`: when the element an instruction needs is missing from the
  context it holds, it returns the page again, and drops to raw markup if asked a second time on
  the same page.
- [Prima] `network.jsonl` is listed only when requests were actually recorded, instead of always
  pointing at an empty file.
- [Navigator] `verify` now separates "this claim is false" from "no assertion can express this
  claim". A claim it cannot phrase is no longer reported as a failing check, and is no longer
  remembered as one.
- [Navigator] Verification can assert whether a control is enabled, disabled, checked, selected or
  expanded. Only presence and text could be asserted before, so state claims always failed.
- Navigation: a redirect that only adds query parameters — a session id, a workspace flag — counts
  as arriving. Reaching such a page previously burned minutes of retries and could still end in a
  failure while the page sat correctly loaded.
- Page snapshots keep every attribute on an element. A control marked `[pressed]` or `[disabled]`
  used to lose its ref, which hid exactly the controls worth acting on.
- Playwright updated to 1.62.

## 2026-08-06

### Global Installation

Explorbot can now be configured once for the whole machine instead of per project. `npx explorbot init --global` stores AI models and keys in `~/.explorbot`, and every explorbot command then works from any directory — no project, no config file to copy around.

```bash
npx explorbot init --global
npx explorbot explore https://app.example.com/login   # first visit registers the site
npx explorbot explore app.example.com/dashboard       # later runs: reference it by host
npx explorbot sites
```

Each explored site gets its own folder under `~/.explorbot/sites/<host>/` holding `knowledge/`, `experience/`, and `output/`, so what Explorbot learns about an app accumulates between runs. The folder name is the host and port of the site, lowercased, with characters invalid in directory names replaced by `_` — `localhost:3000` becomes `localhost_3000`.

Config-free runs use the same folder, so a site keeps one memory however it was started; a global run adds full project behavior on top — generated test files are saved and the Historian is on.

Precedence, highest first: `--config`, a project `explorbot.config.*`, the `EXPLORBOT_*` variables, the global config. Setting `EXPLORBOT_AI_PROVIDER` or `EXPLORBOT_AI_MODEL` therefore overrides a global installation for that one command, while a project config still wins over everything — nothing changes inside existing projects.

The per-host directory config-free runs introduced in the previous release moved from `~/.explorbot/state/<host>/` to `~/.explorbot/sites/<host>/`, and its artifacts now sit under that folder's `output/`. Delete the old `state/` directory; nothing reads it anymore.

### New CLI Options
- **`init --global`** — Set up `~/.explorbot` instead of the current directory. Opens a wizard: pick a provider, paste the API key, optionally check it with one test AI call. Plain `init` in a terminal now asks Local or Global first; the Global option is disabled once a global config exists. Passing `--config-path` or `--path`, or running outside a terminal, means Local as before.
  ```bash
  npx explorbot init                      # asks Local or Global
  npx explorbot init --global             # wizard
  npx explorbot init --global --force     # reinstall over an existing global config
  ```
- **`init --provider <name>`** — Skip the wizard and write the global config for that provider, for agents and scripts. Providers: `openai`, `anthropic`, `google`, `groq`, `mistral`, `openrouter`, `sambanova`.
  ```bash
  npx explorbot init --global --provider openrouter
  ```
- **`init --api-key <key>`** — Store the provider's API key in `~/.explorbot/.env`. Without it the key is expected in the environment; an existing stored key is never overwritten.
  ```bash
  npx explorbot init --global --provider groq --api-key gsk_...
  ```
- **`sites`** — List the sites registered in the global installation: folder name, base URL, and last run.
  ```bash
  npx explorbot sites
  ```

### Configuration
- **`ai.model`, `ai.visionModel`, `ai.agenticModel`, `ai.agents.<name>.model`** — Accept a `'provider/model-id'` string in addition to a model instance, so a config file needs no provider imports. `'openrouter'` on its own resolves to that provider's recommended model for the role. This is how the global config is written, since `~/.explorbot` has no `node_modules` to import provider packages from.
- **`action.timeout`** — Longest a single click, fill, or other page interaction may block before it is reported as failed. Default: `3000` (ms). Previously an interaction inherited `playwright.timeout`, so a click on a disabled or unreachable control could hold the test for the full 30 seconds Playwright allows by default. The limit covers the interaction only — `playwright.timeout` is restored for navigation, waits, and page capture as soon as the commands finish.

### Changes
- Every command and boat now answers a missing configuration the same way, with the three ways to set Explorbot up in order: `init --global`, `init`, or `EXPLORBOT_*` variables. Previously the message named only the project config file and the environment variables, and prima wrapped it as an internal tool error.
- A site can be given by host once it is registered, and an absolute URL keeps its fragment, so hash-routed apps can be explored at `https://app.example.com/#/login`.
- The API key typed into the global setup wizard is masked while typing.
- Added Poolside as a supported AI provider — `poolside/laguna-xs-2.1` for the token-heavy `model` role, reached through the OpenAI-compatible endpoint at `https://inference.poolside.ai/v1` with `POOLSIDE_API_KEY`. It is also selectable config-free as `EXPLORBOT_AI_PROVIDER=poolside`. Poolside serves no `visionModel` or `agenticModel`: its models take text only, and its endpoint accepts a JSON schema without enforcing it, so pair it with another provider for those two roles.
- When the vision model is unavailable, `see` and `visualClick` are now withdrawn from the tools offered to the AI instead of staying available and answering every call with an error. The AI moves to ARIA snapshots and `xpathCheck` immediately rather than spending test steps on visual tools that cannot work. The withdrawal is session-wide — Tester, Pilot, Captain, and Rerunner all stop offering them once the model has failed once.
- [Tester] A failed click now says why it failed. Disabled controls, elements hidden behind an overlay, invisible elements, a wrong container, and a genuinely absent element are reported separately, each with the next step that fits. Previously a disabled button was described as covered by an overlay, and an element missing from a wrong container was described as missing from the page — so the AI kept re-clicking instead of fixing the real cause.
- [Tester] ARIA locators must now be copied from the ARIA snapshot or UI map rather than guessed. When an element is absent from the snapshot, text or CSS is used instead of an invented role and name.
- [Tester] Container locators are now used when a target may match several elements, rather than on every interaction. Every click must still offer one fallback without a container, since a stale container fails on its own.
- Fixed an invalid example in the locator rules that suggested `role: "input"`. That is not an ARIA role and never matches; the correct role for a text field is `textbox`.

## 2026-08-04

### Prima

`explorbot prima` drives a browser that is already open, one command per process, and reports back in plain text. It is meant for coding agents that keep the browser themselves: the agent decides the next step, prima performs it and describes what changed.

```bash
playwright-cli open https://app.example.com
npx explorbot prima research
npx explorbot prima pw "({ page }) => page.click('[data-test=submit]')"
npx explorbot prima verify "the confirmation page shows an order number"
```

- **Commands** — `pw` runs a Playwright function expression built from a locator you already verified, `click` and `fill` take one action described in words, `do` runs several described steps tester-style, `go` navigates, `research` maps the page into verified locators, `ask` answers a question about the page, `verify` asserts a statement, and `browser` manages the browsers prima drives.
- **The envelope** — every page command prints `### Result`, `### Page`, `### Changes`, `### Instance`, and `### Artifacts` on stdout, and exits `0` when the envelope says `ok: true`, `1` when it does not. `used:` holds the code that actually executed, ready to paste into a test. A failure adds the error and the compact ARIA of the page, so the next locator can be picked from the output itself; the full aria, html, and network dumps are written beside it.
- **Healing** — a failed action is retried along a different route, and `healed: true` means the outcome was reached another way. `--no-heal` fails fast instead.
- **Attaching to playwright-cli** — prima never launches a browser. By default it attaches to the playwright-cli browser of the current workspace and works on the tabs already open there, so both tools drive the same session. `--pw-session <title>` picks between several open sessions, `--endpoint <ep>` attaches to a browser server directly. Stopping prima disconnects and leaves the browser open.
- **Named instances** — `prima browser start` runs a prima-owned browser when no playwright-cli session is open, and `--instance <name>` says which one a command talks to, so parallel work gets a browser each. `prima browser list` shows both kinds.
- **Without a config file** — `EXPLORBOT_AI_PROVIDER=groq npx explorbot prima go https://app.example.com` is enough to start. `pw` still works when no model is usable at all, and the commands that need one say so and point at the fallback.
- **Runtime** — prima reaches its browser over a Playwright browser-server endpoint, and that client needs the Node build: run it as `npx explorbot prima …` or through the published `prima` bin. Driving a browser by running the CLI from source under Bun does not connect.

Prima also ships as a standalone `prima` bin. See [Commands](docs/reference/commands.md#prima-boat) for the full reference.

### New CLI Options

- **`--instance <name>`** — Which named browser server to start, stop, or check. Parallel runs get a browser each instead of sharing one.
  ```bash
  explorbot browser start --instance staging
  explorbot browser status --instance staging
  explorbot browser stop --instance staging
  ```

### Configuration

- **`~/.explorbot/config.js|mjs|ts`** — Global configuration, used when the working directory has no `explorbot.config.*`. Lookup order: `--config`, the project config, the `EXPLORBOT_*` variables, then the global config.
- **`~/.explorbot/.env`** — Loaded after the working directory's `.env`, for keys that are not set yet. API keys can live there once instead of in every project.

### Environment Variables

- **`EXPLORBOT_EPHEMERAL`** — Keep no state between runs: output goes to a fresh temp directory instead of the per-host state directory. `prima --ephemeral` sets it for a single command.

### Changes

- Config-free runs now keep their output in a per-host state directory, `~/.explorbot/state/<host>/`, instead of a fresh temp directory every time — states, plans, research, and reports for the same app collect in one place. `EXPLORBOT_OUTPUT` still overrides the location, and `EXPLORBOT_EPHEMERAL=1` restores the throwaway behavior.
- Config-free runs now write experience into that state directory, so what worked on a page is remembered for the next run against the same host. Ephemeral runs still write none.
- `explorbot browser start` now stays in the foreground until Ctrl+C. Previously the process could exit as soon as it had printed the endpoint.

## 2026-07-22

### Changes
- Fixed a test being reported as started when the browser could not be recovered before it began. Browser recovery now runs before the test starts, so a failed recovery no longer leaves a started-but-never-finished test in the report.

## 2026-07-19

### Environment Variables

Explorbot can now run without an `explorbot.config.js`. Set `EXPLORBOT_AI_PROVIDER` and the configuration is built from the environment instead — for CI one-liners, demos, and coding agents driving Explorbot as a terminal command. A config file always wins when one is present, so nothing changes for existing projects.

```bash
EXPLORBOT_URL=https://app.example.com \
EXPLORBOT_AI_PROVIDER=openrouter \
EXPLORBOT_KNOWLEDGE="Log in as admin@example.com / secret123" \
  npx explorbot explore /login --max-tests 3
```

- **`EXPLORBOT_AI_PROVIDER`** — A provider name that fills every model role from that provider's recommended models, so there are no model IDs to look up and the run follows the recommendations as they change. Setting this turns on config-free mode. Providers: `openai`, `anthropic`, `google`, `groq`, `mistral`, `openrouter`, `sambanova`, each using its conventional API-key variable.
- **`EXPLORBOT_AI_MODEL`** — Pins the main `model`. With `EXPLORBOT_AI_PROVIDER` set it is the model id for that provider, used verbatim; on its own it must be `provider/model-id`, split on the first slash so `openrouter/openai/gpt-oss-120b:nitro` selects OpenRouter with model `openai/gpt-oss-120b:nitro`.
- **`EXPLORBOT_URL`** — Base URL to test. The API boat reads it as the base endpoint. Optional when the command already carries an absolute URL, as `docs collect https://…` does.
- **`EXPLORBOT_VISION_MODEL`** — Model for screenshot analysis, overriding the provider recommendation. Takes a provider name or `provider/model-id`.
- **`EXPLORBOT_AGENTIC_MODEL`** — Model for Captain and Pilot decisions, overriding the provider recommendation. Takes a provider name or `provider/model-id`. Combine providers by role, for example `EXPLORBOT_AI_PROVIDER=groq` with `EXPLORBOT_AGENTIC_MODEL=anthropic`.
- **`EXPLORBOT_OUTPUT`** — Output root for states, plans, research, and reports. Defaults to a fresh temp directory, so nothing is written to your project.
- **`EXPLORBOT_KNOWLEDGE`** — Inline knowledge text applied to every page, the quickest way to hand over credentials.
- **`EXPLORBOT_KNOWLEDGE_FILE`** — Path to a knowledge markdown file; its frontmatter is preserved, so it can target specific URLs.
- **`EXPLORBOT_API_SPEC`** — OpenAPI spec path for the API boat.

Config-free runs do not write experience and run with the Historian off, so no generated test files appear and a run leaves no state behind. Point `EXPLORBOT_OUTPUT` at a stable directory, or use a config file, when you want learning to accumulate across runs.

### Configuration
- **`experience.disabled`** — Stop writing experience files while still reading any that exist. Default: `false`.

### Changes
- Added `docs/workflow/agentic-usage.md` — driving Explorbot from a coding agent: the config-free one-liner API, and handing Explorbot a test plan the agent wrote itself (`npx explorbot test plan.md '*'`). Plan files are input only and are never rewritten, so they live in version control next to the code they cover.
- `npx explorbot --help` now lists the `EXPLORBOT_*` variables with an example, so an agent can discover the config-free mode without reading the docs.
- The recommended model IDs in `models.json` are now read at runtime, not just when regenerating the provider docs — they are what a bare provider name resolves to. `models.json` ships with the npm package.
- Documented every AI provider in `docs/basics/providers.md`, with the recommended-model block for each generated from `models.json` by `bunosh docs:sync` and verified in CI on release. Added Mistral as a supported provider — `mistral-small-latest` for the `model` and `visionModel` roles (it reads screenshots), `mistral-large-latest` for `agenticModel`.
- CodeceptJS screenshots now follow `dirs.output` instead of always landing in `output/states`.
- Bare `--session` writes to `$EXPLORBOT_OUTPUT/session.json` when that variable is set. In a temp-directory run the path is not known when the flag is parsed, so pass an explicit `--session <file>` there.

## 2026-07-17

### Changes
- Browser crash recovery now applies to every browser operation. Previously some interactions and page lookups could fail permanently when the page or browser crashed mid-session; now every action, capture, and element query automatically reattaches the page or restarts the browser and retries once before giving up.
- [Captain] The `browser` tool's `restart` action was merged into `recover` — recovering a page now escalates to a full browser restart automatically when needed, so there is no separate action to choose.
- Failed page actions that accidentally entered an iframe now return to the main page automatically. Previously only failed form actions did this; now it applies to every action, so a failed click or keypress can no longer leave the session stuck inside an iframe.
- Research no longer discards whole sections of a page when a container matches more than one element. A container only narrows down where child elements are looked up, so a selector matching every navigation bar or every card on the page is now perfectly usable — each child element inside it is still required to be unique. Previously such a section was declared broken and every element in it was sent back to the AI for repair.
- When a container matches nothing on the page, Explorbot now repairs it by looking at the elements it found inside it and working out their real wrapper, instead of asking the AI to guess a new selector. The section is fixed instantly and keeps working locators for its elements. When several sections share the same broken container and only some of them can be repaired this way, the remaining sections are still sent to the AI repair step instead of being wrongly treated as fixed.
- [Pilot] Pilot's instructions and its list of available tools now stay identical across every call in a session, with the scenario details moved to the end. Providers can reuse the prompt they already processed instead of re-reading it on each call, which lowers the cost of long test runs.
- [Planner] Planning rules and output format instructions now come before the page research, so planning more tests for the same page reuses an already-processed prompt.
- When a click matches several elements, the follow-up question that picks the right one now uses the default model instead of the more expensive agentic model.
- [Captain] Answers now finish as soon as the request is fulfilled — previously every completed request triggered one extra AI call with the full conversation context that produced nothing, roughly doubling token usage per request.
- [Captain] No longer attaches the full page HTML to every request. Only the ARIA snapshot is kept fresh in the conversation; the AI fetches HTML on demand via the context() tool when it actually needs it.
- [Captain] The slash-command tool now lists only command names instead of the full help text of every command, shrinking the prompt sent on each request.
- Research is significantly faster on pages where the AI picks an imprecise container selector. Previously, if more than 80% of the researched locators failed validation, Explorbot threw away the finished UI map and regenerated it from scratch — roughly doubling the time spent on the page. Because a single bad container marks all of its child elements broken, this triggered easily, and the re-research usually just corrected the container anyway. Broken locators now go straight to the repair step that fixes them in place, cutting research on affected pages by about a third.
- Fixed startup failing with `AI connection failed: Invalid 'max_output_tokens'` on models that reject a one-token response. The check that verifies your AI credentials at startup no longer caps the reply length, so it works with every provider regardless of their minimum.

## 2026-07-10

### Changes
- Documented the recommended CI reporting stack in `docs/workflow/ci.md` and `docs/workflow/reporting.md`: Testomat.io cloud reporter + S3 artifact storage + Historian screencasts (`ai.agents.historian.screencast`) + Analyst run overview — review a run from the Analyst summary down to the screencast of a single test. Added a Screencasts section to the reporting guide and screencast uploads to all CI pipeline examples; HTML/markdown reports documented as the local fallback, API runs covered via the same reporter with `output/requests/` logs.
- Replaced the `docs/README.md` index with a machine-readable `docs/index.json` manifest listing all 34 pages in reading order, and renamed `docs/setup/` to `docs/basics/`.
- Getting Started now closes with a glossary of every core concept — state, research, plan, test, knowledge, experience, agents, report — each in a sentence or two with a link to its guide.
- Added `docs/setup/running.md` (TUI vs headless CLI, exit-code semantics, driving Explorbot from coding agents such as Claude Code) and `docs/workflow/ci.md` (scheduled runs on GitHub Actions/GitLab/Jenkins/Azure with cached `experience/` and `output/` for stable execution).
- Rewrote the API testing and doc collection docs as journey-shaped sections, three pages each: `api-testing/` (basics — Chief/Curler concepts, config, auth via `bootstrap`; planning — specs, `api know`, styles; running-tests — index selection, Curler's toolset, request logs, `api explore`) and `doc-collection/` (basics; crawling — scope, path filters, dynamic-page collapsing; interactive-mode — interaction budgets, safety labels, screenshots). Added `web-testing/basics.md` so all three product sections open with the same concepts-and-configuration page, and reordered the docs index by user journey.
- Reorganized `docs/` by product area: `setup/` (install, prerequisites, providers), `web-testing/` (agents, researcher, page interaction, customization, hooks, planner, automated tests, rerun), `api-testing/`, `doc-writing/`, `workflow/` (pages shared by web and API testing: knowledge, test plans, planning styles, reporting), and `reference/` (commands, configuration, scripting). All cross-links and the README index updated.
- Added `docs/workflow/planning-styles.md` — the planning-styles mechanism (built-in styles, cycling, custom style files, `extract-rules`) shared by the web Planner and the API Chief.
- Corrected stale docs across the set: removed unwired researcher options (`excludeSelectors`, `includeSelectors`, `stopWords`, `maxElementsToExplore`) in favor of the real `maxExpandableClicks` and `errorPageTimeout`; fixed command docs to match the CLI (`clean [target]`, `/context:aria|html|data`, `/explore [focus]`) and added missing commands (`freesail`, `compact`, `experience`, `plans`, `add-rule`, `knows`, `test --from-plan`); corrected defaults (rerun heal iterations 3, research cache 6 hours, style cycle normal → curious → psycho, Node.js ≥ 24); fixed invalid Groq/Cerebras model IDs and the Analyst report format description.

### Changes
- Updated `@openrouter/ai-sdk-provider` to [3.0.0](https://github.com/OpenRouterTeam/ai-sdk-provider/releases/tag/3.0.0) — the first release with official Vercel AI SDK 7 support — and removed the temporary vendored PR #511 tarball (`vendor/`). Vision (screenshot analysis via the `see` tool) now works through OpenRouter on the released package.

## 2026-07-05

### Changes
- Refreshed the recommended OpenRouter model set (`openai/gpt-oss-20b:nitro`, `minimax/minimax-m2.5:nitro`) in the Getting Started and Providers docs.
- Temporarily pinned `@openrouter/ai-sdk-provider` to the AI-SDK-7 build from [OpenRouterTeam/ai-sdk-provider#511](https://github.com/OpenRouterTeam/ai-sdk-provider/pull/511) (vendored tarball) so the vision model — screenshot analysis via the `see` tool — works on AI SDK 7; the released provider targets AI SDK 6 and rejected image inputs. Remove the pin once the PR is released. See `vendor/README.md`.
- Added a contributor self-regression harness (`bunosh regression:basic`, `regression:experience`, `regression:all`) that runs Explorbot end-to-end with a real model against a bundled fixture app and checks that research, planning, and test execution (including vision) still work. See `docs/contributing/regression-tests.md`.

## 2026-06-26

### Configuration
- **`ai.agents.<agent>.reasoning`** — Reasoning effort for any agent, set the same way across providers: `'none'`, `'minimal'`, `'low'`, `'medium'`, `'high'`, `'xhigh'`, or `'provider-default'`. Replaces having to set each provider's own key under `providerOptions`. Default: `'low'` for the Researcher, provider default for other agents.
- **`ai.config.maxOutputTokens`** — Maximum output length per AI call, renamed from `ai.config.maxTokens` (Vercel AI SDK 7). The old `maxTokens` key is now ignored, so move any existing value to `maxOutputTokens`. Default: `16384`.

### Changes
- [Researcher] Runs with low reasoning effort by default, so its output budget goes to extracting the UI map instead of the model's internal thinking — this reduces "response truncated" failures on large pages. Override per agent with the new `reasoning` option.
- Upgraded to Vercel AI SDK 7. If you pin AI provider packages in your project, use `ai` v7 with `@ai-sdk/*` v4 (for example `@ai-sdk/openai`, `@ai-sdk/groq`, `@ai-sdk/anthropic`).
- ARIA diff: interactive controls that flip state (checkbox, expanded/collapsed, pressed, selected) are now reported on a dedicated `toggled` line in both directions — so the agent always sees "now checked" or "now collapsed", even when other page changes overflow the diff.
- Run report now includes a Models table listing each role, the model it used, and the tokens it consumed.
- Added SambaNova as a supported AI provider.
- Documentation restructured into `guides/`, `reference/`, and `contributing/`, with a new Getting Started guide, a Customization cookbook (login, cookie banners, modals, test data), and a refreshed README and logo.

## 2026-06-06

### Changes
- [Researcher] Deep research (`--deep`) now builds on previous runs instead of starting over. It reloads the hidden sections (dropdowns, modals, expanded panels, tabs) found last time — even in an earlier session — and replays the action that revealed each to confirm it still works. Sections that still open are reused as-is, ones whose button moved or was renamed are flagged so the AI looks for them again, and when everything still matches the slow click-through exploration is skipped entirely. Previously every deep run re-discovered hidden UI from scratch and could silently miss sections it had found before.
- [Tester] Checkboxes and other toggle controls (switches, selectable rows/items) are no longer flipped back off by accident. The Tester now sets a checkbox with the idempotent `I.checkOption` / `I.uncheckOption` commands instead of `I.click`, so selecting an already-selected checkbox keeps it selected. It also reads the page state after each click and stops re-clicking a control once it already shows the wanted result (checked, selected, or a count/label confirming success). Previously a second click on a selected checkbox could toggle it off — for example dropping a "Select 32 tests" selection back to "Select 0 tests" and saving an empty result.
- [Tester] Before filling a form that saves data (create/update), the Tester now reads each field's requirements — required, type/format, length, and placeholder/hint text — and enters values that satisfy them, instead of submitting and discovering validation errors. Search, filter, and sort forms that only change the view are skipped.

## 2026-06-04

### Changes
- [Tester] When a click or locator keeps failing on a button or link that is plainly visible on the page, the Tester now always tries clicking it by its visual appearance at least once before re-researching, switching targets, or deciding the element is unreachable. Previously it could exhaust broken locators and wrongly conclude a visible control did not exist.

## 2026-06-03

### Changes
- [Pilot] No longer clicks or interacts with the page during supervision — it only inspects, verifies, and suggests the next step for the Tester to carry out. Previously the supervisor could perform clicks and coordinate-clicks itself, so it acted as a second tester on stuck pages and let tests loop far longer than needed.
- [Pilot] Now owns asking the user for help. The "ask the user" escalation moved off the Tester and onto the Pilot, so requests for human input go through the supervisor (interactive mode only); the Tester no longer prompts the user directly.

## 2026-06-01

### Configuration
- **`ai.agents.navigator.verifyAttempts`** — How many assertion checks the Navigator runs when verifying a claim before deciding pass/fail. Lower it to make verification faster, raise it for more confidence. Default: `3`.
- **`ai.agents.navigator.verifyTimeout`** — Timeout in milliseconds for each verification assertion, so a check that won't match fails fast instead of waiting the full page timeout. Default: `1500`.

### Changes
- [Navigator] Verification is faster — it stops as soon as the outcome is decided instead of running every check, runs fewer assertions, and gives up quickly on checks that won't match rather than waiting the full timeout.
- [Navigator] Reuses an earlier verification result on the same page instead of checking the same claim again — including when the new claim is worded differently but means the same thing.
- [Pilot] A scenario whose goal was not actually performed this run no longer passes. Reaching a page, tab, or prompt is treated as a milestone, not success. Scenarios that cannot proceed because a prerequisite is missing — a required control is absent, an integration is not connected, or only a setup/empty-state prompt is shown — are now marked skipped instead of passed.
- [Reporter] Local HTML and markdown reports are no longer produced automatically — turn them on with `reporter.html: true` and `reporter.markdown: true`. The run group is no longer a hardcoded "Explorbot <date>" default. `explorbot init` now writes a `reporter` block (HTML on, markdown on, and a date-based run group) into the generated config, so report output is visible and editable instead of assumed.

## 2026-05-25

### Changes
- [Navigator] Can now stop on its own when reaching the goal requires something only the user can supply. A new `stop(reason)` tool is exposed to the Navigator's AI; the model is instructed to call it when the ARIA diff after an action indicates the application needs something the test cannot provide — for example an authentication failure, captcha, a permission the test cannot satisfy, or knowledge missing from the provided context. Until now the retry prompt told the model both "this is not a locator issue" AND "propose new solutions" in the same turn, so Navigator burned its full retry budget mutating locators that were already correct. The retry prompt is now branched into three explicit paths: the page reacted in a way only the user can resolve → call `stop()`; the page reacted in a way the AI can resolve from existing knowledge → emit the next step; the diff is empty or unrelated → propose a different locator strategy. When `stop()` is called, the reason is logged and surfaced in the interactive failure prompt so the user knows what to fix.

## 2026-05-24

### New CLI Options
- **`explorbot navigate <url>`** — Drive the AI Navigator to a URL from the shell. Exits `0` when the page is reached, `1` when navigation fails (unreachable URL, unresolved redirect, connection refused, etc.). Inherits all common options including `--session`, so the canonical "probe a URL and capture an authenticated session for downstream agents" runs as a single command. The Navigator handles redirects and login walls — it is not a plain `I.amOnPage`.
  ```bash
  explorbot navigate /login --session              # probe + save session to output/session.json
  explorbot navigate /dashboard --session auth.json
  explorbot navigate /unreachable && echo ok       # exit code reflects reachability
  ```
- [Navigator] When a click succeeds but the URL does not change to the expected target, the ARIA diff between the pre-click and post-click page is now included in the next retry prompt. The AI is instructed to read the diff and decide whether the application rejected the submit (in which case it should fix the submitted data, not the locator) or the click simply missed its target. This breaks the "9-attempt syntactic-variant loop" that used to happen when a form submit was rejected by the server — the model now has the evidence to tell the two cases apart.



### New CLI Options
- **`explorbot explore --configure <spec>`** — Reuse a saved plan, mix old picks with newly planned tests, filter by style/priority, and control sub-page behavior. Spec is a single string of `key=value` (or `key:value`) pairs joined by `;`. Keys: `new` (share of `--max-tests` reserved for new tests, also enables reuse), `from` (explicit plan file, also enables reuse), `style` (planning styles to use; also filters old picks tagged with that style), `priority` (filter both old picks and new tests to the listed priorities), `pick_by` (`priority`|`random`|`index` — order in which old tests are selected and executed), `subpages` (`none`|`same`|`new`|`both` — sub-page behavior in reuse mode). Without `new` or `from`, reuse is off and exploration runs as before.
  ```bash
  explorbot explore /checkout --max-tests 10 --configure="new:25%"
  explorbot explore /dashboard --max-tests 8 \
    --configure="new:50%;priority=critical,high;pick_by=random"
  explorbot explore /reports \
    --configure="from=output/plans/reports_v2.md;new:0%"
  explorbot explore /admin --max-tests 5 --configure="new:25%;subpages=none"
  ```
- **`explorbot explore --dry-run`** — Preview a run without executing tests. Picked old tests and newly-planned tests are marked `skipped`; the planner still runs (so you see what it would propose) but no tester actions hit the page and the plan file is not modified.
  ```bash
  explorbot explore /dashboard --max-tests 10 --configure="new:25%" --dry-run
  ```

### New TUI Commands
- **`/explore --configure <spec>`** — Same reuse spec as the CLI option above. Lets you re-run a previously saved plan, blend in fresh AI-planned scenarios, and order picks by priority/random/file index — all from inside the TUI.
  ```
  /explore --configure "new:25%"
  /explore --configure "new:50%;priority=critical,high;pick_by=random"
  /explore /admin --configure "from=output/plans/admin.md;new:0%"
  ```
- **`/explore --dry-run`** — Preview which old picks and newly-planned tests would run, without spending tester time.
  ```
  /explore --configure "new:25%" --dry-run
  ```

### Changes
- [Explore] Reuse mode prints a per-phase preview during a run: a `Picked old tests (N):` block lists the selected old picks with priority and OLD label after picking and before the tester executes, and a `Planner added N new test(s) [style=…] for <url>:` block fires after each planning round, before the new tests are run. End-of-run results table now sorts by execution time and gains an `Origin` column (OLD/NEW) when reuse was used.
- [Pilot] Provenance check tightened: the entity cited as proof of a create/edit scenario must appear by name in `<notes>` or `<session_log>` tool inputs for THIS run. A record matching the goal by text alone but missing from the session is treated as a stale leftover and the verdict is `fail`. Same when no `fillField`/`type`/`select`/`click` on a target ran.
- [Tester] When creating, editing, or deleting a named entity, the AI is now instructed to include the entity's identifier verbatim in `record({ notes: [...] })` — Pilot uses these notes to confirm provenance.
- Plan file parser: priority is now read correctly from multi-line `<!-- test \n priority: X \n -->` blocks (the format the saver actually writes). Previously every test loaded from a saved plan defaulted to `normal` priority because the parser only looked for `priority:` on the same line as the opening `<!-- test`.

## 2026-05-07

### Configuration
- **`ai.agents.tester.progressCheckInterval`** — How often (in iterations) the Pilot reviews tester progress. Default lowered from `5` to `3`, so stuck patterns are caught sooner.

### Changes
- [Reporter] Tests now end with a dedicated **Verification** step that bundles the Pilot's verdict line, the final URL, the final screenshot, and any A11Y / UX findings. Previously these were spliced into mid-test notes, making it hard to tell the verdict from incidental observations.
- [Reporter] Navigation notes now read `Navigated to <page title>` (falling back to `h1`/`h2` when the title hasn't changed) with the URL placed in the step log, so report rows are scannable instead of long URL strings.
- [Reporter] Testomat.io runs are now created with `configuration.exploratory = true` so they're tagged as exploratory in the dashboard.
- [Tester] System prompt and initial scenario block are now sent with Anthropic prompt-caching markers. The Usage panel in the TUI shows `(N cached, X%)` next to each model's token count so cache hit rate is visible at a glance.
- [Tester] When the tester returns to a URL whose UI map was already produced earlier in the session, the research call is skipped and a one-line reminder is injected instead — saves tokens and time on multi-page scenarios.
- [Pilot] When data the test needs to act on cannot be created automatically (Fisherman unavailable or precondition failed), the Pilot now uses the vision model to check whether the current page exposes a way to create that data. If it doesn't, the scenario is **skipped** with an explanation instead of being recorded as a failure.
- [Pilot] `requestVerification` on a `pass` verdict is now an English claim about the page (e.g. `New test suite "Foo" is visible in the suites list`), not CodeceptJS code. The Navigator translates the claim into assertions before they're baked into the generated spec.
- [Pilot] Recent-action history sent to the Pilot is now capped at 25 lines per page group; older lines are summarised as `[...N earlier action(s) omitted...]` so very long sessions no longer blow up the supervisor prompt.
- [Analyst] Session report rewritten: now feature-focused with `Coverage`, `What works`, `Defects`, `UX issues`, `Execution Issues` sections. Severity uses plain text tags `[High]` / `[Medium]` / `[Low]` (no emoji). The Analyst now runs on the agentic model.
- [Historian] Generated tests no longer include selectors that contain framework-generated dynamic IDs (`#ember42`, `#__next2`, etc.) — those IDs change every page load and would never match on rerun.
- [Explorer] The explore command now keeps a set of sub-pages whose exploration failed and skips them on subsequent picks, and stops after at most 30 sub-page attempts. Previously it could loop indefinitely on a candidate that kept failing.
- Experience Tracker: Skips writing actions and flows whose code uses dynamic framework IDs or `I.clickXY(...)` — captured experience is now restricted to selectors that have a chance of replaying.
- AI tools (`see`, `context`, `research`): tool outputs are now capped (4 KB ARIA, 6 KB HTML, 2 KB analysis, 4 KB research) with a `[...truncated; N chars omitted...]` marker. Stops large pages from eating the tester's context budget.
- AI tool feedback: When a click/action returns success but the URL, ARIA, and HTML are all unchanged, the tester is now told the locator likely matched a non-interactive ancestor and is instructed to re-locate (`xpathCheck`) or visually verify (`see`) before treating the call as a real success.
- I.* commands: The `faker` library (from `@faker-js/faker`) is now available inside `I.*` calls for generating test data, e.g. `I.fillField('Bio', faker.lorem.paragraphs(5))`.

## 2026-05-06

### Configuration
- **`reporter.markdown`** — Write a plain-text markdown report alongside the HTML report. Output goes to `output/reports/<mode>-<sessionName>-tests.md` (for example `explore-WiseFox42-tests.md`). Easy to paste into a PR description, chat thread, or CI summary. Default: `false` (opt-in).
- **`reporter.runGroup`** — Group successive Testomat.io runs under one heading. Default: `Explorbot YYYY-MM-DD` (today's date), so all sessions from one day appear together in the dashboard. Set to a string to override (e.g. `'Smoke Suite'`), or `null` to disable grouping. `TESTOMATIO_RUNGROUP_TITLE` from the environment, if set, takes precedence.

### Changes
- [Reporter] HTML reports are now written to a session-scoped filename (`<mode>-<sessionName>.html`, e.g. `explore-WiseFox42.html`) so successive runs no longer overwrite each other in `output/reports/`.
- [Tester] When a modal, dialog, or overlay is open above the page, the AI is told to scope all clicks, types, and locator lookups to elements inside it. Page navigation, filters, and tabs that share names with elements inside the overlay are no longer treated as actionable while it's open.
- URL matcher: Knowledge file URL patterns without a `?` now match the path even when the visited URL carries a query string. For example, the pattern `/login` now matches `/login?next=/dashboard`. Patterns that include `?` still match against the full URL with query.

## 2026-05-04

### Configuration
- **`ai.agents.analyst`** — Configures the end-of-session analyst that summarises a finished exploration into a markdown report. Set `enabled: false` to skip the report. Default: enabled.

### Changes
- **Session analysis report.** When an exploration finishes (and on TUI exit) Explorbot now prints a markdown summary clustered by root cause, with severity emoji for defects, a UX issues section, and an execution-issues section that explains in plain English why a verdict was unreliable. The same report is saved to `output/reports/<mode>-<session>.md` and, when Testomatio reporting is on, attached as the run description through the Testomatio reporter API.
- [Pilot] When a `pass` verdict has a verification assertion attached and the DOM check fails, the Pilot now asks the vision model whether the screenshot confirms the assertion. If neither the DOM nor the screenshot confirm it, the test is marked failed instead of silently continuing as before.
- [Pilot] Now told to pick verification assertions the DOM can actually express. For content the DOM can't reach (iframe text, canvas, custom widgets, Monaco/CodeMirror editors) it must target a stable landmark — the wrapping container, an ARIA role, the parent element — rather than literal text inside the widget.
- [Pilot] New-page reviews now include the last few successful tool calls so the Pilot's first reaction to a freshly loaded page is grounded in what the tester just did.
- [Researcher] Iframes are no longer treated as sections of a page. Each iframe is listed as a single row of type `iframe` inside the section that contains it, never used as a section's own container selector.
- [Captain] Dropped the always-on hint suggesting the user run `/research` after every command.
- [Navigator] Rules around `I.fillField` no longer enumerate specific editor frameworks. The guidance is now: `I.fillField` works for plain inputs, textareas, contenteditable, and rich/code editors transparently; if it doesn't, fall back to `I.type` into the focused element.
- Action: Failed CodeceptJS attempts no longer call the error's `fetchDetails()` callback before being reported. Errors propagate immediately, removing a hidden retry round-trip on every failure.
- Suggested-commands footer: Suggestions are now rendered as a column-aligned two-column block (`/command   description`) instead of stacked dim+yellow lines, so multi-suggestion blocks fit on far fewer terminal rows.
- ARIA diff output: The `removed:` section now lists each removed element by name, the same way `added:` does, with the top 10 entries shown and any overflow summarised as `+ N more interactive elements`. Previously the diff just printed a count like `removed: 2 interactive elements`, which hid which controls vanished.

## 2026-04-29

### Configuration
- **`ai.agents.historian.screencast`** — Record a `.webm` screencast for every scenario the Historian saves. Set to `true` for defaults, or pass `{ size: { width, height }, quality }` to control resolution and encoding quality. Default: `false`.

### Changes
- [Historian] Records a screencast per scenario when `historian.screencast` is enabled. Videos are saved to `output/screencasts/<plan>-<n>-<scenario>.webm` with chapter markers that show the AI's per-step explanation as the run plays back. The end-of-run output lists the screencast files alongside generated tests so users can open them directly.
- [Reporter] Test entries now carry the real wall-clock duration (`time`) and per-note durations instead of always reporting `0`. Testomat.io runs and JSON reports show actual timings.
- Long plan, scenario, or state names no longer crash file writes. Generated test files, screencasts, and state captures are now truncated with a stable hash suffix (`my_very_long_title_a1b2c3d4.spec.ts`) so they always fit within filesystem name limits.
- Playwright upgraded to 1.59. The `ariaSnapshot({ forAI: true })` call has been replaced with `ariaSnapshot({ mode: 'ai' })` to match the new API.

## 2026-04-26

### Changes
- **Generates Playwright tests.** Every run is now saved as a runnable test — Playwright (`.spec.ts`) or CodeceptJS (`.js`). Set `ai.agents.historian.framework: 'playwright'` to get Playwright output. The spec uses the actual `page.locator(...)` calls executed during the run, each action wrapped in `test.step`, with `expect(...)` assertions for what the Pilot verified. Run it with `npx playwright test`. See [Automated Tests](docs/guides/automated-tests.md).
- [Historian] Each step in the generated test is wrapped in `await test.step('<explanation>', …)` (or `Section('<explanation>')` for CodeceptJS), labelled with the AI's own description.
- [Historian] `test.beforeEach` / `Before` calls `goto(startUrl)` and replays the `wait` / `waitForElement` knowledge declared for that URL.
- [Historian] Failed scenarios become `test.skip(...)` / `Scenario.skip(...)` with a `// FAILED:` comment; unfinished ones become `test.fixme(...)` / `Scenario.todo(...)` stubs. The file always runs.
- [Historian] Duplicate `expect(...)` assertions are dropped when the Pilot re-verifies the same condition.
- [Provider] AI request timeout no longer fires while Explorbot is paused on user input (e.g. `askUser`). The 30 s timer pauses while the controller reports awaiting input and resumes after the user replies.
- [Tester] Tests that have already finished ignore late state changes, tool calls, and Pilot reviews, so the final report no longer collects post-verdict notes.
- [Pilot] Verification failures and reset allow/veto decisions are logged at substep level instead of being added to test notes.
- Next-step suggestions: every command (`plan`, `explore`, `learn`, `/plan:save`, `/add-rule`) closes with a consistent labeled block listing the artifact path and `re-run` / `run all` / `run range` / `reload` commands. Paths are printed relative to the working directory.
- Telemetry: each test run is wrapped in a single root span so all tool calls, Pilot reviews, and Historian writes group under one Langfuse trace.

## 2026-04-24

### New CLI Options
- **`explorbot clean tests`** — Added a `tests` target that wipes the generated test files under `output/tests/` without touching experience or state caches.
  ```bash
  explorbot clean tests
  ```
- **`EXPLORBOT_NO_BANNER`** — Environment variable that suppresses the `⛵ Explorbot v…` banner printed before every command. Useful when piping CLI output into another process.
  ```bash
  EXPLORBOT_NO_BANNER=1 explorbot plan /login
  ```

### New TUI Commands
- **`/clean tests`** — Inside the TUI, clean the generated test directory without touching other artifacts.
  ```
  /clean tests
  ```

### Configuration
- **`ai.agents.historian.framework`** — Selects the output format for generated test files. Set to `'playwright'` to emit real `@playwright/test` `.spec.ts` files (with `test.describe`, `test.beforeEach`, `expect()` assertions) recorded from actual Playwright calls at runtime. Default: `'codeceptjs'`.

### Changes
- **`explorbot rerun`** — Running rerun on a Playwright spec (`.spec.ts` / `.spec.js`) now exits with a clear message pointing at `npx playwright test <file>` instead of attempting to execute the file through the CodeceptJS rerunner.
- [Historian] Generated scenarios can now be emitted as Playwright tests. When `historian.framework` is `'playwright'`, each test run records real Playwright method calls (clicks, fills, presses, navigations) through the browser's tracing API and renders them as native `page.locator(...).click()` / `expect(page)...` code, instead of translating CodeceptJS steps.
- [Historian] Experience files are no longer written for failed or skipped tests. Previously every run appended steps regardless of outcome, which polluted pages with broken recipes.
- [Historian] Flow recipes are now written through an AI curation pass that drops noise steps, negative/error-verifying scenarios, and duplicates of recipes already present for the same page. Previously every session's steps were saved after a per-step usefulness filter.
- [Pilot] When deciding `pass`, the Pilot must now propose a concrete CodeceptJS assertion that proves the scenario goal. The system runs the assertion, refuses to pass if it does not match the page, and bakes the resulting `expect(...)` straight into the generated Playwright spec so generated tests always ship with real verifications.
- [Pilot] Now reviews every `reset()` call from the tester. The Pilot can veto resets that would wastefully restart after a flow already succeeded (creating duplicates) and can fail the test outright when it detects a reset loop (same failure mode after two resets). The `reset` tool description itself now warns the AI that reset is destructive and a last resort.
- [Pilot] Added detection for UI-thrashing: consecutive successful actions that only toggle layout/filters/tabs without advancing the scenario's data now trigger guidance to move toward the actual mutation or verification.
- [Navigator] Dismisses unexpected popups automatically when a click is intercepted or an element becomes unexpectedly hidden/disabled. Tries clicking outside the dialog, pressing Escape, and Cancel/Close buttons before giving up.
- [Navigator] When every proposed code block fails, Navigator now loops once more with all failures fed back to the model (and full HTML on the retry), instead of stopping after the first unsuccessful batch. Successful navigation now waits for the load state and URL transition before declaring success, which removes false positives on slow apps.
- [Navigator] Saves successful multi-step navigations as `## FLOW:` recipes in the experience file (e.g. "reach /settings/billing from /settings"), with `I.amOnPage` lines stripped, so they can be reused by later runs.
- [Navigator] Added output rules that forbid appending `I.amOnPage` after a form submission (it cancels the in-flight navigation), forbid `:has-text(...)` inside `seeElement`/`dontSeeElement` locators, and forbid emitting the same assertion in two different shapes (`I.see(text, locator)` + `seeElement(locator:has-text(text))`).
- [Navigator] Replaced the "use `I.type` for Monaco/rich text editors" guidance with the opposite rule: `I.fillField` handles plain inputs, textareas, contenteditable, and rich/code editors (Monaco, ProseMirror, CodeMirror, TipTap, Quill, Draft, Slate) transparently. `I.type` is reserved for cases with no locator at all.
- [Researcher] Loading pages are now detected and waited for instead of being classified as errors. If an ARIA progressbar/`[busy]` is visible, or the heading mentions "loading", or the body is tiny, the researcher waits up to the configured timeout (retrying up to 3 extra seconds) before continuing with a best-effort snapshot. Only real HTTP error titles (404, 500, …) still throw `ErrorPageError`.
- [Planner] When a run was started with a focus area (`--focus`/trailing positional arg), subsequent planning rounds now stay inside that feature and generate more scenarios for it, instead of switching to whichever unrelated feature had the least coverage.
- [Tester] Reset, finish, and completion reviews now run the Pilot's follow-up assertion against the page before committing the verdict, so a `pass` verdict always has an assertion attached to the generated test.
- Experience Tracker: `## FLOW` recipes are now supplied pre-formatted by the caller (Historian, Navigator). Duplicate flow bodies are skipped on write, so repeated runs no longer append identical recipes.
- State/context size: tool results stored in the conversation are now progressively compacted — older tool results drop their `htmlParts` diff, trim their ARIA diff, and remove iframe HTML, keeping only the last few raw. Large sibling runs (>50 elements of the same role) in the ARIA snapshot are collapsed to 5-at-each-side with a "N similar items omitted" placeholder, and diff html parts are capped per part and collapsed when the whole diff exceeds the budget.
- Browser: Default Playwright action timeout raised from 1 s to 3 s, reducing spurious timeouts on mid-speed apps.
- AI Provider: When a model returns an empty response because output was truncated at `maxTokens`, the provider now raises a clear context-length error naming the fix ("Increase maxTokens or use a model with higher output capacity") instead of silently returning nothing.

## 2026-04-21

### Changes
- Reporter: Testomatio run titles now describe the session instead of being empty — e.g. `Explorbot session https://app.example.com/settings focus: "billing" at 2026-04-21T09:15`. Override with the `TESTOMATIO_TITLE` env var.
- [ExploreCommand] When a planning style fails mid-run, explore now re-visits the starting page and retries the planner once before skipping that style. If the failure is an error page (404/500) exploration stops immediately instead of retrying against a broken page.
- [Researcher] When a page resolves to an error page that cannot be recovered, the researcher throws `ErrorPageError` so callers (explore, plan) halt instead of silently continuing on a dead page.
- [Researcher] If a single section (sidebar, form, header, etc.) fails during multi-section research, the researcher logs a warning and continues with the remaining sections instead of failing the whole page.
- [Historian] Generated CodeceptJS scenarios and recorded experience no longer include `I.clickXY(x, y)` steps. Coordinate clicks are not reusable across runs, so they're dropped when persisting the session.
- Fixed a crash at the start of every test (`requestStore?.onFailedRequest is not a function`) introduced by the prior release; the tester's failed-network-request listener now attaches correctly.

## 2026-04-20

### Changes
- [Planner] No longer proposes scenarios that delete, remove, or archive data the test did not itself create. Destructive scenarios must now create a disposable target first and then act on that target. The resource represented by the current page URL is treated as "under test" and is never proposed for deletion — preventing cascades where deleting the focal item breaks every later scenario that starts on the same URL.
- [Tester] Honors the same data-protection rule at execution time: refuses to delete pre-existing items and never destroys the resource owned by the current URL, in addition to the existing session-name allowlist.

## 2026-04-18

### New CLI Options
- **`explorbot compact [target]`** — Compact stored experience files. With no target, sweeps all files (merging similar URLs first, then compacting). Pass a filename or URL substring to narrow the scope. Large files run through the AI compactor; recent files get a quality-review pass that drops low-value sections.
  ```bash
  explorbot compact                                 # full sweep (merge + compact)
  explorbot compact /login                          # only files for URLs matching /login
  explorbot compact abc123.md                       # one specific file
  explorbot compact --dry-run                       # preview without running AI or writing
  explorbot compact --no-merge                      # skip the cross-URL merge step
  ```
- **`explorbot experience [filter] [index]`** — List stored experiences grouped by URL, with a short tag per file (A, B, …) and a numbered section list. Pass a URL substring to filter, or a tag like `A1` to print that section's content. Add `--recent`/`--old` to restrict to files modified within / older than 30 days.
  ```bash
  explorbot experience                              # list everything
  explorbot experience /login                       # only URLs matching /login
  explorbot experience A1                           # print section 1 of file A
  explorbot experience --recent                     # only files modified in the last 30 days
  explorbot experience --old                        # only files older than 30 days
  ```
- **`explorbot explore --focus <feature>`** — Pass a focus area up-front instead of relying on the trailing positional argument. When set, explore skips the follow-up auto-planning loop and only runs the focused plan.
  ```bash
  explorbot explore --focus checkout                # focused run only
  ```

### New TUI Commands
- **`/compact [target]`** — Same behavior as the CLI command, inside the TUI.
  ```
  /compact
  /compact /login
  /compact --dry-run
  /compact --no-merge
  ```
- **`/experience [filter] [index]`** — List or expand stored experiences inside the TUI.
  ```
  /experience
  /experience /login
  /experience A1
  /experience --recent
  ```

### Changes
- Suggested next-step output from every command is now rendered as a clearly labeled `Suggested:` block, with each item shown on its own line prefixed by `/` (TUI) or `explorbot ` (CLI). Replaces the previous one-line-per-suggestion hint format.
- [Tester] Console errors and failed network requests (HTTP 4xx/5xx responses to XHR/fetch) are now captured automatically during a test run and attached as failure notes on the task. Previously these were not surfaced.
- [Pilot] The stuck-check briefing the pilot receives now includes a count and sample of console errors and recent failed network requests, so the pilot can reason about backend/JS failures when deciding whether to reset, retry, or stop.
- Experience Tracker: Experience files now use `## FLOW: <title>` for multi-step recipes and `## ACTION: <title>` for single-step snippets. Titles are normalized to lowercase-first imperative phrases. When read for AI prompts, sections are rendered as `## HOW to <title> (multi-step|single-step)` so the model sees natural instructional phrasing. Previous formats (`SUCCEEDED:` / `Successful Flow:`) are no longer written.
- Experience Tracker: New table-of-contents API lets callers list stored experience grouped by file tag and expand any section by tag + index, without having to read raw files.
- Experience Compactor: The compaction flow now runs three passes — strip non-useful sections (empty, dynamic-locator, verification-only titles), AI quality review for files modified within the last 30 days, and AI compaction for anything still over the size threshold. Cross-URL merging across similar URLs is part of the default full sweep and can be skipped with `--no-merge`. Progress is logged per file.

## 2026-04-17

### Configuration
- **`ai.agents.researcher.focusSections`** — List of CSS selectors that narrow research to a specific element when present on the page. If any selector matches, the researcher maps only that element instead of the whole page — useful for apps that open a focused panel (modal, drawer, detail view) on top of the main layout.
  ```javascript
  ai: {
    agents: {
      researcher: {
        focusSections: ['[role="dialog"]', '.drawer-open', '#focused-panel'],
      },
    },
  }
  ```

### Changes
- [Tester] Detects modals and dialogs that appear mid-test and extends the page UI map with their controls — including overlays that don't expose `role="dialog"` (a "Close X" button is enough to recognize them), so the next tool call has selectors for the overlay.
- [Researcher] New overlay analysis appends a section for each newly opened dialog/modal under the page's "Extended Research" heading and caches the result, so revisiting the same page skips the work.
- ExploreCommand: The "Generated:" hints printed at the end of an explore session now list only the test files written during this run, not every file already sitting in `output/tests/`.
- [Researcher] When the model's response gets truncated by context limits, the researcher now retries by splitting research into one request per section (focus, main, sidebar, etc.) and merging the results, instead of a single focused-retry prompt.
- [Researcher] Honors the new `focusSections` config — if any configured CSS selector is present on the page, the researcher limits its UI map to that element rather than the full page.
- [Tester] Past experience is no longer inlined into every tester turn. Instead, a compact table of contents (file tags plus section headings) is injected, and the agent fetches specific sections on demand via the new `learn_experience` tool. Cuts tester token usage on pages with accumulated experience.
- [Pilot] Receives the same experience table of contents when tools are enabled and can pull full sections via `learn_experience`.
- [Captain] The interactive web mode now exposes the `learn_experience` tool alongside `see`, `context`, and `visualClick`, so TUI-driven sessions can read past experience on demand.
- [Planner] Rewrote the `normal`, `curious`, and `psycho` planning styles to rank scenarios by outcome strength: **data change > state change > UI-only**. Normal style now asks for complete commit flows over "form appears" checks, curious style treats an untested control as covered only when the scenario built around it reaches a data or state change (and refuses to merge a variation with a dismissal ending), and psycho style now attacks every reachable control in the same scenario with a different strange value instead of isolating one control per scenario.
- Experience Tracker: New `getExperienceTableOfContents` / `getExperienceSection` API backs the TOC-based experience flow; sections are addressed by a short file tag (A, B, ...) and a 1-based section index.

## 2026-04-15

### CLI Changes
- Removed redundant aliases: `sail`, `add-knowledge`, `bosun`, `rules:add`. Use `start`, `learn`, `drill`, `add-rule` instead (both on the CLI and inside the TUI).
- **Replaced `extract-styles` with `extract-rules <agent>`** — extracts the full built-in rules tree for an agent, including any planning styles under the `styles/` subdirectory, into `./rules/<agent>/`. Styles are just rules in a subdirectory, so there is now a single extraction command.
  ```bash
  explorbot extract-rules planner              # extracts rules + styles to ./rules/planner/
  explorbot extract-rules planner -d ./my-rules # custom target directory
  ```
- The `explore` command description no longer labels it as "legacy command".

### TUI
- Task pane can now be scrolled with **Ctrl+Up / Ctrl+Down** from anywhere, including while the input prompt is active.
- `/test N` and `explorbot test N` now refer to the test's displayed index in the task pane (counted over all enabled tests, including finished ones), so `/test 1` always runs the test labeled "1." regardless of which tests have already completed.

### Changes
- [Planner] `explorbot plan` now prints a summary of already-implemented automated tests for the target URL and the new scenarios it generated, each with priority. Suggested next-step commands include `rerun` entries pointing at the existing test files so users can re-run automated coverage alongside running new tests.
- [Planner] Existing automated tests for the current URL are now passed to the AI as an explicit `<existing_automated_tests>` block, so newly generated scenarios no longer duplicate tests that are already implemented.
- [Planner] Automated test discovery now uses `@codeceptjs/reflection` to parse test files and match them to the current URL via the `Before` hook's `I.amOnPage(...)`, replacing the previous directory-wide scenario scan.
- [Planner] Re-running `/plan` now preserves the displayed indices of existing tests. Previously, finished tests were moved to the end of the list and newly generated scenarios took over their numbers; tests now keep their original position and new ones are appended.
- [Navigator] Added strict navigation constraints: must stay on the same origin, must never rewrite or spoof the URL via `executeScript`/history API/location tricks, and must treat redirects to `/login`, `/sign_in`, `/auth`, etc. as an authentication requirement — logging in with credentials from knowledge or asking the user — rather than an obstacle to bypass.
- [Tester] The `form` tool now suggests `I.pressKey("Enter")` as an alternative submission path when a plain `click()` would otherwise be used.
- [Rerunner] Automatically loads the Testomatio CodeceptJS reporter plugin during rerun sessions, so rerun results are reported to Testomatio when configured. Bash tool execution logs now include the trace directory for easier debugging.

## 2026-04-13

### New CLI Commands
- **`explorbot runs [file]`** — List generated test files or preview steps for a specific file.
  ```bash
  explorbot runs                                    # list all test files
  explorbot runs output/tests/suite.js              # preview steps without executing
  ```
- **`explorbot rerun <file> [index]`** — Re-run generated tests with AI-powered auto-healing. When a step fails, the Rerunner agent diagnoses the issue and fixes it.
  ```bash
  explorbot rerun output/tests/suite.js             # run all tests in file
  explorbot rerun output/tests/suite.js 3           # run test #3 only
  explorbot rerun output/tests/suite.js 1-5         # run tests 1 through 5
  explorbot rerun output/tests/suite.js 1,3,7       # run specific tests
  ```

### New TUI Commands
- **`/runs [file]`** — List generated test files or preview steps for a specific file.
  ```
  /runs
  /runs output/tests/suite.js
  ```
- **`/rerun <file> [index]`** — Re-run generated tests with AI auto-healing inside the TUI session.
  ```
  /rerun output/tests/suite.js
  /rerun output/tests/suite.js 3
  /rerun output/tests/suite.js 1-5
  ```

### Configuration
- **`ai.agents.rerunner`** — Configure the Rerunner agent. Available options: `healLimit` (max heal attempts), `ariaSnapshotLimit`, `recipes` (custom heal recipes). Default: built-in defaults.

### Changes
- [Rerunner] New agent that re-runs generated test files, detects failures, and auto-heals broken steps using AI
- [Planner] Now detects scenarios that already exist in generated test files and skips them — avoids duplicating tests across planning sessions
- [Pilot] Smarter precondition handling — skips creating test data when the scenario itself creates items or when data already exists on the page
- [Historian] Generated test files now include knowledge-based setup (wait times, waitForElement) in the Before hook
- [Historian] Can rewrite test files with healed steps from the Rerunner
- After exploration finishes, generated test file paths and rerun commands are printed

## 2026-04-09

### New CLI Options
- **`--focus <feature>`** — Focus test planning on a specific feature. Replaces the positional `[feature]` argument on the `plan` command.
  ```bash
  explorbot plan /login --focus authentication
  explorbot plan /dashboard --focus "user profile"
  ```

### New TUI Commands
- **`/plan --focus <feature>`** — Focus test planning on a specific feature area.
  ```
  /plan --focus authentication
  /plan --focus "form validation"
  ```

### Configuration
- **`dynamicPageRegex`** — Custom regex to identify dynamic URL segments (e.g., IDs) in your application. When set, URLs matching this pattern are treated as template parameters during plan deduplication. Default: none (built-in patterns for numeric IDs, UUIDs, ULIDs, and hex IDs are always active).

### Changes
- [Planner] Pages with similar content are now detected and skipped during planning, even when URLs differ — prevents duplicate plans for pages like `/users/123` and `/users/456`
- [Planner] Dynamic URL segment detection expanded to recognize UUIDs, ULIDs, hex IDs, and short mixed alphanumeric segments
- [Researcher] Element annotation now uses ARIA snapshot refs (`e3`, `e15`) instead of numeric indices for more stable element tracking
- [Tester] Form tool now auto-recovers when a command accidentally navigates into an iframe — switches back to the main frame automatically

## 2026-04-07

### Configuration
- **`web.url`** — Simplified way to set the application URL. Replaces `playwright.url` for common use cases. Explorbot resolves `web.url` to `playwright.url` automatically. Default: none.
- **`api.bootstrap`** — Async hook function called before API tests start. Receives `{ headers, baseEndpoint }` context, can return updated headers. Default: none.
- **`api.teardown`** — Async hook function called after API tests finish. Receives same context as bootstrap. Default: none.

### Changes
- [Planner] Duplicate scenario prevention improved — all existing test titles are now listed explicitly when expanding plans
- [Curler] `verifyStructure` tool now returns the actual response shape on success, helping write correct `verifyData` assertions
- [Curler] `verifyData` tool now uses `response` variable instead of `data` for clarity — `response` is the full parsed JSON body
- API tester now falls back to `explorbot.config.*` files when no `apibot.config.*` is found, allowing a single shared config

## 2026-04-06

### New CLI Commands
- **`explorbot learn [url] [description]`** — Add domain knowledge for URLs. Replaces `knows:add`.
  ```bash
  explorbot learn                                    # interactive mode
  explorbot learn /login "Use admin credentials"     # add directly
  ```
- **`explorbot clean [target]`** — Clean specific file categories instead of generic `--type` flag. Available targets: `states`, `research`, `plans`, `experiences`, `output`. Without a target, cleans `output` and `experiences`.
  ```bash
  explorbot clean                  # clean output + experiences (default)
  explorbot clean states           # clean page state files only
  explorbot clean research         # clean research cache only
  explorbot clean plans            # clean test plans only
  ```

### New TUI Commands
- **`/learn [note]`** — Add knowledge for the current page. Replaces `/know`. Without arguments, opens interactive form.
  ```
  /learn
  /learn Test user: test@example.com
  ```
- **`/clean [target]`** — Clean files by category. Supports same targets as CLI: `states`, `research`, `plans`, `experiences`, `output`.
  ```
  /clean
  /clean research
  ```

### Changes
- Knowledge files now support variable interpolation: `${env.VARNAME}` for environment variables and `${config.path}` for values from `explorbot.config.js`. This keeps secrets out of knowledge files.
- Page state files (HTML, ARIA, screenshots, logs) are now stored in `output/states/` subdirectory instead of directly in `output/`.
- Dead loop detection is now more sensitive — detects repeated navigation patterns earlier.
- [Researcher] Research summary now separates main and extended research sections, and hides empty sections.
- npm publish workflow added for automated package releases on version tags.

## 2026-04-02

### Configuration
- **`api.baseEndpoint`** — Base URL for API requests used by the Fisherman agent. Default: same as `playwright.url`.
- **`api.spec`** — Array of OpenAPI spec file paths or URLs. Fisherman uses these to learn request formats before making API calls.
- **`api.headers`** — Custom headers to include in all API requests (e.g., API keys, auth tokens).
- **`ai.agents.fisherman`** — Configuration for the Fisherman agent. Set `enabled: true` to activate without full API config.

### Changes
- [Fisherman] New agent that prepares test data via API requests before tests run. Automatically discovers endpoints from captured XHR traffic or OpenAPI specs, authenticates using browser cookies, and creates items needed by test scenarios.
- [Pilot] Now calls `precondition()` before each test to declare what data must exist. When Fisherman is available, data is created automatically via API; otherwise preconditions are noted for manual setup.
- [Captain] Completes commands faster — after a successful action, if the page diff confirms the goal, finishes immediately instead of running extra verification steps.
- [Navigator] Rules for output format, multiple locators, and verification actions moved from inline code to external markdown rule files under `rules/navigator/`.
- [Researcher] Rules for UI map tables, section maps, screenshot maps, and list element indexing moved to external rule files under `rules/researcher/`.
- [Planner] When a feature focus is specified, all proposed scenarios must relate directly to it. Feature directive is now injected into the system message for stronger adherence.
- [Explorer] Automatically captures XHR/fetch write requests (POST, PUT, PATCH, DELETE) from the browser. Captured requests are saved to `output/requests/` and used by Fisherman to discover API endpoints and auth headers.
- Explore command now saves multi-plan output correctly — each sub-page plan is preserved as a separate suite in the saved markdown file, and results table shows which plan each test belongs to.
- TUI autocomplete redesigned — now shows descriptions alongside commands, displays argument hints after typing a command, supports fuzzy/substring matching, and uses cursor-aware replacement instead of replacing the full input line.
- TUI input now supports Ctrl+A/E (home/end of line), Ctrl+W (delete word back), Ctrl+U/K (delete to line start/end), Ctrl+Delete (delete word forward), and Escape to dismiss autocomplete.

## 2026-03-31

### New CLI Commands
- **`explorbot plan:load <planfile> [index]`** — Display a saved plan file as a table, or view details of a specific test by index.
  ```bash
  explorbot plan:load plan.md            # show all tests in table
  explorbot plan:load plan.md 3          # show details for test #3
  ```
- **`explorbot shell <url> <command>`** — Navigate to a URL, execute a single CodeceptJS command, and exit. Useful for quick one-off browser interactions.
  ```bash
  explorbot shell /login "I.see('Welcome')"
  explorbot shell /dashboard "I.click('Settings')"
  ```

### New TUI Commands
- **`page.*` commands** — Execute raw Playwright page commands directly in TUI alongside existing `I.*` commands.
  ```
  page.click('.my-button')
  page.fill('#email', 'test@example.com')
  await page.locator('.item').count()
  ```

### Configuration
- **`ai.agents.researcher.errorPageTimeout`** — Seconds to wait for an error page to recover before giving up. Researcher retries with exponential backoff during this window. Default: `10`. Set to `0` to disable.
- **`reporter.html`** — Force HTML report generation even when Testomatio is configured. When set, reports are generated to both Testomatio and local HTML. Default: `false`.

### Changes
- [Researcher] Error pages now trigger a retry with exponential backoff instead of immediately returning an error — pages that load slowly or redirect are given time to recover
- [Researcher] Cached research results are now clearly marked as potentially stale, prompting refresh when issues are noticed
- [Researcher] UI map now requires every element with an `eidx` attribute to be included, even icon-only elements without text
- [Researcher] Sections can no longer be named "Focus" or "Focused" — they must describe their content (e.g., "Detail", "Modal", "Form")
- [Researcher] New "Focused section" detection — automatically identifies the user's primary interaction area (dialogs, main content) using AI declaration, ARIA analysis, and visual fallback. Focused sections are marked in research output.
- [Researcher] Deep analysis prioritizes expandable elements from the focused section and deduplicates expanded sections with the same container
- [Researcher] Deep analysis skips hover probing for coordinate-based clicks where hover would miss the target
- [Pilot] Verdict review now provides concrete guidance when requesting continuation — tells Tester exactly what to verify, retry, or complete next
- [Pilot] Session log now includes executed code, targeted element HTML, and skipped fallback attempts for each action — enabling detection of wrong-element clicks
- [Pilot] New detection rules for logically wrong successes: mismatched executed vs intended commands, text sent to wrong elements, and unrelated ARIA changes after actions
- [Pilot] Navigation awareness — compares current URL to start URL and flags suspicious outer-page or outer-site navigation
- [Pilot] Already-achieved state detection — recognizes when the scenario goal is already met and adapts instead of repeating the same action
- [Pilot] Complex component guidance — instructs Tester on search-and-select dropdown sequences and generic trigger mismatches
- [Pilot] Removed standalone verification via Navigator — continuation guidance now directs Tester to verify within the test flow
- [Planner] Focused research sections are highlighted to concentrate test generation on the user's primary interaction area first
- [Planner] Previously tested flows are now presented with discovery annotations, and curious style avoids re-proposing covered flows
- [Planner] Normal style now considers re-testing important previously tested flows for regression coverage with input variations
- [Tester] Click tool now enforces that all commands in the fallback array target the same element — mixing different elements in one click call is rejected
- [Tester] File paths in `<available_files>` are now relative to the project directory instead of absolute
- [Tester] Removed standalone final review — all test verdicts now go through Pilot
- [Tester] Major page changes (50+ ARIA elements added/removed) trigger a suggestion to check iframe content and HTML parts
- Click disambiguation now tries `elementIndex` option first before falling back to XPath, improving reliability with framework-rendered lists
- Explore command now shows test index numbers and source plan names in the results table, and prints the saved plan path with a re-run command
- Plan file loading improved — searches current directory before falling back to plans directory, and auto-appends `.md` extension
- [Explorer] Playwright `page.*` commands are now supported in the action executor alongside CodeceptJS `I.*` commands
- [Explorer] CodeceptJS steps and store listeners are now properly initialized, enabling `step.opts()` for element index selection

## 2026-03-29

### New CLI Options
- **`--max-tests <count>`** — Limit the number of tests to run during exploration or freesail. Stops after the specified count is reached.
  ```bash
  explorbot explore /dashboard --max-tests 5
  explorbot freesail /app --max-tests 10
  ```
- **`-a, --append`** — Add tests to an existing plan file instead of replacing it. Loads the saved plan before generating new scenarios.
  ```bash
  explorbot plan /login -a
  explorbot plan /login --append
  ```

### New CLI Commands
- **`explorbot extract-styles <agent>`** — Extract built-in planning styles to `rules/<agent>/styles/` for customization. Edit the generated markdown files to change how the Planner generates test scenarios.
  ```bash
  explorbot extract-styles planner              # extracts to rules/planner/styles/
  explorbot extract-styles planner -d ./styles  # custom target directory
  ```
- **`explorbot add-rule [agent] [name]`** — Create a rule file for an agent. Opens an interactive TUI form when called without arguments.
  ```bash
  explorbot add-rule researcher check-tooltips
  explorbot add-rule tester wait-for-toasts --url '/admin/*'
  explorbot add-rule                              # interactive mode
  ```

### New TUI Commands
- **`/rules:add`** (alias: `/add-rule`) — Create a rule file for an agent interactively from TUI.
  ```
  /add-rule researcher check-tooltips
  /rules:add tester slow-forms
  ```
- **`/explore --max-tests <n>`** — Limit the number of tests during exploration.
  ```
  /explore --max-tests 5
  ```
- **`/freesail --max-tests <n>`** — Limit the number of tests during autonomous exploration.
  ```
  /freesail --max-tests 10
  /freesail --deep --max-tests 20
  ```

### Configuration
- **`ai.agents.<name>.rules`** — Load markdown rule files per agent from `rules/<agent>/` directory. Supports URL-pattern matching for page-specific rules. Default: `[]`.
- **`ai.agents.planner.styles`** — Now takes an array of style names (e.g., `['normal', 'curious', 'psycho']`) instead of a key-value map. Styles are loaded from `rules/planner/styles/` as markdown files.
- **`reporter.enabled`** — Enable HTML test reports without requiring Testomatio. Generates reports to `output/reports/`. Default: `false` (enabled automatically when `TESTOMATIO` env var is set).

### Changes
- [Tester] Pilot can now extend test execution up to 2 additional rounds when the initial iteration limit is reached but the test is not yet complete
- [Tester] Tests are stopped after 5 consecutive empty AI responses instead of running until max iterations
- [Pilot] "Skipped" verdict now also covers systematic execution failures (repeated LLM errors, tool crashes unrelated to the scenario)
- [Pilot] Only the last few actions before finish/stop are considered verification evidence — older verify results are ignored
- [Pilot] Test summaries no longer start with "scenario goal achieved/not achieved" — they describe what happened
- [Pilot] Prefers exploring the current page before suggesting navigation to another page
- [Planner] Default style order changed to normal → curious → psycho (curious now runs before psycho)
- [Planner] Tests that create, update, or delete data are prioritized over UI-only interactions (view switching, filtering, pagination)
- [Planner] Experience flows are deduplicated and trimmed before planning — removes empty sections and limits blockquotes per section
- [Planner] `/plan --append` removed from TUI (use CLI `explorbot plan -a` instead)
- [Researcher] Similar pages reuse cached research via HTML fingerprint matching, skipping re-analysis when the page structure hasn't changed
- [Researcher] Error pages are detected early and short-circuited without running the full research pipeline
- [Researcher] Container CSS validation improved — multi-part selectors like `div.static nav` are simplified to their first segment; bare tag selectors are rejected
- [Navigator] Delayed redirects are now detected — waits 1 second and rechecks after initial navigation appears to fail
- [Historian] Test steps are verified by AI before saving to experience — filters out unstable locators, duplicates, and trivial navigation
- [Historian] Generated CodeceptJS code is saved for all test results (not just successful ones)
- [Reporter] HTML reports generated locally when `reporter.enabled` is true, even without a Testomatio account
- [Reporter] Last screenshot is attached to the final test step in reports
- Click and form tools now auto-disambiguate when multiple elements match — uses AI to pick the correct element by XPath
- Planning styles moved from hardcoded code to `rules/planner/styles/` markdown files — extract and edit them with `explorbot extract-styles planner`

## 2026-03-22

### New CLI Commands
- **`explorbot api plan <endpoint>`** — AI-powered API testing. Generate test plans for API endpoints and execute them.
  ```bash
  explorbot api init                          # initialize API testing project
  explorbot api plan /users                   # generate test plan for endpoint
  explorbot api plan /users --style curious   # use a specific planning style
  explorbot api test plan.md                  # run tests from plan
  explorbot api test plan.md 1-3             # run specific tests
  explorbot api know /users "CRUD endpoint"  # add API knowledge
  ```

### New TUI Commands
- **`/debug`** — Toggle debug output on/off during a session.
  ```
  /debug
  ```

### Configuration
- **`ai.model`** — Now accepts Vercel AI SDK model instances directly (e.g., `groq('gpt-oss-20b')`) instead of requiring separate `ai.provider` and `ai.model` string. This enables mixing providers for different agents.
- **`experience.maxReadLines`** — Default increased from `50` to `100`.

### Changes
- [Provider] Simplified configuration — pass model instances directly instead of separate provider function and model string. `ai.provider` is no longer required. Each agent can use a model from a different provider
- [Provider] Multi-level context reduction on overflow — progressively trims tagged content, then compacts middle messages, instead of a single trim attempt
- [Tester] New `back()` tool to navigate to the previous page when accidentally navigated to a wrong page
- [Tester] New `exitIframe()` tool to leave iframe context instead of calling `I.switchTo()` directly
- [Tester] Captain can now interrupt running tests to pass, fail, or skip them via supervisor mode
- [Tester] Click failures now show error-specific suggestions (element not found vs timeout/overlay) and list matched elements when multiple are found
- [Tester] Visual confirmation from `see()` is now valid evidence for test results
- [Tester] `verify()` checks per-assertion duplicates instead of blocking all verifications after the first one
- [Tester] Pilot review triggers after 3 consecutive failures instead of only at fixed iteration intervals
- [Tester] Experience from previous sessions is now included in test execution context
- [Pilot] New "skipped" verdict for tests where the feature does not exist on the page
- [Pilot] Session log now groups actions by URL with page headings for clearer context
- [Pilot] Visual analysis from screenshots is now considered strong evidence for UI state
- [Pilot] Scenario goal takes priority over individual milestones when deciding pass/fail
- [Planner] Automatically discovers and plans tests for related sub-pages after the main page
- [Planner] Scenarios already tested in previous planning rounds are skipped (session deduplication)
- [Planner] Stricter test independence — workflows are never split into multiple tests
- [Researcher] UI map now includes `eidx` column for element index references
- [Researcher] Elements with hover interactions (tooltips, popovers, submenus) are now detected and marked
- [Researcher] Deep analysis filters expandable elements using AI when there are many candidates, and probes elements for hover-triggered UI
- [Historian] Detects retry patterns in test sessions and saves successful resolutions to experience automatically
- [Captain] Refactored with idle mode — includes bash tool, file access, and diagnostic capabilities
- [Explorer] Tests can now be marked as "skipped" with proper event reporting
- TUI: New plan pane shows completed and active plan progress with pass/fail/skip counts
- TUI: Skipped tests shown in yellow with strikethrough in task list
- Rules: `I.moveCursorTo` documented for triggering hover effects (tooltips, dropdown menus, preview cards)
- Rules: Popup dismissal now uses `I.clickXY(0, 0)` instead of `I.click('//body')`

## 2026-03-17

### New CLI Options
- **`--style <style>`** — Set the planning style when generating test plans. Available styles control how aggressively scenarios are invented.
  ```bash
  explorbot plan /login --style curious
  explorbot plan /dashboard --style psycho
  ```

### New CLI Commands
- **`explorbot test <planfile> [index]`** — Run specific tests by index, range, or all. Replaces the old `--all` and `--test` flags with a positional argument.
  ```bash
  explorbot test plan.md 1           # run first test
  explorbot test plan.md 1-3         # run tests 1 to 3
  explorbot test plan.md 1,3,5       # run specific tests
  explorbot test plan.md *           # run all pending tests
  explorbot test plan.md all         # same as *
  ```

### New TUI Commands
- **`/plan --style <style>`** — Set planning style from TUI.
  ```
  /plan --style curious
  /plan authentication --style psycho
  ```
- **`/plan --clear`** — Clear the current plan and immediately create a new one (combines `/plan:clear` + `/plan`).
  ```
  /plan --clear
  /plan --clear authentication
  ```
- **Plan Editor: `Del` key** — Remove a test from the plan in the plan editor (Ctrl+E).

### Configuration
- **`playwright.waitForAction`** — Delay in ms after each Playwright action. Default: `500`.
- **`ai.agents.planner.styles`** — Custom planning styles as a key-value map of style name to approach prompt.

### Changes
- [Planner] Planning now cycles through multiple styles (normal, curious, psycho) during exploration to generate diverse test scenarios
- [Planner] Coverage analysis runs after each planning session, automatically exploring sub-pages with low coverage
- [Pilot] Now actively plans test execution before Tester starts, providing step-by-step guidance
- [Pilot] Reviews new pages during test execution, giving Tester updated guidance when navigating
- [Pilot] Verdict review is now synchronous — Pilot immediately decides pass/fail/continue instead of deferring
- [Pilot] Can request additional verification from Navigator when evidence is insufficient
- [Tester] Removed standalone `type()` and `select()` tools — use `form()` for all text input, dropdown selection, and file uploads
- [Tester] Screenshots are now automatically captured when actions cause page changes (ARIA diff or URL change)
- [Tester] `finish()` now delegates verification entirely to Pilot instead of running its own verify step
- [Researcher] Visual analysis now extracts page purpose and primary actions from annotated screenshots
- [Historian] ARIA diffs are condensed before sending to discovery analysis, reducing token usage
- Vision model failures are now handled gracefully — `see()` and `visualClick()` auto-disable for the session instead of failing repeatedly
- `verify()` prevents duplicate verifications on the same page state
- Context parameter (container) is now the preferred approach for all interaction commands (`I.fillField`, `I.selectOption`, `I.attachFile`)
- New verification commands documented: `I.seeInField()` and `I.dontSeeInField()` for checking input field values
- `.env` file is now automatically loaded from the working directory
- `explorbot plan` CLI now prints a summary with test list and example run commands
- Test duration is tracked and displayed in the exploration results table

## 2026-03-07

### Configuration
- **`files`** — Map of description-to-path entries for custom files to use in file upload tests. Default: `{}`.

### Changes
- [Tester] File upload support — Explorbot can now upload files using `I.attachFile()`. Built-in sample files (PNG, PDF, DOCX, XLSX, ZIP, MP4, MP3) are provided automatically. Custom files can be added via `files` config.
- [Tester] Automatically resets on 404/Not Found pages and records server errors (500, 503) before resetting.
- [Tester] Finish verification now requires assertions to prove that test actions actually changed the page, rejecting verifications of pre-existing state.
- [Pilot] Detects trivial verifications where the asserted state existed before the test started and rejects them.
- [Pilot] Uses `xpathCheck` proactively on first element-not-found failure instead of waiting for repeated failures.
- [Pilot] Verification details now include assertion pass ratio (e.g., "2 of 3 assertions passed").
- [Navigator] Verification now requires majority of assertions to pass (not just one) for multi-assertion checks.
- [Navigator] Assertions are now required to reference the specific item or value being verified, preventing false positives from generic locators.
- Type tool now detects when text was not actually entered (no page change after fillField) and suggests click-then-type fallback.
- Type and pressKey tools now check that an element is focused before attempting input, with clear error messages when nothing is focused.
- TUI task list auto-scrolls to the currently running test.
- Fixed Ctrl/Meta key combinations inserting characters in TUI input.

## 2026-03-06

### New CLI Options
- **`explorbot test <planfile>`** — Execute tests from a saved plan file without launching TUI.
  ```bash
  explorbot test plan.md --all              # run all pending tests
  explorbot test plan.md --test 3           # run test #3 only
  explorbot test plan.md --grep "login"     # run tests matching pattern
  ```

- **`explorbot browser start|stop|status`** — Manage a persistent browser server that survives across explorbot sessions. Commands automatically reuse it instead of launching a new browser each time.
  ```bash
  explorbot browser start --show     # launch visible browser
  explorbot browser start            # launch headless
  explorbot browser stop             # stop the server
  explorbot browser status           # check if running
  ```

### New TUI Commands
- **`/plan --append`** — Add more tests to an existing plan instead of replacing it.
  ```
  /plan --append
  /plan authentication --append
  ```
- **`/plan`** now warns if a plan already exists and suggests `--append`, preventing accidental overwriting.

- **`/plan-edit`** — Edit test plan interactively in TUI (enable/disable tests, reorder).
  ```
  /plan-edit
  ```

### Configuration
- **`ai.agenticModel`** — Model used for agentic tasks (Captain, Pilot verdict review). Falls back to default model. Default: none.
- **`ai.agents.<name>.providerOptions`** — Pass provider-specific options per agent. Default: `{}`.

### Changes
- [Researcher] Refactored into a 5-stage pipeline: Research → Test → AI Fix → Visual Analysis → Backfill. Broken locators are now fixed by continuing the same AI conversation (reusing context), instead of spawning new conversations per section
- [Researcher] Locator testing now captures exact match counts ("0 elements", "3 elements") instead of just pass/fail, giving AI better information for fixing
- [Researcher] XPath column removed from research prompts — AI no longer generates XPath locators. XPaths are backfilled automatically from the DOM only for elements with broken CSS and no ARIA
- [Researcher] Code split into mixins: locators, coordinates, deep-analysis, cache, parser, research-result
- [Captain] Now has diagnostic tools: inspect test sessions (logs, tool calls, ARIA states, pilot analysis), run TUI commands, read/write files, evaluate browser JS, manage tabs
- [Captain] Uses agentic model when configured, with richer system prompt covering diagnostic workflows
- [Captain] Max steps increased from 10 to 15
- [Pilot] Verdict review now weighs final observable state over intermediate failures — a test passes if the end state proves the goal, even when some steps failed
- [Pilot] "Continue" decisions now explain why the verdict was rejected and suggest untried approaches; feedback is sent back to Tester's conversation
- [Planner] Simplified page analysis for visited pages — uses URL+title instead of extracting ARIA elements, reducing token usage
- [Planner] Removed HTML content from planning prompt context, relying on research output instead
- [Planner] `getPendingTests()` now respects `test.enabled` flag
- [Test Command] `/test N` now selects from visible (enabled, unfinished) tests instead of all pending tests
- HTML diff now returns container-scoped parts instead of a single subtree — each changed area includes the CSS selector of its nearest stable container, helping the tester understand WHERE on the page changes occurred
- [Tester] Page diff suggestion now instructs AI to use container selectors from htmlParts as context when clicking
- ARIA snapshot capture and iframe HTML extraction now handle browser errors gracefully instead of crashing
- [Explorer] Browser error recovery (frame detached, target closed, session closed) added to locator count, eidx lookup, and container queries
- [Observability] Nested spans now work correctly when tracing is not fully initialized — allows sub-operations to appear in Langfuse traces
- Unexpected popup dismissal rule added to shared rules — agents now try clicking outside, pressing Escape, or clicking Cancel/Close when popups appear unexpectedly

## 2026-02-25

### Configuration
- **`ai.agents.researcher.sections`** — Pre-defined list of expected page sections. Researcher identifies these sections on each page, and planner proposes tests in this order. Sections: `focus` (modal, drawer, popup), `list` (items, table, cards), `detail` (selected item preview), `panes` (split screen), `content` (main area), `menu` (toolbar, context actions, filters), `navigation` (top bar, sidebar, breadcrumbs). Configurable to reorder or limit sections.

### Changes
- [Planner] New priority levels: `critical`, `important`, `high`, `normal`, `low` (replaced `high`/`medium`/`low`/`unknown`)
- [Planner] Tests are now proposed following research section order instead of being re-sorted by priority — content and detail sections are tested before menus and navigation
- [Planner] Maximum test count increased from 7 to 12, allowing broader coverage on feature-rich pages
- [Planner] Tests are distributed across different feature areas — no more than 2 tests per area, every Extended Research section with actions gets at least one test
- [Planner] When expanding a plan, only newly added tests are shown (not the full list repeated)
- [Planner] Plan files now include `<!-- plan updated on ... -->` timestamp comment when expanded
- [Researcher] Expandable element clicks are now wrapped in error handling to prevent a single failed click from stopping deep analysis
- [Researcher] Added `navigation` section type, separated from `menu` — `menu` is now page-local actions (toolbar, filters, dropdowns), `navigation` is site-wide navigation (top bar, sidebar, breadcrumbs)

## 2026-02-24

### New CLI Options
- **`explorbot freesail [startUrl]`** — Continuously explore and test pages autonomously. Explorbot navigates to new pages, researches them, runs tests, then moves on — indefinitely.
  ```bash
  explorbot freesail /admin           # start exploring from /admin
  explorbot freesail /dashboard --deep    # depth-first: explore nearby pages first
  explorbot freesail /app --shallow       # breadth-first: spread across many pages
  explorbot freesail /app --scope /admin  # only explore pages under /admin
  ```
- **`--deep`** — Depth-first exploration: prioritize newly discovered pages close to the current URL.
- **`--shallow`** — Breadth-first exploration: pick the globally least-visited page next.
- **`--scope <prefix>`** — Restrict autonomous navigation to URLs starting with the given prefix.

### New TUI Commands
- **`/freesail`** (alias: `/freeride`) — Start autonomous exploration from the current page inside TUI.
  ```
  /freesail
  /freesail --deep
  /freesail --shallow
  /freesail --scope /admin
  ```

### Changes
- [Researcher] Page sections are now visually marked with dashed colored borders on screenshots, with a Legend box in the bottom-right corner mapping colors to section names
- [Researcher] Missing elements are now detected and filled in before screenshot analysis, resulting in more complete visual data
- [Researcher] Broken section containers are fixed by AI before taking the annotated screenshot, so more sections appear in the visual output
- [Researcher] Screenshot file path is now printed after research completes for easy review
- [Context] `context --visual` now shows section container borders and legend when cached research is available
- [Pilot] Now makes the final pass/fail decision for tests — reviews Tester's verdict against actual evidence before accepting it
- [Pilot] Provides richer state context to diagnose failures: focused element, active form fields, disabled buttons, modal status, and open tabs
- [Pilot] Only uses tools when Tester has repeated failures, reducing unnecessary API calls
- [Navigator] Autonomous navigation now tracks visit counts per page and prefers least-visited pages instead of skipping all visited pages
- [Navigator] Validates that navigation targets are actual URL paths, preventing navigation to invalid destinations
- [Planner] Prioritizes testing features from Extended Research sections (modals, dropdowns, panels) that have no coverage yet
- [Tester] Deletion scenarios are now scoped — only items created by previous tests can be deleted, preventing accidental data loss
- File upload tests are no longer planned or attempted (Explorbot cannot upload files)
- [Quartermaster] A11y violation reports now include the affected HTML element for easier identification

## 2026-02-23

### New CLI Options
- **`--visual`** / **`--screenshot`** — Annotate interactive elements on screenshot with colored labels showing their index numbers, and print the screenshot file path.
  ```bash
  explorbot context /dashboard --visual
  explorbot context /login --screenshot
  ```

- **`--verbose`** / **`--debug`** on `research` — Print detailed debug logs during research (previously only available for `start` and `drill`).
  ```bash
  explorbot research /dashboard --verbose
  explorbot research /login --debug
  ```

- **`--incognito`** on `research` — Run research without reading or writing experience files (previously only available for `start` and `drill`).
  ```bash
  explorbot research /dashboard --incognito
  ```

### Changes
- [Researcher] Buttons, links, inputs and other interactive elements are annotated with `eidx` markers and highlighted with colored labels on screenshots, making it easier to see what was discovered
- [Researcher] Elements that AI missed during research are now automatically detected and listed in an "Other Elements" section
- [Researcher] Automatically retries research when page structure can't be parsed correctly
- `--session` no longer defaults to `output/session.json` — must be explicitly provided or used as a boolean flag

## 2026-02-18

### New CLI Options
- **`--session [file]`** — Save/restore browser session (cookies, localStorage, sessionStorage) to a JSON file. On next run the session is restored automatically, skipping login or setup steps.
  ```bash
  explorbot start /login --session                # uses default output/session.json
  explorbot start /dashboard --session auth.json  # custom session file
  explorbot research /app --session               # works with research command too
  explorbot context /app --session                # works with context command too
  ```

- **`--fresh`** — Start planning from scratch, ignoring any existing plan file for this page.
  ```bash
  explorbot plan /login authentication --fresh
  ```

- **`--no-fix`** — Skip locator fix cycle during research (useful for debugging).
  ```bash
  explorbot research /dashboard --no-fix
  ```

### New TUI Commands
- **`/plan --fresh`** — Re-plan from scratch, discarding the existing plan for current page.
  ```
  /plan --fresh
  /plan authentication --fresh
  ```

- **`/research --no-fix`** — Run research without the locator validation/fix cycle.
  ```
  /research --no-fix
  /research /dashboard --no-fix
  ```

### Configuration
- **`ai.agents.researcher.retries`** — Number of times researcher retries when >80% of locators are broken. Default: `2`.
- **`experience.maxReadLines`** — Maximum lines to read from each experience entry, truncating long entries. Default: `50`.

### Changes
- [Researcher] Now validates all locators against the live page after research, retrying automatically when most locators are broken
- [Researcher] Validates section container CSS selectors and removes broken ones
- [Researcher] Re-prompts AI when response cannot be parsed into the expected table format
- [Planner] Plans now auto-load from existing plan files instead of always starting fresh
- [Planner] Improved duplicate detection: groups existing tests by feature keywords to prevent re-proposing similar scenarios
- [Planner] Extended Research sections (modals, dropdowns, panels) are now treated as separate feature areas for planning
- [Pilot] New `ATTACH_SUMMARY` context option for lightweight page overview without full UI map
- State Manager: Detects modal/dialog appearance as a state change even when page hash hasn't changed
- Experience Tracker: Truncates long experience entries to configurable line limit
- Locator rules updated: `:contains()` replaced with `:has-text()` for Playwright compatibility
- Locator rules updated: icon-only buttons/links now use partial href and SVG icon class selectors instead of requiring text
- Click tool now auto-wraps plain text arguments as `I.click("text")` commands
