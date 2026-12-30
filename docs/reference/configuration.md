# Configuration

Explorbot reads its settings from `explorbot.config.js` or `explorbot.config.ts` in your project root.

## Quick start

```javascript
import { createGroq } from '@ai-sdk/groq';

const groq = createGroq({
  apiKey: process.env.GROQ_API_KEY,
});

export default {
  web: {
    url: 'http://localhost:3000',
  },
  ai: {
    model: groq('openai/gpt-oss-20b'),
  },
};
```

To set up a provider — OpenAI, Anthropic, Groq, Cerebras, Google, or Azure — see [AI providers](../basics/providers.md).

## Rules

Rules are markdown files that change how an agent behaves. They live in `rules/`, one folder per agent:

```
rules/
  researcher/         # Rules for the Researcher agent
    check-tooltips.md
  tester/             # Rules for the Tester agent
    wait-for-toasts.md
    admin-credentials.md
  planner/            # Rules + styles for the Planner agent
    no-delete-tests.md
    styles/
      normal.md
      psycho.md
      curious.md
```

Each rule file is plain markdown. Its content is appended to the agent's prompt.

### Configuring rules

Add a `rules` array to any agent's config. Each entry is either a filename (loads for all URLs) or an object mapping a URL pattern to a filename:

```javascript
ai: {
  agents: {
    tester: {
      rules: [
        'wait-for-toasts',                    // loads rules/tester/wait-for-toasts.md for all URLs
        { '/admin/*': 'admin-credentials' },  // loads rules/tester/admin-credentials.md only on /admin pages
      ],
    },
    researcher: {
      rules: [
        'check-tooltips',                     // loads rules/researcher/check-tooltips.md
        { '/users/*': 'user-testing' },       // loads rules/researcher/user-testing.md for /users and subpages
      ],
    },
    planner: {
      rules: [
        { '/checkout/*': 'payment-rules' },   // loads rules/planner/payment-rules.md for checkout pages
      ],
    },
  },
}
```

URL patterns work the same as [knowledge files](../workflow/knowledge.md#url-patterns): `*`, `/exact`, `/path/*`, `^regex$`, and glob patterns.

### Planning styles

The Planner and Chief agents cycle through styles — different testing approaches applied on each planning round. Built-in styles are `normal`, `psycho` (stress-testing), and `curious` (coverage gaps).

To change a style, extract the built-in ones and edit them:

```bash
npx explorbot extract-rules planner
```

This copies the planner's built-in rules, including the `styles/` folder, to `rules/planner/`. Edit them freely. Explorbot loads your `rules/` directory first and falls back to the built-in styles.

Set which styles to use, and their order, in config:

```javascript
ai: {
  agents: {
    planner: {
      styles: ['normal', 'psycho', 'curious'],  // default order
    },
  },
}
```

### Rules vs knowledge vs systemPrompt

| Mechanism | Purpose | URL-aware | File-based |
|-----------|---------|-----------|------------|
| **Rules** | Agent-specific instructions | Yes | Yes (`rules/<agent>/`) |
| **Knowledge** | App domain info (credentials, data) | Yes | Yes (`knowledge/`) |
| **systemPrompt** | Quick inline instructions | No | No (in config) |

Rules and `systemPrompt` work together: rules from files load first, then `systemPrompt` is appended.

## Tips

### Handle slow pages

```javascript
playwright: {
  timeout: 60000,
  waitForNavigation: 'networkidle',
}
```

### Use cheaper models for simple tasks

```javascript
ai: {
  model: groq('openai/gpt-oss-20b'),  // Default: fast and smart model
  agents: {
    // Fastest model for summarization
    'experience-compactor': { model: groq('llama-3.1-8b-instant') },
  },
}
```

### Run in Docker or CI

```javascript
playwright: {
  show: false,
  args: [
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
  ],
}
```

### Trace AI calls with Langfuse

```javascript
ai: {
  langfuse: {
    enabled: true,
    publicKey: process.env.LANGFUSE_PUBLIC_KEY,
    secretKey: process.env.LANGFUSE_SECRET_KEY,
  },
}
```

See [Observability](../contributing/observability.md) for details.

## Agent configuration

Each agent takes its own model and system prompt.

### Available agents

| Agent | Purpose |
|-------|---------|
| `tester` | Executes test scenarios |
| `planner` | Generates test plans |
| `researcher` | Analyzes page structure |
| `navigator` | Handles browser navigation |
| `pilot` | Supervises test execution, detects stuck patterns |
| `driller` | Drills page components to learn interactions |
| `captain` | Orchestrates user commands |
| `experience-compactor` | Compresses experience data |
| `quartermaster` | Accessibility analysis |
| `historian` | Session recording, generates CodeceptJS or Playwright test files |
| `rerunner` | Heals failing steps when re-running generated tests |
| `analyst` | Writes the end-of-session markdown report |
| `fisherman` | Prepares test data through API requests |
| `scout` | Retrieves relevant documentation for the Planner |
| `chief` | API test planning |
| `curler` | API test execution |

### Agent options

```javascript
agents: {
  tester: {
    model: groq('openai/gpt-oss-20b'),    // Override default model
    enabled: true,                  // Enable/disable agent
    rules: ['wait-for-toasts'],    // Load rules from rules/tester/
    systemPrompt: '...',           // Append to system prompt (inline)
    beforeHook: { /* ... */ },     // Run before agent executes
    afterHook: { /* ... */ },      // Run after agent completes
  },
}
```

| Option | Type | Description |
|--------|------|-------------|
| `model` | `LanguageModel` | Model instance for this agent (overrides default) |
| `enabled` | `boolean` | Enable or disable the agent |
| `rules` | `Array<string \| Record<string, string>>` | Rule files to load from `rules/<agent>/` (URL-aware). See [Rules](#rules) |
| `systemPrompt` | `string` | Additional instructions appended to the agent's prompt (inline fallback) |
| `beforeHook` | `Hook \| HookPatternMap` | Code to run before agent execution |
| `afterHook` | `Hook \| HookPatternMap` | Code to run after agent execution |
| `toolChoice` | `'auto' \| 'required' \| 'none'` | Forces this tool-choice mode on every tool call the agent makes, replacing the agent's own choice and `ai.toolChoice`. Set `'auto'` for a model whose provider accepts no other mode |

Some agents take extra options: `pilot` accepts `stepsToReview` (recent steps reviewed per check, default 5); `planner` accepts `styles` (see [Planning styles](#planning-styles)) and `docsWeight` (share of scenarios grounded in documentation when Scout is enabled, default 70); `scout` accepts `dirs` (see [Scout agent](#scout-agent)); `rerunner` accepts `healLimit` (max heal attempts, default 3) and `recipes` (custom heal recipes, see [Rerunning Tests](../web-testing/rerun.md)). Researcher and Historian options are documented below.

See [Agent hooks](../web-testing/hooks.md) for hook configuration.

### Researcher agent options

The Researcher takes all standard agent options plus options that control interactive exploration:

| Option | Type | Description |
|--------|------|-------------|
| `maxExpandableClicks` | `number` | Maximum expandable elements clicked during deep analysis (default: 10) |
| `errorPageTimeout` | `number` | Seconds to wait for a blank or barely rendered page to finish loading before research; uses the same readiness checks as every action, and the judge when `ai.decisionModel` is set (default: 10, `0` disables the wait) |
| `timeout` | `number` | Seconds a page research may take while planning or testing. If the UI map is not written by then, the run continues with the ARIA snapshot of the page and does not research that page again in this session; a map that is already written is kept (default: 60, `0` removes the limit). The `research` command, `prima research` and `docs collect` have no limit |
| `focusSections` | `string[]` | CSS selectors that narrow research to a matching element when present (e.g. an open modal or drawer). First match wins. Applies only to the per-section fallback used after a truncated research response. |

```javascript
ai: {
  agents: {
    researcher: {
      maxExpandableClicks: 15,
      focusSections: ['[role="dialog"]'],
    },
  },
}
```

See [Researcher agent](../web-testing/researcher.md) for full documentation and examples.

### Historian agent options

| Option | Type | Description |
|--------|------|-------------|
| `framework` | `'codeceptjs' \| 'playwright'` | Output format for generated test files. Default: `'codeceptjs'`. |

```javascript
ai: {
  agents: {
    historian: {
      framework: 'playwright',
    },
  },
}
```

With `'playwright'`, runs are saved as `@playwright/test` `.spec.ts` files using the actual Playwright calls captured at runtime. See [Automated tests](../web-testing/automated-tests.md).

See [AI providers](../basics/providers.md) for recommended models and provider setup.

### Fisherman agent

Fisherman prepares test data over the API before a scenario runs, and can also answer questions about data that already exists without creating or changing anything. Pilot reaches this read-only capability through its `askApi(question)` tool, calling it to check whether suitable data is already there — or to get the exact name or id of an existing record — before deciding whether to create anything through `precondition()`. In replicate mode, where Fisherman learns the API by watching browser traffic instead of reading a spec, the read endpoints it can query come from successful GET requests observed in the browser, alongside the write endpoints already captured from XHR traffic. The endpoint list shown to the model names only the path and its query-parameter names, never their values; the underlying capture on disk holds the full request URL and headers — what write captures already hold — but no response body.

### Scout agent

Scout retrieves documentation relevant to the page being planned and hands it to the Planner as a `<docs_context>` block, so scenarios can be grounded in what the application documents say. It runs when there is documentation to search, set by `--requirements`, `--spec`, `--docs` or the config:

```javascript
ai: {
  agents: {
    scout: {
      enabled: true,          // Set to false to keep Scout off
      dirs: ['docs'],         // Extra markdown directories to search, beyond the spec bundle
    },
    planner: {
      docsWeight: 70,         // Roughly 70% of scenarios exercise documented behavior, the rest explore beyond it
    },
  },
},
```

| Option | Type | Description |
|--------|------|-------------|
| `enabled` | `boolean` | Default: on when there is documentation to search. `false` keeps Scout off. |
| `dirs` | `string[]` | Markdown directories added to the corpus, resolved relative to the project. An entry may also be a git repository URL such as `https://github.com/org/repo/tree/main/wiki`: it is cloned under `output/scout/repos` (refreshed once a day, needs `git` on PATH) and only the named sub-path is searched. The `--docs` flag adds entries for one run. |

The corpus combines the [application spec](../workflow/application-spec.md) bundle (`--spec` / `EXPLORBOT_SPEC` / `dirs.spec`, set by `explorbot docs collect`) with the `--requirements` folders and the `dirs` above. Scout gets the folders and searches them itself with `bash` and `readFile`, so any number of files in any layout works. The search runs in a sandbox that sees only these folders and cannot change them; nothing has to be installed. Hidden files and folders are searched only when Scout asks for them. Pages already injected for the current URL as `<application_spec>` are named to Scout, so it does not report them again.

### Explore

```javascript
explore: {
  prefer: ['**/launch', '/settings/*'],
  maxDepth: 3,
},
```

| Option | Type | Description |
|--------|------|-------------|
| `prefer` | `string[]` | URL patterns of deep pages that `explore` and `freesail` steer toward first. Default: none. |
| `maxDepth` | `number` | How many page levels below the start page sub-page discovery may follow, counting both pages tests land on and links on explored pages. Default: `3`. |

`explore` discovers sub-pages from the pages its tests land on and from the links on explored pages, recursively up to `maxDepth` levels, so a page several clicks away is reached when a test or a link leads there. A page that opens only after a flow is started, or that lies outside the start page's path, needs `prefer`: before testing the start page, Explorbot navigates to a page matching each pattern (following a link on the current page when one fits, otherwise planning the way there with the Navigator), tests it with every planning style, returns to the start page, and gives any other page matching a pattern priority over the planner's choice during sub-page discovery. A pattern already covered by a plan is skipped, so one dynamic page stands for its whole family. `prefer` is not the only source: every page with a dynamic id that has a saved plan under `output/plans` is remembered as a pattern for the next run, so a deep page reached once is reached again with a fresh id without any configuration; the remembered list is printed at the start of the run.

Patterns use the same grammar as knowledge `url:` ([URL Patterns](../workflow/knowledge.md#url-patterns)): an exact path, a `/*` prefix, a `^regex`, or a glob such as `**/launch` for a page at any depth. `--prefer` on the command line overrides this key.

## Playwright settings

### Browser selection

```javascript
playwright: {
  browser: 'chromium',  // Most compatible
  // browser: 'firefox',  // Better privacy testing
  // browser: 'webkit',   // Safari/iOS testing
}
```

### Browser engine

`engine` holds the settings of each browser engine, and `defaultEngine` picks the one a run uses: `playwright` (the default, launches the selected browser itself) or `moli` or `lightpanda`, which start their own server — or attach to `endpoint` — and are driven over CDP. `--engine <name>` and its environment twin `EXPLORBOT_ENGINE` override the default for one run and read that engine's settings here. The `playwright` section keeps configuring the helper for every engine. The other engines drive Chromium only. See [Browser engines](../web-testing/engines.md).

```javascript
defaultEngine: 'moli',             // 'playwright' (default) | 'moli' | 'lightpanda'
engine: {
  moli: {
    // endpoint: 'http://127.0.0.1:9222', // attach to a running server; omit to start one
    // binary: 'moli',                    // or the MOLI_PATH / LIGHTPANDA_PATH environment variable
    // args: ['--realtime'],              // arguments of "moli serve" or "lightpanda serve"
  },
},
```

### Viewport and window size

```javascript
playwright: {
  windowSize: '1920x1080',
  viewport: {
    width: 1920,
    height: 1080,
  },
}
```

### Browser context options

```javascript
playwright: {
  ignoreHTTPSErrors: true,
  bypassCSP: true,
  userAgent: 'Mozilla/5.0 (Explorbot)',
  locale: 'en-GB',
  colorScheme: 'dark',
  basicAuth: { username: 'user', password: 'pass' },
  emulate: { ...devices['iPhone 13'] },
}
```

The browser session (cookies, localStorage) is restored when you launch with `--session` — see [commands.md](./commands.md#--session).

### Loading Indicators

For SPAs, `domcontentloaded` can happen before the application finishes loading page data. Use `spinnerSelectors` to tell Explorbot which loading indicators should be treated as part of page readiness:

```javascript
playwright: {
  waitForTimeout: 5000,
  spinnerSelectors: ['.spinner', '.loading', '[aria-busy="true"]'],
}
```

Explorbot waits for `domcontentloaded`, then races Playwright `networkidle`, visible configured spinners becoming hidden, or timeout before capturing the page state. If no configured spinner is visible on a page, the spinner rule is ignored for that page.

## Directory Structure

The default layout:

```
your-project/
├── explorbot.config.js
├── knowledge/           # Domain hints (you create these)
│   └── login.md
├── rules/               # Agent-specific rules (you create these)
│   ├── tester/
│   │   └── wait-for-toasts.md
│   └── planner/
│       └── styles/      # Custom planning styles
├── experience/          # Learned patterns (auto-generated)
│   └── abc123.md
└── output/              # Test results (auto-generated)
    ├── states/
    ├── research/
    ├── plans/
    ├── tests/
    ├── reports/
    └── docs/
```

Change the paths:

```javascript
dirs: {
  spec: './test/spec',
  knowledge: './test/knowledge',
  experience: './test/experience',
  output: './test/output',
}
```

## Environment variables

Keep secrets in environment variables:

```bash
# .env
GROQ_API_KEY=gsk_...
LANGFUSE_PUBLIC_KEY=pk-...
LANGFUSE_SECRET_KEY=sk-...
```

Reference them in config:

```javascript
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });

export default {
  ai: {
    model: groq('openai/gpt-oss-20b'),
    langfuse: {
      enabled: true,
      publicKey: process.env.LANGFUSE_PUBLIC_KEY,
      secretKey: process.env.LANGFUSE_SECRET_KEY,
    },
  },
};
```

## Config file locations

Explorbot looks for a config file in this order:

1. `explorbot.config.js`
2. `explorbot.config.mjs`
3. `explorbot.config.ts`
4. `config/explorbot.config.js`
5. `config/explorbot.config.mjs`
6. `config/explorbot.config.ts`
7. `src/config/explorbot.config.js`
8. `src/config/explorbot.config.mjs`
9. `src/config/explorbot.config.ts`
10. `~/.explorbot/config.js` (or `.mjs`, `.ts`) — the global installation, extended per site by `~/.explorbot/sites/<host>/explorbot.config.js`

Or pass a custom path:

```bash
npx explorbot explore /dashboard --config ./custom/path/config.js
```

The `EXPLORBOT_*` variables sit between the two files: they are used when the working directory has no config of its own, and they win over the global installation, so a machine-wide setup never overrides what a single command asked for. Whatever wins is used as a whole — configs never merge with each other.

Env files fill in rather than override: the `.env` of the working directory is read first, then `~/.explorbot/.env` supplies only the keys still unset, so a project key and a real environment variable both beat a global one.

### Running from anywhere: the global installation

`npx explorbot init --global` configures AI models and keys once in `~/.explorbot`, so explorbot commands work in any directory without a project. Every explored site gets its own folder that persists between runs:

```
~/.explorbot/
├── config.js                    # AI models and keys, shared by every site
├── .env
└── sites/
    ├── app.example.com/
    │   ├── explorbot.config.js  # this site's settings, extends config.js
    │   ├── site.json            # base URL, first and last run
    │   ├── knowledge/
    │   ├── experience/
    │   └── output/              # states, plans, reports, tests
    └── localhost_3000/
```

The folder name is the host and port of the site, lowercased, with characters invalid in directory names replaced by `_`.

Global mode runs with full project semantics — experience is read and written, the Historian saves generated tests, reports land in the site's `output/` — so the tool keeps learning your app across runs.

The site comes from the URL of the command, or from `EXPLORBOT_URL`:

```bash
npx explorbot explore https://app.example.com/login   # registers the site on first visit
npx explorbot explore app.example.com/dashboard       # later runs: reference it by host
npx explorbot sites                                   # list registered sites
```

A `dirs` section in the global config is ignored in favor of the layout above. A `web.url` is allowed and acts as the default site for commands that pass no URL of their own.

#### Per-site configuration

`~/.explorbot/config.js` holds what every site shares — models, keys, reporter settings. Anything one site needs differently goes in its own `explorbot.config.js`, written into the site folder the first time that site is explored:

```javascript
// Config for https://app.example.com
// Extends ~/.explorbot/config.js — set only what differs.
const config = {
  web: {
    url: 'https://app.example.com',
  },

  ai: {
    model: 'openrouter/anthropic/claude-sonnet-5',
  },

  playwright: {
    show: true,
  },
};

export default config;
```

The two are merged section by section, and the site wins. A site that overrides `ai.model` keeps the global `ai.visionModel`. Use it to give a slow or unusual app a stronger model, a visible browser, or its own reporter settings, without changing how every other site runs.

`web.url` is required, and must be the site the folder belongs to — it is what makes the file readable on its own rather than meaningful only by where it sits. Explorbot refuses to run when it is missing or names a different site, instead of quietly ignoring the mismatch. To configure a different site, explore it and edit the config in its own folder.

`dirs` and the base URL stay owned by the layout above and cannot be overridden. The file is never rewritten once created, and a site without one simply uses the global config.

Per-site configs apply to the global installation only. A directory with its own `explorbot.config.js` and the `EXPLORBOT_*` environment mode below both resolve to a single config with nothing to extend.

### Running without a config file

When the working directory has no config file and `EXPLORBOT_AI_PROVIDER` (or `EXPLORBOT_AI_MODEL`) is set, Explorbot synthesizes a configuration from `EXPLORBOT_*` environment variables, in preference to a global installation. Output goes to the site folder `~/.explorbot/sites/<host>/` (`EXPLORBOT_OUTPUT` overrides it, `EXPLORBOT_EPHEMERAL=1` sends it to a temp directory instead), experience is written there and reused by later runs against the same host unless the run is ephemeral, and the Historian is off. This is meant for one-liner CI jobs, demos, and coding agents — see [Agentic Usage](../workflow/agentic-usage.md) for the variable list and the trade-offs.

## Full configuration reference

```javascript
export default {
  // Application URL (required — or set playwright.url instead)
  web: {
    url: 'http://localhost:3000',
  },

  // API testing (optional)
  api: {
    baseEndpoint: 'http://localhost:3000/api/v1',
    spec: ['http://localhost:3000/api/openapi.json'],
    headers: { 'Content-Type': 'application/json' },
    // bootstrap: async ({ headers, baseEndpoint }) => { ... },
    // teardown: async ({ headers, baseEndpoint }) => { ... },
  },

  // Browser automation settings (url is inherited from web.url if not set)
  playwright: {
    browser: 'chromium',           // 'chromium' | 'firefox' | 'webkit'
    show: false,                   // Show browser window
    windowSize: '1280x720',        // Browser window size
    slowMo: 0,                     // Slow down actions (ms)
    timeout: 30000,                // Default timeout (ms)
    waitForNavigation: 'load',     // 'load' | 'domcontentloaded' | 'networkidle'
    waitForTimeout: 1000,          // Wait after navigation (ms)
    spinnerSelectors: [],          // Loading indicators to wait for before page capture
    ignoreHTTPSErrors: false,      // Ignore HTTPS certificate errors
    userAgent: 'custom-agent',     // Custom user agent string
    viewport: {
      width: 1280,
      height: 720,
    },
    args: ['--disable-gpu'],       // Browser launch arguments
    chromium: { args: [] },        // Chromium-specific args
    firefox: { args: [] },         // Firefox-specific args
    webkit: { args: [] },          // WebKit-specific args
  },

  // Browser engines: settings per engine, and the one a run uses (optional)
  // defaultEngine: 'moli',        // 'playwright' (default) | 'moli' | 'lightpanda'; see web-testing/engines.md
  engine: {
    // moli: {
    //   endpoint: 'http://127.0.0.1:9222', // attach to a running engine server instead of starting one
    //   binary: 'moli',                    // engine binary, or the MOLI_PATH environment variable
    //   args: ['--realtime'],              // engine server arguments
    // },
  },

  // AI provider settings
  ai: {
    model: groq('openai/gpt-oss-20b'),   // Default model instance (required)
    recommendedModels: 'openrouter',     // Fills every unset role from this provider's bundled recommendations; explicit roles win
    visionModel: groq('meta-llama/llama-4-scout-17b-16e-instruct'),  // Model for screenshot analysis; setting it enables vision features
    decisionModel: { provider: 'openrouter', model: 'typesafe/jev-1.13' }, // Optional; see providers docs
    toolChoice: 'auto',            // Optional; forces this tool-choice mode for every agent. recommendedModels sets it when the provider needs it
    reasoning: { model: 'low' },   // Optional; default reasoning effort per role (model, visionModel, agenticModel). recommendedModels sets it when a model needs it; an agent's own reasoning wins
    config: {},                    // Additional provider config
    langfuse: {                    // Observability settings
      enabled: true,
      publicKey: 'pk-...',
      secretKey: 'sk-...',
      baseUrl: 'https://cloud.langfuse.com',
    },
    agents: {                      // Per-agent configuration
      tester: {
        model: groq('openai/gpt-oss-20b'),
        enabled: true,
        rules: ['wait-for-toasts', { '/admin/*': 'admin-creds' }],
        systemPrompt: '...',       // Inline fallback
      },
      planner: {
        styles: ['normal', 'psycho', 'curious'],
        rules: [{ '/checkout/*': 'payment-rules' }],
      },
      researcher: {                // Researcher-specific options
        model: groq('openai/gpt-oss-20b'), // Override default model
        enabled: true,             // Enable/disable agent
        systemPrompt: '...',       // Additional instructions
        maxExpandableClicks: 10,   // Max expandable elements clicked in deep analysis
        errorPageTimeout: 10,      // Seconds to wait for page to settle (0 disables)
        timeout: 60,               // Seconds before a run continues without research (0 disables)
        focusSections: [],         // CSS selectors that narrow per-section research
      },
      pilot: { stepsToReview: 5 }, // Recent steps the Pilot reviews
      navigator: { /* ... */ },
      captain: { /* ... */ },
      driller: { /* ... */ },
      'experience-compactor': { /* ... */ },
      quartermaster: { /* ... */ },
      historian: { /* ... */ },
      fisherman: { /* ... */ },
      scout: { enabled: true, dirs: ['docs'] }, // Documentation retrieval for the Planner
      rerunner: { /* ... */ },
      analyst: { /* ... */ },
    },
  },

  // HTML processing settings
  html: {
    minimal: {
      include: ['form', 'button', 'input'],
      exclude: ['script', 'style'],
    },
    combined: {
      include: ['*'],
      exclude: ['script', 'style', 'svg'],
    },
    text: {
      include: ['p', 'h1', 'h2', 'h3', 'span'],
      exclude: ['nav', 'footer'],
    },
  },

  // Action execution settings
  action: {
    delay: 1000,                   // Delay between actions (ms)
    retries: 3,                    // Retry failed actions
    timeout: 3000,                 // Max time a single click/fill may block (ms)
  },

  // Regex to detect dynamic URL segments (IDs, slugs) for plan deduplication
  // Built-in patterns (numeric, UUID, ULID, hex) are always active
  // dynamicPageRegex: 'your-custom-pattern',

  // Directory paths
  dirs: {
    spec: 'spec',                     // Application specification bundle
    knowledge: 'knowledge',        // Domain knowledge files
    experience: 'experience',      // Learned patterns
    output: 'output',              // Test results and logs
  },

  // Experience recording
  experience: {
    disabled: true,                // Stop writing experience; reading still works
    maxReadLines: 100,             // Lines of experience injected into prompts
    forgetUnusedAfterDays: 15,     // Compactor drops records never used this many days after being added; 0 or false keeps them
  },

  // Explore and freesail: deep pages to reach and test first, and how deep discovery goes
  explore: {
    prefer: ['**/launch'],         // URL patterns (same grammar as knowledge `url:`), explored before sub-page discovery
    maxDepth: 3,                   // Page levels below the start page that sub-page discovery may follow
  },
};
```

## See also

- [API testing](../api-testing/basics.md) — API testing setup and commands
- [AI providers](../basics/providers.md) — provider setup examples
- [Decisions](../web-testing/decisions.md) — the optional decision model and its fallbacks
- [Browser engines](../web-testing/engines.md) — Playwright, Moli and the engine probe
- [Agents](../web-testing/agents.md) — agent descriptions and workflows
- [Agent hooks](../web-testing/hooks.md) — custom code before and after an agent runs
- [Researcher agent](../web-testing/researcher.md) — Researcher configuration and usage
- [Planner agent](../web-testing/planner.md) — planning styles and customization
- [Knowledge files](../workflow/knowledge.md) — domain knowledge format
- [Application specs](../workflow/application-spec.md) — reusable application documentation format
- [Observability](../contributing/observability.md) — Langfuse integration
