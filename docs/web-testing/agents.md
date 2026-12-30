# AI Agents

Explorbot splits the testing workflow across specialized AI agents. Each agent handles one part of the work, which keeps it focused and keeps token costs down.

## Agent Overview

```mermaid
flowchart LR
    A[Navigator] --> B[Researcher] --> C[Planner] --> D[Tester]
    A -- "goes to page" --> B
    B -- "analyzes UI" --> C
    C -- "suggests tests" --> D
    D -- "runs tests" --> A
    E[Pilot] -.->|supervises| D
```

## Navigator Agent

Handles browser interactions: clicks, drag and drop, form fills, and navigation.

The Navigator runs CodeceptJS commands in the browser. When a selector fails, it tries other locator strategies and resolves the interaction without stopping the run. It remembers what worked and what didn't, so failed selectors don't keep killing your runs and tests survive UI changes.

Commands that use Navigator:
- `/navigate <target>`
- `I.click()`, `I.fillField()`, `I.amOnPage()`, etc.

## Researcher Agent

Analyzes pages to find what's actually on them.

The Researcher discovers every interactive element, including content hidden in accordions, dropdowns, and modals. It maps navigation paths and form structures, extracts data from tables and lists, and filters out noise like cookie banners and ads. The result is a complete map of what you can test, with form validation rules documented.

Commands that use Researcher:
- `npx explorbot research /path` (CLI)
- `/research [path]` (TUI)
- `/research --deep` — expand hidden elements
- `/research --data` — extract page data

Explicit research always captures a screenshot; a configured vision model analyzes it.

See [Researcher Agent](./researcher.md) for configuration and usage.

## Planner Agent

Generates test scenarios from research findings.

The Planner writes business-focused scenarios with priority levels (critical/important/high/normal/low) and expected outcomes for verification. It balances positive and negative cases, skips scenarios you already have, and cycles through planning styles (normal, psycho, curious) to broaden coverage across iterations. You can add your own styles and page-specific rules. With the Scout agent enabled, it also plans from collected documentation, weighted by `docsWeight`.

Commands that use Planner:
- `/plan [--focus <feature>]`
- `/explore`

See [Planner Agent](./planner.md) for planning styles, customization, and configuration.

## Scout Agent

Retrieves documentation relevant to the page being planned.

Scout searches the collected documentation corpus — the [application spec](../workflow/application-spec.md) from `explorbot docs collect` plus any extra markdown directories you configure — and reports the documented capabilities, states and transitions that matter for the current page and focus. The Planner receives them as a `<docs_context>` block and grounds part of its scenarios in them. Pages already injected as `<application_spec>` for the current URL are not repeated. Scout runs when there is documentation to search; `ai.agents.scout.enabled: false` turns it off.

See [Configuration: Scout agent](../reference/configuration.md#scout-agent).

## Tester Agent

Runs the planned scenarios.

The Tester executes scenarios step by step and adapts when something goes wrong. It tracks state changes during execution, records actual results against expected ones, and uses research context to make decisions. It handles unexpected modals and popups, recovers from minor failures on its own, and produces detailed execution logs.

Commands that use Tester:
- `/test [scenario]`
- `/explore`

## Pilot Agent

Supervises the Tester and steps in when a test gets stuck.

The Pilot keeps a separate conversation to track progress over time. It detects stuck patterns — loops, repeated failures, no page changes — and decides what context the Tester needs next (HTML, ARIA, UI map). When automated recovery fails, it asks the user for help instead of giving up.

Because the Pilot sees only tool summaries rather than raw HTML, you can run it on a smarter model without a token cost explosion.

The Pilot intervenes when:
- Actions succeed but the page doesn't change (wrong element)
- The same action repeats several times (loop)
- The same locator keeps failing (need a different approach)
- Only research or context calls run, with no action tools (no progress)
- The Tester only gathers proof of something that already happened, or runs JavaScript in the page instead of using it as a user would

These reviews run every few steps, also when the test stays on one page.

The Pilot also gives the final verdict. A test can save an item that the page then does not show. What happens next depends on whether the page can show the whole list. The Pilot scrolls the longest list, puts the scroll position back, and looks for paging controls or a stated total such as `1-25 of 310`:

| List on the page | Save request accepted | Verdict |
|---|---|---|
| Loads more as it is scrolled, has more pages, or states a total above the rows shown | yes | passed, with a notice that the item was not seen on the page |
| Swaps its rows while it is scrolled, as virtual lists do | yes | passed, with a notice that the page could not settle it |
| None of these | yes | failed |
| Any | no | the accepted-request rule does not apply |

## Analyst Agent

Produces a human-readable session report after `/explore` and `/freesail` runs.

The Analyst reads every test in the session — scenario, expected outcome, final result, notes, and step log. It clusters findings by root cause: three tests that fail on the same control become one defect with three test references, not three rows. It separates product defects from automation problems, so an element the test could not click is not reported as a bug.

The report is plain markdown: a one-to-two sentence headline about the feature state (no test counts), then `## Coverage`, `## What works`, `## Defects` (each with a `[High]`/`[Medium]`/`[Low]` severity tag, reproduce steps, and one-line evidence), `## UX issues`, and `## Execution Issues`. Empty sections are omitted.

It runs automatically at the end of `/explore` (per-run) and on app exit (session-wide, across multiple `/explore` or `/freesail` runs). The same markdown goes to the console, to `output/reports/<mode>-<sessionName>.md`, and — when the reporter is enabled — to the Testomat.io run description.

Configuration:

```javascript
export default {
  ai: {
    agents: {
      analyst: {
        // model: openai('gpt-4o'),       // override the model
        // systemPrompt: 'Focus on...',   // append guidance to the prompt
        // enabled: false,                // disable the analyst entirely
      },
    },
  },
};
```

The Analyst resolves its model like other agentic tasks: the agent-specific `model`, then `ai.agenticModel`, then `ai.model`.

## Captain Agent

Handles your direct requests in the TUI and recovers the session when something breaks.

The Captain steps in when a slash command isn't enough — answering questions about your setup, inspecting tests and page states, and reading recent output before it replies. It works in four modes:

- **idle** — plan management, project inspection, knowledge and experience files; available before any page loads
- **web** — page interaction, navigation, and browser diagnostics
- **test** — test timeline, state inspection, generated code and logs
- **heal** — browser and test recovery when an active test loses its page or browser

When a test hits a fatal browser error, the Captain tries to recover — reload, restart the browser, open a fresh tab, or close extra tabs — before the test is stopped, then tells the Tester how to continue. It runs on explicit TUI requests and on test interrupts (stop, pass, skip, or redirect a running test).

Wherever Explorbot opens a page, plans a page or starts a test, including in `explore` and `freesail`, the Captain also takes over when another agent reports it is blocked:

- the Planner can't plan a page, for example because it shows a sign-in form
- the Navigator can't reach a page after all its attempts
- the page open at a test's start isn't where that test can start; this check needs [`ai.decisionModel`](../reference/configuration.md)

The Captain gets what the agent was asked to do, where it stopped and why, and what was already tried. It works out from the browser session how to get past the blocker. Then the planning, the page or the test continues. If the Captain can't resolve it, the page or test is skipped, and the same blocker isn't handed to it again in that run.

## Per-Agent Model Configuration

Use different models for different agents to control cost:

```javascript
export default {
  ai: {
    model: groq('openai/gpt-oss-20b'),
    visionModel: groq('meta-llama/llama-4-scout-17b-16e-instruct'),
    agents: {
      navigator: { model: groq('openai/gpt-oss-20b') },
      researcher: { model: groq('openai/gpt-oss-20b') },
      planner: { model: groq('openai/gpt-oss-20b') },
      tester: { model: groq('openai/gpt-oss-20b'), progressCheckInterval: 5 },
      pilot: { stepsToReview: 5 },
    },
  },
};
```

Typical choices:
- Navigator needs fast responses for real-time interaction
- Researcher benefits from vision
- Planner can use a larger model for better test design
- Tester needs tool use for execution
- Pilot can use a smarter model — it only processes tool summaries, not HTML or ARIA

## How Agents Communicate

Agents share context through four channels:

1. **State Manager** — tracks the current page, URL, and navigation history
2. **Research Results** — structured page analysis available to Planner and Tester
3. **Experience Files** — patterns learned across sessions. Injected as a compact table of contents (file tags plus section headings) rather than full bodies; agents pull individual sections on demand via the `learnExperience` tool
4. **Knowledge Files** — domain knowledge you provide

Each agent keeps its context minimal to hold costs down. Agents request specific information when they need it instead of carrying full conversation history.

The Pilot keeps a separate conversation from the Tester. The Tester's conversation carries heavy HTML and ARIA context; the Pilot sees only tool execution summaries (what succeeded, what failed, what changed). That lets the Pilot run on expensive models without a token cost explosion.
