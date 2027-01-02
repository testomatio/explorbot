# Terminal Commands Reference

Explorbot runs the same commands two ways: from your shell (CLI) and inside an interactive session (TUI).

- **CLI** — run from your shell. Each command launches a browser, runs the task, prints output, and exits `0` on success or `1` on failure. Use it for CI, scripting, and chaining commands.
- **TUI** — the interactive terminal UI from `npx explorbot start`. The same commands run as slash commands against a long-lived browser.

Both share the same code, so behavior and options match.

## Most used commands

| Goal | Command |
|------|---------|
| Start an interactive session | `npx explorbot start /path` |
| Explore a feature end to end | `npx explorbot explore /path --focus "feature"` |
| Analyze a page without running tests | `npx explorbot research /path` |
| Create a focused test plan | `npx explorbot plan /path --focus "user goal and boundaries"` |
| Run a saved plan | `npx explorbot test output/plans/plan.md` |
| List generated runnable tests | `npx explorbot runs` |
| Re-run generated tests with healing | `npx explorbot rerun output/tests/suite.js --session` |
| Teach Explorbot an app-specific fact | `npx explorbot learn /path "note"` |

Inside the TUI, use the matching slash command: `/explore`, `/research`, `/plan`, `/test`, `/runs`, or `/rerun`.

## Command Reference

| Capability | CLI | TUI | Notes |
|---|---|---|---|
| Start interactive session | `npx explorbot start [path]` | — | Boots the TUI |
| Autonomous exploration | `npx explorbot explore <path>` | `/explore [focus]` | Full research → plan → test cycle |
| Continuous exploration | `npx explorbot freesail [url]` | `/freesail` | Explore page after page until stopped |
| Research a page | `npx explorbot research <url>` | `/research [url]` | UI analysis only |
| Generate test plan | `npx explorbot plan <path>` | `/plan [--focus <feature>]` | Writes plan markdown |
| Plan the branch's code changes | `npx explorbot plan [path] --diff [base]` | `/plan --diff [base]` | One plan per changed page, see [plan --diff](#plan---diff) |
| Chart code changes | `npx explorbot diff [base]` | `/diff [base]` | Prints and saves the change digest, no browser |
| List saved plans | `npx explorbot plans [plan]` | `/plans [plan]` | Show plans and their tests |
| Navigate to a URL | `npx explorbot navigate <url>` | `/navigate <target>` | Reachability probe + session capture |
| Drill page components | `npx explorbot drill <url>` | `/drill [--save-knowledge <path>] [--max-components <n>]` | Learn interactions |
| Execute plan tests | `npx explorbot test <planfile> [index]` | `/test [planfile] [scenario\|number\|*]` | Run scenarios |
| Re-run generated tests | `npx explorbot rerun <file> [index]` | `/rerun <file> [index]` | With AI auto-healing |
| List generated tests | `npx explorbot runs [file]` | `/runs [file]` | Index + dry-run |
| Store domain knowledge | `npx explorbot learn [url] [note]` | `/learn [note]` | Persisted to `knowledge/` |
| Show stored knowledge | `npx explorbot knows [url]` | `/knows [url]` | List all or match a URL |
| List stored experience | `npx explorbot experience [filter]` | `/experience [filter]` | Grouped by URL |
| Compact experience files | `npx explorbot compact [target]` | `/compact [target]` | AI compression |
| Print page context | `npx explorbot context <url>` | `/context` | Knowledge, experience, elements |
| Execute CodeceptJS command | `npx explorbot shell <url> <command>` | `I.click(...)` etc. inline | One-shot vs interactive |
| Load saved plan | `npx explorbot plan:load <file> [index]` | `/plan:load <file>` | Preview a plan |
| Collect documentation | `npx explorbot docs collect <path-or-url>` | — | See [doc-collector](../doc-collection/basics.md) |
| Drive an already-open browser | `npx explorbot prima <command>` | — | One command per process, see [Prima boat](#prima-boat) |
| Extract built-in rules | `npx explorbot extract-rules <agent>` | — | Customizable rules to `rules/` |
| Create a rule file | `npx explorbot add-rule [agent] [name]` | `/add-rule [agent] [name]` | Writes `rules/<agent>/<name>.md` |
| Manage persistent browser | `npx explorbot browser {start\|stop\|status}` | — | Share browser across runs |
| Initialize project | `npx explorbot init` | — | Generates `explorbot.config.*`, or `~/.explorbot` with `--global` |
| List registered sites | `npx explorbot sites` | — | Sites stored in the global installation |
| Show resolved configuration | `npx explorbot config [url] [--json]` | `/config` | Models, config file, paths and `EXPLORBOT_*` in effect |
| Show recommended models | `npx explorbot recommended-models [--json]` | `/recommended-models` | Models this version recommends per provider |
| Install skills for a coding agent | `npx explorbot skills [name...] [--global]` | `/skills` | The skills this version ships, into `.claude/skills` and `.agents/skills` |
| Describe commands | `npx explorbot help-json [command...]` | — | The command tree as JSON: arguments, options, defaults |
| Clean generated files | `npx explorbot clean [target]` | `/clean [target]` | Same targets both ways |

## Common CLI Options

Every CLI command that drives a browser accepts these options (`start`, `explore`, `freesail`, `plan`, `navigate`, `drill`, `research`, `test`, `rerun`, `shell`, `docs collect`):

| Option | Description |
|--------|-------------|
| `-v, --verbose` | Enable verbose logging |
| `--debug` | Enable debug logging (same as `--verbose`) |
| `-c, --config <path>` | Path to configuration file |
| `-p, --path <path>` | Working directory path |
| `--base-url <url>` | Run against this URL: its path scopes relative paths, its query params ride along with every page load |
| `-s, --show` | Show browser window |
| `--headless` | Run browser in headless mode |
| `--incognito` | Run without recording experiences |
| `--requirements <path>` | Requirements to plan from: a folder of markdown in any layout, searched by the Scout agent (repeatable). Not in `docs collect` |
| `--spec <path>` | A [Docbot application spec](../workflow/application-spec.md) directory or its `index.md`, read as page knowledge (repeatable). Same as `EXPLORBOT_SPEC`. Not in `docs collect` |
| `--session [file]` | Save/restore browser session (cookies, localStorage) from file |
| `--engine <name>` | Browser engine to drive: `playwright` (default), `moli` or `lightpanda` |
| `--engine-endpoint <url>` | Attach to a running browser engine over CDP instead of starting one |

### `--base-url`

Points one run at one area of a site, leaving every config file alone. The origin selects the site, so the knowledge and experience already stored for that host still apply. The path prefixes every relative path a plan or a command gives, and the query params are added to each page load.

```bash
npx explorbot test tests/plans/runs.md '*' \
  --base-url 'https://app.example.com/teams/acme/?preview=pr-42'
```

A plan whose tests start at `/runs` runs them at `/teams/acme/runs`, and every page load carries `?preview=pr-42` — enough to keep a preview deployment selected for a whole session. The param travels on the request rather than in the address bar, so Explorbot navigates to clean URLs, though an app that redirects can still echo the param back. Absolute URLs are never prefixed: `https://app.example.com/users/sign_in` still points outside the scoped area, as a login page usually must.

### `--knowledge`

Passes facts to the run without creating a file in `knowledge/`. Plain text applies everywhere; add frontmatter to scope it to a page or an API endpoint. Repeat the flag for several facts. See [Knowledge](../workflow/knowledge.md#per-session-knowledge).

```bash
npx explorbot explore /pay --knowledge 'Test card 4111 1111 1111 1111, any future expiry'
```

Like `--ws`, it is a program-level option rather than a per-command one: it works on every command — including `api`, `docs` and `prima` — and can go anywhere on the line. It is listed under `npx explorbot --help` rather than in each command's own help.

### `--auth`

Passes login details to the run in free form — credentials, a token, whatever the app asks for. It joins the run's knowledge on every page and API endpoint, stays in memory, and is never written to disk. `EXPLORBOT_AUTH` does the same from the environment; the flag wins when both are set.

```bash
npx explorbot explore /dashboard --auth 'login: admin@example.com password: secret123'
npx explorbot api explore /orders --auth 'Bearer: eyJhbGciOi...'
```

Like `--knowledge`, it works on every command of `explorbot`, `api`, `docs` and `prima`, and can go anywhere on the line.

### `--reporter`

Turns the reporter on for one run, with no `TESTOMATIO` key and no change to `explorbot.config.js`. On its own it enables the reporter; a comma-separated list also switches on pipes: `html` and `markdown` write local reports, and `github` posts a summary to the pull request (the `GH_PAT` token must be set). It overrides `reporter.enabled: false` from the config and keeps any pipes the config already enables. See [Reporting](../workflow/reporting.md#enabling-the-reporter-per-run).

```bash
npx explorbot explore / --reporter markdown
GH_PAT=$GITHUB_TOKEN npx explorbot test plan.md --reporter markdown,github
```

It works on every command of `explorbot` and `api`, and can go anywhere on the line.

### `--engine`

Chooses the browser engine for the run: `playwright` (the default, launches Chromium) or `moli` or `lightpanda` (lighter browsers driven over the Chrome DevTools Protocol; see [Browser engines](../web-testing/engines.md)). `EXPLORBOT_ENGINE` does the same from the environment, and `defaultEngine` in the config is the default; the flag wins over both. Each engine reads its own settings from the `engine` block. `--engine-endpoint` attaches to an engine server you started yourself instead of starting one. See [Browser engines](../web-testing/engines.md).

```bash
npx explorbot explore /login --engine moli
npx explorbot explore /login --engine moli --engine-endpoint http://127.0.0.1:9222
```

### `--session`

Saves browser state (cookies, localStorage, sessionStorage) to a JSON file. The next run restores the session, so you skip login and setup steps.

```bash
npx explorbot start /login --session                # default output/session.json
npx explorbot start /dashboard --session auth.json  # custom session file
npx explorbot navigate /login --session             # probe + capture auth in one shot
npx explorbot research /dashboard --session auth.json   # reuse captured auth
```

Without a file path, the flag defaults to `session.json` inside the resolved configuration's output directory. In config-free mode that is the site folder `~/.explorbot/sites/<host>/output/`, or whatever `EXPLORBOT_OUTPUT` points at.

## Environment Variables

Every command accepts `EXPLORBOT_*` variables in place of a config file. Set `EXPLORBOT_AI_PROVIDER` and Explorbot builds its configuration from the environment when no `explorbot.config.*` is found:

```bash
EXPLORBOT_URL=https://app.example.com \
EXPLORBOT_AI_PROVIDER=openrouter \
  npx explorbot explore /login --max-tests 3
```

<!-- START env -->
| Variable | Meaning |
|---|---|
| `EXPLORBOT_AI_PROVIDER` | Provider name; fills every model role from its recommended models. Turns on config-free mode |
| `EXPLORBOT_AI_MODEL` | Pins the main model — a model id for the provider, or a standalone provider/model-id |
| `EXPLORBOT_URL` | Base URL to test; the API boat reads it as the base endpoint |
| `EXPLORBOT_VISION_MODEL` | Screenshot analysis; overrides the provider recommendation |
| `EXPLORBOT_AGENTIC_MODEL` | Captain and Pilot decisions; overrides the provider recommendation |
| `EXPLORBOT_DECISION_MODEL` | Turns on the decision model, as provider/model-id (openrouter/typesafe/jev-1.13 or typesafe/jev-latest); overrides ai.decisionModel |
| `EXPLORBOT_OUTPUT` | Output root for states, plans, research, and reports. Defaults to the site dir under ~/.explorbot/sites |
| `EXPLORBOT_EPHEMERAL` | Keep no state between runs — output goes to a fresh temp directory instead of the site dir |
| `EXPLORBOT_SCREENCAST` | Record a video of every test; same as ai.agents.historian.screencast in a config file. "true", or a size like 1280x720 |
| `EXPLORBOT_KNOWLEDGE` | Inline knowledge text, applied to every page |
| `EXPLORBOT_KNOWLEDGE_FILE` | Path to a knowledge markdown file |
| `EXPLORBOT_AUTH` | Auth details in free form (credentials, a token), kept in memory for the run and never written to disk; same as --auth |
| `EXPLORBOT_SPEC` | Docbot application spec directory or index.md, used as page knowledge. For the API boat, a folder of requirements read when planning; same as --requirements |
| `EXPLORBOT_API_SPEC` | OpenAPI spec path for the API boat. Optional: without a spec the endpoint is learned from its responses |
| `EXPLORBOT_API_HEADERS` | Headers sent with every API request, one "Name: value" per line |
| `EXPLORBOT_FOCUS` | The one thing to test, in free text; only scenarios about it are planned. Same as --focus of the API boat |
| `EXPLORBOT_API_BODY` | Request body to test: inline JSON, or @ plus the path of a JSON file or a Postman collection. Same as --body |
| `EXPLORBOT_NO_BANNER` | Suppress the startup banner, for machine-readable output |
| `EXPLORBOT_TELEMETRY` | Tracing as "langfuse=https://<public-key>:<secret-key>@<host>; site=<host-glob>,…", or "off". A boat reads its own prefix first (PRIMA_CLI_TELEMETRY, APIBOT_TELEMETRY) |
| `EXPLORBOT_MAX_DURATION` | Wall-clock budget in minutes for explore, api explore and docs collect; same as --max-duration |
| `EXPLORBOT_MAX_TESTS` | API boat: at most this many tests — per plan for plan, in total for explore, from a plan file for test. Same as --max-tests |
| `EXPLORBOT_ENGINE` | Browser engine to drive: playwright (default), moli or lightpanda. Same as --engine |
| `EXPLORBOT_STYLES` | API boat: planning styles to use, comma-separated — every listed one for explore, the first for plan. Default: every style. Same as --styles |
<!-- END env -->

`npx explorbot config` prints the values a run actually uses — models per role, the config file behind them, the output, knowledge and experience directories, and every `EXPLORBOT_*` variable currently set. The boats answer for their own configuration the same way: `npx explorbot api config`, `npx explorbot docs config`, `npx explorbot prima config`. Add `--json` on any of them to get the same values as an object a script can read.

`npx explorbot recommended-models` prints, per provider, the model this version recommends for each role, and the two ways to select it. Both need the provider's API key exported. Set `EXPLORBOT_AI_PROVIDER=<name>` and every role takes that provider's recommendation; leave it out and pin the roles yourself with `EXPLORBOT_AI_MODEL`, `EXPLORBOT_VISION_MODEL` and `EXPLORBOT_AGENTIC_MODEL`, each written as `provider/model-id` — the command prints those three lines filled in, ready to paste. A role a provider does not serve is named as such, so you know to pair it with another. It closes with the model variables and provider keys currently exported, and a ready-to-run OpenRouter one-liner. It reads nothing but the bundled recommendations, so it answers before any configuration exists and every CLI carries it: `npx explorbot api recommended-models`, `npx explorbot docs recommended-models`, `npx prima recommended-models`. `--json` prints the bundled recommendations as an object.

Explorbot resolves its configuration in this order: the path given to `--config`, then `explorbot.config.*` in the working directory, then the `EXPLORBOT_*` variables, and finally `~/.explorbot/config.*` from the global installation, which each site then extends with its own [per-site config](configuration.md#per-site-configuration). A bare provider name fills every model role from the recommendations in [Providers](../basics/providers.md); a `provider/model-id` spec pins one model and splits on the first slash, so `openrouter/openai/gpt-oss-120b:nitro` selects OpenRouter with model `openai/gpt-oss-120b:nitro`. Supported providers: `openai`, `anthropic`, `google`, `groq`, `mistral`, `openrouter`, `sambanova`.

In this mode output goes to `~/.explorbot/sites/<host>/output/` (or `EXPLORBOT_OUTPUT`, or a temp directory with `EXPLORBOT_EPHEMERAL=1`), experience is kept beside it unless the run is ephemeral, and the Historian is off, so no generated test files appear. See [Agentic Usage](../workflow/agentic-usage.md) for the full picture.

## Persistent Browser

By default, every CLI command that needs a browser (`start`, `explore`, `plan`, `navigate`, `drill`, `research`, `context`) starts a fresh Chromium process and shuts it down when done. That is slow when you restart explorbot often during development.

Run `npx explorbot browser` to keep a browser server alive across sessions. Commands that need a browser detect the running server and connect to it instead of starting a new one.

### `npx explorbot browser start`

Start a persistent browser server. The process runs until you press Ctrl+C.

```bash
npx explorbot browser start            # headless (default)
npx explorbot browser start --show     # headed — see the browser window
npx explorbot browser start --headless # explicitly headless
```

The WebSocket endpoint is written to `output/.browser-endpoint` so other commands can find it.

### `npx explorbot browser stop`

Stop a running browser server and delete the endpoint file.

```bash
npx explorbot browser stop
```

### `npx explorbot browser status`

Check whether a persistent browser server is running.

```bash
npx explorbot browser status
```

### Workflow

```bash
# Terminal 1: start persistent browser
npx explorbot browser start --show

# Terminal 2: run commands — they reuse the same browser
npx explorbot navigate /login --session
npx explorbot research /login
npx explorbot plan /login --focus authentication
npx explorbot start /dashboard

# Each command connects to the running browser instead of launching a new one.
# When explorbot exits, the browser stays open for the next run.

# When done, stop the browser
npx explorbot browser stop
```

| Option | Description |
|--------|-------------|
| `-s, --show` | Launch browser in headed mode (visible window) |
| `--headless` | Launch browser in headless mode |
| `-c, --config <path>` | Path to configuration file |
| `-p, --path <path>` | Working directory path |

## Navigation

### navigate

Drive the AI Navigator to a URL. The Navigator handles redirects, login walls, and recoverable errors. It does more than call `I.amOnPage`.

```bash
# CLI — exits 0 if reachable, 1 otherwise
npx explorbot navigate /settings
npx explorbot navigate /login --session             # capture session into output/session.json
npx explorbot navigate /dashboard --session auth.json
```

```
# TUI
/navigate /settings
/navigate login page
/navigate back to dashboard
```

**CLI exit code:** `0` when the Navigator confirms it reached the page, `1` when navigation failed (unreachable URL, unresolved redirect, connection refused, and so on).

**Session capture:** combine with `--session` to capture an authenticated session for downstream agents. A typical CI pattern:

```bash
# 1. Establish authenticated session, fail fast if the app is down
npx explorbot navigate /login --session ./auth.json || exit 1

# 2. Reuse the captured session in subsequent commands
npx explorbot research /dashboard --session ./auth.json
npx explorbot explore /reports --session ./auth.json --max-tests 10
```

The TUI form accepts looser targets, such as state descriptions like "back to dashboard". The CLI form expects a URL or path.

## Exploration

### explore

Run a full exploration cycle: research → plan → test.

```bash
# CLI
npx explorbot explore /dashboard
npx explorbot explore /checkout --max-tests 10 --focus checkout
```

```
# TUI
/explore
/explore checkout
```

The CLI form navigates to `<path>` first. The TUI form always runs on the current page — positional arguments become the focus feature (same as `--focus`), not a URL. When the cycle finishes in the TUI, run `/navigate` or `/explore` again to continue.

#### Options

| Option | Description |
|---|---|
| `--max-tests <n>` | Hard cap on tests executed in this run. Sub-page expansion stops once the cap is hit. |
| `--max-duration <minutes>` | Wall-clock budget for the whole run. New tests, planning, and sub-page expansion stop before the limit; an in-flight test is cut at the hard cutoff so the report, Testomatio run, and teardown always complete. Set it a few minutes below your CI job timeout. |
| `--focus <feature>` | Narrow planning to a single feature area (e.g. `--focus checkout`). The focus also becomes part of the saved plan filename. |
| `--configure <spec>` | Reuse a saved plan, mix old + new tests, filter by style/priority, control sub-page behavior. See below. |
| `--dry-run` | Mark every picked test as `skipped` instead of executing. New-test planning still runs (so you can preview what would be picked) but no AI tester actions and no plan-file writes. |
| `--prefer <patterns>` | URL patterns of deep pages to test first, comma-separated. See below. |
| `--diff [base]` | Put the routes of the branch's code changes (the [change digest](#diff)) first in the prefer list. Takes a git ref or a digest file |
| `--max-depth <levels>` | How many page levels below the start page sub-page discovery may follow. Default: `3` |

#### Sub-page discovery and `--prefer <patterns>` — reaching deep pages

After the start page is tested, Explorbot discovers sub-pages to test next: every page the tests landed on, plus every link on the explored pages that stays within the start page's path. Discovery is recursive — pages found while testing a sub-page feed the next round — up to `--max-depth` levels below the start page (default 3); the planner picks the most business-relevant candidate each round and collapses template pages, so one dynamic page stands for its whole family.

A page that opens only after a flow is started, or that lies outside the start page's path, still needs a hint. `--prefer` names such pages by pattern instead of by URL:

```bash
npx explorbot explore / --prefer "**/launch"
npx explorbot explore / --prefer "**/launch,/settings/*"
```

For each pattern not covered by a plan, Explorbot navigates to a matching page before testing the start page: it follows a link on the current page when one fits, otherwise the Navigator plans the way there, starting whatever flow opens the page. The page is then tested with every planning style, Explorbot returns to the start page and continues there with the remaining budget; during sub-page discovery any page matching a pattern is also taken before the planner's own pick. Explorbot also remembers on its own: every page with a dynamic id that has a saved plan under `output/plans` becomes a pattern for the next run, so a deep page reached once is reached again — with a fresh id — without passing `--prefer`. Static pages are not remembered; discovery finds them through links. Patterns from `--prefer` come first, and the remembered list is printed at the start of the run. In `--sitemap` mode the preferred pages are reached before the listed ones.

Patterns use the same grammar as knowledge `url:` ([URL Patterns](../workflow/knowledge.md#url-patterns)); the same list can be set once as `explore.prefer` in the config file.

#### `--configure <spec>` — reuse, ratio, filters

Pass one string of pairs separated by `;`. Write each pair as `key:value` or `key=value`. Whitespace is allowed.

| Key | Values | Default | Effect |
|---|---|---|---|
| `new` | `0%`–`100%` (or `0`–`1.0`) | `100%` | Share of `--max-tests` reserved for newly planned tests. The remainder is filled from old tests. **Setting `new` < 100% enables reuse.** |
| `from` | path to a plan `.md` file | auto-lookup | Explicit plan source. **Also enables reuse.** When omitted, looks for `output/plans/<auto-named>.md` matching the current URL + focus. |
| `style` | comma list (e.g. `normal,curious`) | all styles | Filters new generation to these planning styles AND filters old picks to tests tagged with one of these styles. (Old tests with no style metadata are kept either way.) |
| `priority` | comma list of `critical,important,high,normal,low` | all priorities | Filters BOTH old picks AND newly-planned tests to the listed priorities. Generated tests outside the list are dropped. |
| `pick_by` | `priority` \| `random` \| `index` | `priority` | Order in which old tests are picked (and executed). `priority`: critical → low. `random`: shuffled. `index`: file order. |
| `subpages` | `none` \| `same` \| `new` \| `both` | `both` | Sub-page behavior in reuse mode. `same`: re-plan only sub-pages already in the loaded plan. `new`: only discover sub-pages not in the plan. `both`: both. `none`: skip sub-page expansion. |

Reuse is off unless `--configure` sets `new` or `from`. Without them, `npx explorbot explore` plans fresh every time.

If you request reuse but the lookup file is missing, explorbot logs a warning and falls back to fresh planning.

#### Examples

**Re-run a saved plan as-is** (no AI generation, just the saved scenarios):

```bash
npx explorbot explore /checkout --max-tests 10 --configure="new:0%"
```

**Mix 75% old + 25% new** — top-priority old tests fill 7 slots, planner fills the remaining 3 with fresh ideas (deduped against the loaded plan):

```bash
npx explorbot explore /checkout --max-tests 10 --configure="new:25%"
```

**Random sample of high-priority old tests + half new:**

```bash
npx explorbot explore /dashboard --max-tests 8 \
  --configure="new:50%;priority=critical,high;pick_by=random"
```

**Preview without spending tester time** — see exactly which old + new tests would run, all marked `skipped`:

```bash
npx explorbot explore /dashboard --max-tests 10 --configure="new:25%" --dry-run
```

**Use a specific plan file from a previous branch:**

```bash
npx explorbot explore /reports \
  --configure="from=output/plans/reports_v2.md;new:0%"
```

**Skip sub-page expansion** — only the main page is replanned:

```bash
npx explorbot explore /admin --max-tests 5 --configure="new:25%;subpages=none"
```

**Filter to one planning style only** (no reuse — just narrows generation):

```bash
npx explorbot explore /admin --configure="style=curious"
```

**Reuse + restrict to chaos-style tests in the plan + pick a random batch:**

```bash
npx explorbot explore /admin --max-tests 6 \
  --configure="new:0%;style=psycho;pick_by=random"
```

#### How picking interacts with the budget

With `--max-tests N` and `new:R%`:

- `oldQuota = N − round(N × R)` — number of old tests selected from the loaded plan
- `newQuota = round(N × R)` — slots reserved for the planner

Selection order for old tests:

1. Drop old tests not matching `style=` (if set)
2. Drop old tests not matching `priority=` (if set)
3. Order the survivors by `pick_by` (`priority` is the default)
4. Take the first `oldQuota`; mark the rest `enabled = false` so they don't run

For new tests, the planner generates freely. The loaded plan is registered for scenario-level dedup, so the planner won't propose duplicates. Any test whose priority falls outside `priority=` is dropped before execution. Without `--max-tests`, both quotas are unbounded.

#### See also

- [Test Plans](../workflow/test-plans.md) — markdown format for saved plans
- [Planner](../web-testing/planner.md) — how new test scenarios are generated

### freesail

Explore continuously: run the explore cycle on a page, then let the agent pick the next page and repeat until stopped or `--max-tests` is reached.

```bash
# CLI
npx explorbot freesail                      # starts from /
npx explorbot freesail /dashboard --scope /app --max-tests 20
```

```
# TUI
/freesail
/freesail --deep
```

| Option | Description |
|---|---|
| `--deep` | Depth-first: prioritize newly discovered pages |
| `--shallow` | Breadth-first: pick the globally least-visited page |
| `--scope <prefix>` | Restrict navigation to URLs starting with this prefix |
| `--max-tests <n>` | Maximum number of tests to run |
| `--max-duration <minutes>` | Wall-clock budget in minutes for the whole run; freesail stops starting new pages before the limit |
| `--prefer <patterns>` | URL patterns of pages to steer toward first, comma-separated (e.g. `--prefer "**/launch"`). While no visited page matches, every next-target suggestion is asked to favor a link leading toward one of them. Same grammar as [explore `--prefer`](#explore). |

### research

Analyze a page using the Researcher agent.

```bash
# CLI
npx explorbot research /settings
npx explorbot research /dashboard --data --deep
```

```
# TUI
/research
/research /settings
/research --data
```

With a URL, explorbot navigates there first.

| Option | Description |
|---|---|
| `--data` | Extract structured data from the page |
| `--deep` | Enable deep analysis (expand hidden elements) |
| `--no-fix` | Skip locator fix cycle (for debugging) |

### plan

Generate test scenarios using the Planner agent.

```bash
# CLI
npx explorbot plan /login
npx explorbot plan /login --focus authentication
npx explorbot plan /checkout --append --style curious
```

```
# TUI
/plan
/plan --focus login
/plan --focus "checkout flow"
```

The `--focus` flag narrows generated tests to one feature area.

| Option | Description |
|---|---|
| `-a, --append` | Add tests to existing plan file |
| `--style <name>` | Planning style: `normal`, `curious`, `psycho` |
| `--focus <feature>` | Focus area for test planning |
| `--diff [base]` | Plan for the code changes of the current branch, see below |
| `--max-pages <count>` | With `--diff`: how many changed pages to plan, default 8 |

#### `plan --diff`

```bash
npx explorbot plan / --diff origin/main --base-url https://pr-482.preview.example.com
npx explorbot plan --diff                                  # base = origin's default branch
npx explorbot plan --diff origin/main --from feature-branch   # a branch that is not checked out
npx explorbot plan / --diff origin/main --repo ../app      # Explorbot lives outside the app repo
npx explorbot plan --diff output/odysseus/origin-main-3f9c2ab.md   # plan from a saved or edited digest
```

`--diff` compares the merge base of the base ref and `HEAD` with the working tree, so uncommitted changes are included (the run warns, since a preview only runs pushed commits). The Odysseus agent reads the diff and the repository and writes a change digest: a short summary, then one section per changed capability with its `target` (`web` or `api`), the routes where a user meets it, what must exist beforehand, and the cases that cover it. Changes of appearance only are named in the summary and not planned. Every route is then opened in the browser — a static path directly, a dynamic pattern through the Navigator — and the Planner plans the page it reached with the changes as context. Routes that could not be opened, and `web` changes with no route, are planned from the start page with scenarios that enter the target page themselves. `api` changes are listed, not planned. When the digest has no `web` changes, `plan --diff` and `test --diff` stop before starting the browser. Planning from a digest skips page research: the Planner plans the digest's cases, and the tester finds the controls at run time.

The result is one file, `output/plans/diff-<base>-<commit>.md` (`-dirty` appended when the working tree has uncommitted changes, e.g. `diff-origin-main-3f9c2ab.md`). It opens with a plan description — the digest summary, the path of the digest file and a route check table saying what was reached, what was not and why — followed by one plan per page. A new commit gives a new file; the same commit planned again overwrites its own. A digest file without `base`/`head` frontmatter plans into `diff-<digest file name>.md`. With `--diff` the path is optional and defaults to the root of the base URL. `--diff` accepts a git ref or an existing digest markdown file.

`--from <branch>` names the branch with the changes when it is not the one checked out: a branch, tag or commit, looked up locally and then on `origin`. It is read from git without a checkout, so uncommitted changes are left out. It works with `diff` and with `--diff` on `plan`, `test` and `explore`.

`--repo <path or git URL>` (repeatable) names the repository under review when it is not the working directory; a URL, optionally with `/tree/<branch>`, is cloned under `output/odysseus/repos` and refreshed on each run. The first repository names the plan file. Git-tracked source files of the repositories are sent to the configured AI provider.

### diff

Run Odysseus alone: compute the diff, chart it, print the change digest and save it to `output/odysseus/<base>-<commit>[-dirty].md`. Starts no browser and needs no URL. A clean commit's digest is reused on the next run.

```bash
npx explorbot diff origin/main
npx explorbot diff origin/main --from feature-branch
npx explorbot diff origin/main --repo ../app --spec output/docs
```

Edit the digest — fix a route, remove a section — and pass the file to `plan --diff` or `test --diff`.

Each section holds `### Routes` (paths, with address parameters as `?` sub-items), `### Requires`, `### Steps`, `### Inputs`, `### Cases` and `### Source`. Code reads only the `<!-- target: web|api -->` comment and the routes; the rest is prose for the Planner, so a digest can be written by hand.

### test

Execute test scenarios using the Tester agent.

```bash
# CLI
npx explorbot test output/plans/login.md          # run all enabled tests
npx explorbot test login                          # same, plan looked up in output/plans
npx explorbot test login --path example           # plan looked up in example/output/plans
npx explorbot test output/plans/login.md 3        # run test #3
npx explorbot test output/plans/login.md 1-5      # range
npx explorbot test output/plans/login.md 1,3,7    # selection
npx explorbot test output/plans/login.md --grep authentication
npx explorbot test 3 --from-plan output/plans/login.md   # index first, plan via option
```

```
# TUI
/test              # Run next pending test of the current plan
/test *            # Run all pending tests
/test 2            # Run test #2 from plan
/test login.md     # Load plan file and run all its tests
/test login.md 2   # Load plan file and run test #2
/test login        # Run tests matching "login"
/test User can logout successfully   # Create and run ad-hoc test
```

| Option | Description |
|---|---|
| `--grep <pattern>` | Run only tests whose scenario matches the pattern |
| `--from-plan <file>` | Load this plan file when the first argument is a test index |
| `--diff [base]` | Plan the code changes of the current branch like `plan --diff`, run every test of that plan, then write the session report. Cannot be combined with a plan file |
| `--max-pages <count>` | With `--diff`: how many changed pages to plan, default 8 |

```bash
npx explorbot test --diff origin/main --base-url https://pr-482.preview.example.com
npx explorbot test diff-origin-main-3f9c2ab 3     # later: rerun one test of that plan
```

The session report lists what the plan could not reach or plan on a `Not covered:` line under Coverage.

The plan names the site it runs against: the URL of its `### Prerequisite` section, or the `## Requirements` URL of its first test. With a [global installation](configuration.md#running-from-anywhere-the-global-installation) that is enough to run a plan from any directory without a project config — `npx explorbot test ~/plans/checkout.md` registers the site and stores its output under `~/.explorbot/sites/<host>/`. Naming a saved plan is enough too: `npx explorbot test checkout` looks for `checkout.md` in the current directory, then in the plans directory of every registered site.

### drill

Drill all components on a page to learn interactions.

```bash
# CLI
npx explorbot drill /components
npx explorbot drill /components --max-components 10
npx explorbot drill /login --save-knowledge /login
```

```
# TUI
/drill
/drill --save-knowledge /login --max-components 10
```

| Option | Description |
|---|---|
| `--save-knowledge <path>` | Save learned interactions to a knowledge file at this URL path |
| `--max-components <count>` | Maximum number of components to drill |

## Test Rerun

### runs

List generated test files or dry-run a specific file to preview steps.

```bash
# CLI
npx explorbot runs
npx explorbot runs output/tests/suite.js
```

```
# TUI
/runs
/runs output/tests/suite.js
```

Each test is numbered, so you can reference it with `rerun`.

### rerun

Re-run generated tests with AI auto-healing. When a step fails, the Rerunner agent diagnoses the problem and runs a fix.

```bash
# CLI
npx explorbot rerun output/tests/suite.js
npx explorbot rerun output/tests/suite.js 3
npx explorbot rerun output/tests/suite.js 1-5
npx explorbot rerun output/tests/suite.js 1,3,7
npx explorbot rerun output/tests/suite.js --session
```

```
# TUI
/rerun output/tests/suite.js
/rerun output/tests/suite.js 3
/rerun output/tests/suite.js 1-5
/rerun output/tests/suite.js 1,3,7
```

Tests without assertions (`I.see`, `I.seeElement`, and so on) are skipped.

See [Rerunning Tests](../web-testing/rerun.md) for the full workflow and healing configuration.

## Knowledge Management

### knows

List all knowledge or show matching knowledge for a URL.

```bash
# CLI
npx explorbot knows
npx explorbot knows /login
```

```
# TUI
/knows
/knows /login
```

### learn

Store knowledge about the current page for future reference.

```bash
# CLI
npx explorbot learn                             # interactive mode
npx explorbot learn /login "Use admin credentials"
```

```
# TUI
/learn
/learn Test user credentials: test@example.com / test123
```

Without arguments, `learn` opens an interactive editor. Knowledge is saved to `./knowledge/` and used by agents during exploration.

## Experience Management

### experience

List stored experiences grouped by URL. Pass a URL substring to filter, or a section ref (like `A.1`) to expand one section.

```bash
# CLI
npx explorbot experience
npx explorbot experience /login
npx explorbot experience A.1
```

```
# TUI
/experience
/experience /login
```

| Option | Description |
|---|---|
| `--recent` | Only files modified within the last 30 days |
| `--old` | Only files modified more than 30 days ago |

### compact

Compress stored experience files with the ExperienceCompactor agent. Pass a filename or URL substring to limit scope.

```bash
# CLI
npx explorbot compact
npx explorbot compact /login
npx explorbot compact --dry-run
```

```
# TUI
/compact
```

| Option | Description |
|---|---|
| `--dry-run` | Preview without running AI or writing files |
| `--no-merge` | Skip the cross-URL merge step when compacting all |

## Documentation Collection (CLI only)

### `npx explorbot docs collect <path-or-url>`

Crawl pages and generate a documentation spec with `Purpose`, `User Can`, and `User Might` sections for each documented page.

```bash
npx explorbot docs collect /users/sign_in
npx explorbot docs collect /docs/openapi#tag/project-analytics-tags --max-pages 20
npx explorbot docs collect /dashboard --url https://app.example.com
npx explorbot docs collect https://teleportal.ua/ua/serials/stb/kod --path explorbot-testing --show --session --max-pages 20
npx explorbot docs collect / --prefer "**/launch"
```

| Option | Description |
|---|---|
| `--url <url>` | Base URL of the site, for a relative path argument. Same as `EXPLORBOT_URL`; an absolute path argument carries its own |
| `--max-pages <count>` | Stop after documenting this many pages |
| `--prefer <patterns>` | URL patterns of deep pages to document first, comma-separated. Docbot navigates to a matching page by itself — following a link on the page when one fits, otherwise planning the way there — and documents it before the crawl, so its links are followed too. A pattern a visited page already matches is skipped; one that cannot be reached is listed under `Skipped` |
| `--max-duration <minutes>` | Wall-clock budget for the whole run; stops documenting new pages before the limit and still writes the spec. Same as `EXPLORBOT_MAX_DURATION` |

Output is written to:

- `output/docs/spec.md`
- `output/docs/pages/*.md`

Use `docbot.config.*` to set crawl scope, path filters, dynamic-page collapsing, and low-signal page skipping.

See [Documentation Collection](../doc-collection/basics.md) for full configuration, crawl modes, and examples.

### `npx explorbot docs init`

Create a starter `docbot.config.ts` file.

```bash
npx explorbot docs init
npx explorbot docs init --path explorbot-testing
```

## Prima boat

Prima drives a browser that is already open, one command per process. Every page command prints a plain-text envelope on stdout and exits `0` when the envelope says `ok: true`, `1` when it does not — so a coding agent can act on the result without parsing JSON. The `browser` commands print a status line instead.

Run it as `npx explorbot prima <command>` or through the standalone `prima` bin.

| Command | Purpose |
|---|---|
| `prima check <scenario>` | Run a scenario end to end as a test, verify it, and report the steps it took |
| `prima do <instructions...>` | Run high-level instructions tester-style, one argument per instruction |
| `prima pw <fn>` | Run a Playwright function expression against the open page |
| `prima ask <question>` | Answer a question about the current page |
| `prima state` | Capture the current page without acting on it: url, state, open overlay, and the aria, html and screenshot files. Needs no AI model |
| `prima verify <assertion>` | Assert one statement about the page as it is now, without acting on it |
| `prima research` | Map the current page and return verified locators |
| `prima go <target>` | Navigate to a url, a path, or a page described in plain words |
| `prima status <hash>` | Print the output of an earlier command again, with its artifacts |
| `prima status --purpose <text>` | Show the current page and every command run with that purpose, with its verdict |
| `prima report` | Turn every command of a session into one html and markdown report |
| `prima config` | Show the AI models prima runs on and the config file they come from |
| `prima skills [name...]` | Install the bundled skills for Claude Code, Codex and OpenCode — the `prima` skill by default; `--global` writes them into the home directory |
| `prima skill` | Print the `prima` skill; `--install [local|global]` installs it. Alias of `prima skills install` |
| `prima browser {start [url]\|stop\|clear}` | Open or close the playwright-cli session prima drives; both run `playwright-cli`. `start` reports the session when one is already open and keeps one profile per directory; `clear` removes it |

### Choosing a command

Start at the top and come down only when the tier above cannot hold the work.

- **`check`** takes an outcome rather than a click path, works out how to reach it, verifies it itself, and reports every step with its proof.
- **`do`** takes several described instructions and runs them tester-style in one process.
- **`pw`** is precise: a function expression built from a locator you already verified. No AI on the happy path, so it also works when no model is configured.

Never pass a locator or a function expression to `check` or `do` — describe the target. Never pass a description to `pw` — it takes executable code only.

Pass `do` the whole remaining sequence rather than one instruction per call. Every command is a process of its own, so a sequence split across calls pays the startup and page-capture cost each time. `check` and `do` legitimately run for minutes.

### `check`, `do`, and `verify` in detail

`check` takes `--expected <outcome>`, repeatable for several; without it the scenario text is the single expected outcome. Each comes back under `### Expected outcomes` as `PASSED`, `FAILED` or `not verified` — "not verified" means the run never checked it, which is not the same as false. A console error raised during a step is listed under that step; one raised outside any step appears under `### Page issues`.

`check` and `do` open `### Result` with `verdict: PASSED`, `FAILED` or `INCONCLUSIVE`, plus a reason. INCONCLUSIVE means the run established nothing about the app: it stopped before finishing, no outcome could be verified, or the model call failed. With `--video`, each `check` step starts with `@<seconds>s`, its offset into that command's `video.webm`.

```bash
prima check "signup rejects a duplicate email" \
  --expected "an error names the email as taken" \
  --expected "no second account is created"
```

`do` numbers every instruction and accounts for it: `### Steps` reports each as `ok` or `FAIL` with what proved it, and one that could not be carried out fails the command. Nothing runs past the last instruction given.

`verify` lists every assertion it could express as `PASSED` or `FAILED` with its Playwright form, and gives no overall verdict — read the lines and decide. `none ran` means the claim could not be expressed at all, which is not the same as false.

### The envelope

```
### Result
ok: true
command: pw ({ page }) => page.click('[data-test=submit]')
used: ({ page }) => page.click('[data-test=submit]')

### Page
url: /orders/4821                     (changed: /orders/new → /orders/4821)
title: Order 4821 - Widget Depot
state: orders_4821_h1_order_placed    (visit #1)

### Changes
ariaDiff:
  added:
    - heading "Order placed" [level=1]
  removed:
    - button "Submit"

### Instance
default (1 tab) | attached to playwright-cli session "default" | details: prima status 7f3a91

### Artifacts
aria: /home/you/.explorbot/sites/app.example.com/output/prima/2026-08-04T10-04-22-285Z/aria.yml
html: /home/you/.explorbot/sites/app.example.com/output/prima/2026-08-04T10-04-22-285Z/page.html
```

`used:` is code that already executed: for `go` the CodeceptJS step it ran, for `pw` the Playwright expression you passed, which a CodeceptJS test needs wrapped in `I.usePlaywrightTo(...)`. Log lines can precede the envelope, so start parsing at the first `###` line.

`### Changes` renders on every action envelope, saying `no change` when the tree is identical — so a successful command proves what it did instead of leaving you to check. `check` and `do` report per step rather than in aggregate: `### Steps` names each step with the code it ran and what proved it, and `page after each step:` names the per-step captures. `check` adds `### Expected outcomes`; `ask`, `research`, and `verify` add `### Answer`, `### Research`, or `### Assertions`; `pw` adds `### Value` when its expression returns one.

`### Artifacts` names the files every command leaves on disk: the aria tree and the html always, `screenshot:` and `network:` when a screenshot was taken or requests were captured. The aria tree carries values and checked states, so one `grep` over it settles a question the envelope did not answer, without asking the page again. `prima status <hash>` prints the envelope of an earlier command again and lists whatever else was kept under the hash; it only reads recorded files, so it needs no browser and outlives the session. `prima status --purpose <text>` captures the current page and lists every command of that purpose with its number, verdict, first failed step and hash; with no browser open it still prints the list. `--json` prints any envelope as JSON.

**A failed action is a failure.** Nothing is retried along a different route and no other element is substituted, so `ok: true` means the action you asked for is the one that landed. A failure adds `### Failure` with the error and the compact ARIA of the page, so you can retarget from the envelope itself instead of opening the artifact files.

### Browsers and sessions

Prima never launches a browser itself; `browser start` and `browser stop` run playwright-cli for it:

```bash
npx explorbot prima browser start https://app.example.com   # runs playwright-cli open with this directory's profile, or reports the session already open
npx explorbot prima browser start https://app.example.com --incognito   # clean profile, no kept logins
npx explorbot prima browser stop                             # runs playwright-cli close
npx explorbot prima browser clear                            # closes the session, removes this directory's profile
```

`browser start` keeps one profile per directory and `--pw-session` in `~/.explorbot/profiles`, so a login survives `browser stop`.

By default prima attaches to the playwright-cli browser of the current workspace and works on the tabs it already has open — driving the same session from both tools is the intended usage. Stopping prima disconnects from an attached browser; it never closes it. The `### Instance` block names the browser you are on.

Prima reaches every browser over a Playwright browser-server endpoint — a playwright-cli session, an `--endpoint`, or an `explorbot browser start` instance — and that client needs the Node build, which is what `npx explorbot prima` and the published `prima` bin run on. Driving a browser by running the CLI from source under Bun does not connect.

Every command takes these:

| Option | Description |
|---|---|
| `--pw-session <title>` | Which playwright-cli session, when several are open for the workspace |
| `--endpoint <ep>` | Attach to a browser server endpoint directly, skipping discovery |
| `-i, --instance <name>` | Which prima-owned browser to talk to; parallel work needs one each |
| `--session [file]` | Cookies and storage persisted across processes; ignored while attached, since the attached session keeps its own |
| `--url <url>` | Page to open when the session has no page yet |
| `--spec <path>` | A Docbot application spec directory or its `index.md`, read as page knowledge. Same as `EXPLORBOT_SPEC` / `PRIMA_CLI_SPEC` |
| `--docs <source>` | Documentation for the Scout agent: a markdown directory, or a git repository URL such as `https://github.com/org/repo/tree/main/wiki` (repeatable). Repositories are cloned under `output/scout/repos` and refreshed once a day; needs `git` on PATH |
| `--ephemeral` | Keep no state between runs. Applies to config-free runs only — with a config file the output directory comes from the config |
| `--framework <name>` | Parsed but not active yet; reported code is CodeceptJS whatever you pass |
| `-c, --config <path>`, `-p, --path <path>` | As on every other Explorbot command |

`--instance` and `--session` answer different questions: `--instance` picks *which browser process* prima drives, `--session` decides *whose cookies* it starts from.

A few commands add their own:

| Command | Option | Description |
|---|---|---|
| `check` | `--expected <outcome>` | An outcome the run must reach; repeat the flag for several |
| `ask` | `--no-vision` | Answer from page structure only, without a screenshot |
| `research` | `--data` | Include data extraction in the map |
| `research` | `--deep` | Expand hidden elements for a deeper map |
| `research` | `--fresh` | Ignore the cached map and research the page again |

Prima carries no logging flags of its own. `DEBUG` in front of a command prints everything the run does — config and browser attachment, every step as it executes, and the debug stream of the agents behind it:

```bash
DEBUG='explorbot:*' prima do "open the account menu" "switch the theme to dark"
```

Without it, a running command writes its current activity to stderr as a single line that each new activity overwrites, erased before the envelope is printed. Piped or captured output is unaffected.

### Session reports

Every command is logged to `output/prima/sessions/` as it runs, so `prima report` needs no browser and outlives the session:

```bash
prima report                      # the session used most recently
prima report --pw-session my-app  # a named playwright-cli session
```

It writes one html and one markdown report — each command with its steps, expected outcomes and the proof recorded for them. The log is written in the format the Testomat.io reporter replays, so the same file can be sent as a run:

```bash
TESTOMATIO=<apiKey> npx @testomatio/reporter replay <the path prima report prints>
```

### Without a config file

Prima follows the same [configuration ladder](#environment-variables) as every other command, so a provider name in the environment is enough:

```bash
EXPLORBOT_AI_PROVIDER=groq npx explorbot prima go https://app.example.com
```

The three inputs a run needs beyond the model come from flags or the environment, so no file has to exist: `--url` / `PRIMA_CLI_URL` for the site, `--spec` / `PRIMA_CLI_SPEC` for collected documentation, and `--knowledge` / `PRIMA_CLI_KNOWLEDGE` for facts such as credentials. Every `EXPLORBOT_*` variable has a `PRIMA_CLI_*` twin that prima reads first.

`pw` still works when no model is usable at all; commands that need one say so and point at the fallback.

## Plan Management

### plans

List saved plans, or show the tests of one plan.

```bash
# CLI
npx explorbot plans
npx explorbot plans output/plans/checkout.md
```

```
# TUI
/plans
/plans checkout
```

### `/plan:save [filename]`

Save the current plan to a file.

```
/plan:save
/plan:save my-checkout-tests
```

Plans are saved to the `output/plans/` directory.

### `/plan:load <filename>`

Load a previously saved plan.

```
/plan:load output/plans/checkout-plan.md
```

The CLI form `npx explorbot plan:load <file> [index]` previews a plan file from the shell. Pass an index to see details for one test.

### `/plan:reload [feature]`

Clear the current plan and regenerate it with the Planner. Pass a feature to change the focus; otherwise the previous focus is reused.

## Page Inspection (TUI)

### `/context:aria`

Print the full ARIA accessibility snapshot of the current page.

```
/context:aria
```

Use it to debug element selectors and read the page structure.

### `/context:html`

Print the combined HTML snapshot of the current page.

```
/context:html
```

Captures fresh page content when the stored snapshot is empty.

### `/context:data`

Extract structured data (tables, lists) from the current page.

```
/context:data
```

AI finds and formats data on the page.

### `/context`, `/context:knowledge`, `/context:experience`

Print the agent-facing context for the current page: combined snapshot, applicable knowledge, or stored experience.

The CLI counterpart is `npx explorbot context <url>` — see [below](#npx-explorbot-context-url).

## Session Commands (TUI)

### `/clean [target]`

Delete generated files from disk — same targets as the CLI `clean` command below.

```
/clean
/clean plans
```

Without a target, it cleans output artifacts and experience files.

### `/exit`

Exit the application gracefully.

```
/exit
/quit
```

## Other CLI Commands

### `npx explorbot init`

Initialize configuration. In an interactive terminal, plain `init` first asks where it should go: **Local** writes `explorbot.config.js` in the current directory, **Global** sets up `~/.explorbot` so explorbot runs from anywhere. The Global option is disabled once a global config exists — reinstall with `--global --force`.

```bash
npx explorbot init
npx explorbot init --config-path ./explorbot.config.js
npx explorbot init --force
```

The local wizard picks the provider, takes the API key (optionally checked with one test AI call), and asks for your app's URL — then writes everything: the key goes into `.env`, the URL into `web.url`, and the models come from `ai.recommendedModels: '<provider>'`. Nothing is left to edit by hand.

Passing `--config-path` or `--path` means local, and so does running outside a terminal (agents, CI): the chooser is skipped and the project config is written with placeholder values instead. Init then prints the exact paths of the files that still need attention, a demo command to try Explorbot on a sample app (`npx explorbot explore https://todomvc.com/examples/react/dist/`), and links to the [VS Code extension](https://testomat.ai/explorbot) and the [docs](https://testomat.ai/docs/explorbot).

`--global` runs the global wizard instead — pick a provider, paste the API key, optionally check it with one test AI call. The wizard writes `~/.explorbot/config.js` with the recommended model ids of this Explorbot version and stores the key in `~/.explorbot/.env`.

```bash
npx explorbot init --global
npx explorbot init --global --provider openrouter --api-key sk-...   # no wizard
npx explorbot init --global --force                                  # reinstall
```

The global config holds models and keys, never a site: every command names the site it runs against.

| Option | Description |
|--------|-------------|
| `-c, --config-path <path>` | Path for the project config file |
| `-f, --force` | Overwrite an existing config file |
| `-p, --path <path>` | Working directory for initialization |
| `-g, --global` | Configure `~/.explorbot` to run from anywhere |
| `--provider <name>` | AI provider for the global config, skips the wizard |
| `--api-key <key>` | API key stored in `~/.explorbot/.env` (local init: written to the project `.env`) |
| `--url <url>` | Web application URL written to `web.url` in the local config |

See [Configuration](configuration.md#running-from-anywhere-the-global-installation) for the directory layout and how a site is resolved.

### `npx explorbot sites`

List the sites registered in the global installation — folder name, base URL, last run, and the [per-site config](configuration.md#per-site-configuration) each one uses. Sites register themselves the first time you explore them by URL.

```bash
npx explorbot sites
```

```
Registered sites (2):
  app.example.com    https://app.example.com    last run 2026-09-16 09:57
                     /home/you/.explorbot/sites/app.example.com/explorbot.config.js
  other.example.com  https://other.example.com  last run 2026-09-01 10:00
                     inherits global config
```

### `npx explorbot skills [name...]`

Install the skills that teach a coding agent — Claude Code, Codex, OpenCode — to use this CLI. The skills ship inside the package, so an installed skill always describes the version that is installed. Without arguments, or with `skills list`, print the bundled skills.

```bash
npx explorbot skills                       # print the bundled skills
npx explorbot skills install                # all of them into this project
npx explorbot skills install explorbot-plan # one of them
npx explorbot skills install --global       # into the home directory
```

Each skill lands twice: as `<name>/SKILL.md` under `.claude/skills` and under `.agents/skills`. Re-running the install overwrites the skill files and leaves anything else in those folders alone. An unknown name, or a package that bundles no skills, exits `1`.

`npx explorbot prima skills install` does the same for the `prima` skill only; `npx explorbot prima skills install explorbot-fundamentals` installs any other bundled skill.

### `npx explorbot clean [target]`

Clean generated files. Targets: `states`, `research`, `plans`, `tests`, `experiences`, `output`.

```bash
npx explorbot clean                  # output artifacts + experience files
npx explorbot clean experiences      # only experience files
npx explorbot clean plans            # only test plans
```

Without a target, cleans everything under `output/` plus the `experience/` directory.

### `npx explorbot shell <url> <command>`

Run a single CodeceptJS command on a page and exit. Use it for quick checks from a script.

```bash
npx explorbot shell /login "I.see('Sign in')"
```

### `npx explorbot context <url>`

Print page context (URL, headings, knowledge, experience, interactive elements) for a URL and exit. It does not take the common browser flags — its options are:

```bash
npx explorbot context /dashboard
npx explorbot context /dashboard --full --session auth.json
```

| Option | Description |
|--------|-------------|
| `-p, --path <path>` | Working directory path |
| `-c, --config <path>` | Path to configuration file |
| `--session [file]` | Save/restore browser session from file |
| `--full` | Include HTML and all data |
| `--compact` | Compact view with summaries |
| `--attached` | Only auto-attached sections (default) |
| `--visual` | Annotate elements on screenshot and print screenshot path |
| `--screenshot` | Alias for `--visual` |

### `npx explorbot extract-rules <agent>`

Extract an agent's built-in rules (including planning styles) to your `rules/` directory so you can customize them. Planning styles live under the `styles/` subdirectory and extract with the rest of the agent's rules.

```bash
npx explorbot extract-rules planner        # extracts to rules/planner/ (incl. styles/)
npx explorbot extract-rules chief          # extracts to rules/chief/
npx explorbot extract-rules planner -d ./my-rules  # custom directory
```

After extraction, edit the markdown files to change how the agent behaves. See [Configuration: Rules](./configuration.md#rules) for details.

### `npx explorbot add-rule [agent] [name]`

Create a rule file for an agent under `rules/<agent>/`. Without arguments, opens an interactive form. Also available in the TUI as `/add-rule [agent] [name]`.

```bash
npx explorbot add-rule                                  # interactive
npx explorbot add-rule tester wait-for-toasts
npx explorbot add-rule tester admin-creds --url "/admin/*"
```

| Option | Description |
|--------|-------------|
| `--url <pattern>` | URL pattern for this rule |

## Direct Browser Control (TUI)

Besides slash commands, you can run CodeceptJS commands directly in the TUI:

```
I.amOnPage('/login')
I.click('Submit')
I.fillField('email', 'test@example.com')
I.see('Welcome')
I.waitForElement('.modal', 5)
```

All [CodeceptJS Playwright helpers](https://codecept.io/helpers/Playwright/) are available. For a one-shot equivalent from the shell, use `npx explorbot shell <url> <command>`.

## Keyboard Shortcuts (TUI)

| Key | Action |
|-----|--------|
| `ESC` | Enable input / cancel current action |
| `Ctrl+T` | Toggle session timer display |
| `Ctrl+C` | Exit application |
