# Explorbot TUI on OpenTUI — design

Date: 2026-12-20. Branch `opentui`, worktree `/home/davert/projects/explorbot-opentui`.

Everything below comes from reading the code and the installed type definitions; nothing was executed. Items marked **verify** are assumptions to confirm in Phase 0.

## 1. Goal and decisions

Replace the Ink TUI behind `explorbot start` with a full-screen OpenTUI app that is a control room for a session: watch what runs, steer it, and browse what it produced.

- **New code in `src/tui/`; Ink stays untouched in `src/components/`.** Ink cannot be removed anyway: `StatusPane` is rendered outside the TUI (`bin/explorbot-cli.ts:171-186`), and `/learn`, `/add-rule`, `/exit`, `/status` call Ink's `render()` themselves (`src/commands/learn-command.ts:19`, `add-rule-command.ts:23`, `exit-command.ts:18`, `status-command.tsx:12`).
- **OpenTUI is the default for `start`; `--ink` forces the legacy TUI.** `@opentui/core` 0.9.19 declares `engines: bun >=1.3.14, node >=26.4.0`, while the published bin runs on Node (`scripts/build-npm.sh` rewrites the shebang to `node`, `package.json` engines `>=24`). So the OpenTUI entry is loaded by dynamic `import()` and any load failure falls back to Ink with one warning line.
- **The TUI is a render pipe.** It observes through the logger and events, and acts only by submitting commands to `CommandHandler` or calling `executionController`. No `fs`, no markdown parsing, no plan logic in `src/tui/`.
- **One store, fed like `Remote`.** `src/remote.ts` shows the whole integration can be a `LogDestination`, an input callback and an activity listener (`remote.ts:34-43`). The TUI does the same in-process.

## 2. OpenTUI 0.9.19 facts

- **Components** (`node_modules/@opentui/react/jsx-namespace.d.ts`, `src/components/index.d.ts`): `box`, `text`, `span`, `scrollbox`, `input`, `textarea`, `select`, `tab-select`, `markdown`, `code`, `diff`, `line-number`, `ascii-font`, `image`, `video`, plus `b/strong/i/em/u/a/br`.
- **Hooks** (`src/hooks/index.d.ts`): `useKeyboard`, `useRenderer`, `useTerminalDimensions`, `useOnResize`, `usePaste`, `useSelectionHandler`, `useFocus`, `useBlur`, `useAnimationTick`, `useTimeline`. Also `createRoot(renderer)`, `createPortal`, `flushSync` (`src/reconciler/renderer.d.ts`).
- **Renderer** (`core/renderer.d.ts:25-66`): `createCliRenderer({ exitOnCtrlC, screenMode: 'alternate-screen' | 'main-screen' | 'split-footer', consoleMode: 'console-overlay' | 'disabled', externalOutputMode, useMouse, useKittyKeyboard, onDestroy })`; `renderer.destroy()`, `setTerminalTitle()`, `copyToClipboardOSC52()`.
- **ScrollBox** (`core/renderables/ScrollBox.d.ts:20-25`): `stickyScroll`, `stickyStart: 'bottom'`, `viewportCulling`, `scrollBy`, `scrollTo`.
- **Select** (`Select.d.ts`): `options`, `selectedIndex`, `showDescription`, `wrapSelection`; React props `onChange`, `onSelect`, `focused`. There is no built-in filter, so every dialog is a filter `<input>` above a `<select>`.
- **KeyEvent** (`core/lib/KeyHandler.d.ts`): `name`, `ctrl`, `meta`, `shift`, `repeated`, `preventDefault()`, `stopPropagation()`.
- **Testing**: `testRender(node, options)` from `@opentui/react/test-utils` returns `{ renderer, mockInput, renderOnce, captureCharFrame, resize }`; `mockInput` has `typeText`, `pressEnter`, `pressEscape`, `pressArrow`, `pressKey`, `pressCtrlC` (`core/testing/mock-keys.d.ts`).
- **JSX**: `@opentui/react/jsx-runtime.js` only re-exports `react/jsx-runtime`, so the classic `React.createElement('box')` transform works at runtime.

## 3. Phase 0 — dependencies and toolchain

1. **React is currently mismatched.** Installed `react` is 19.1.1; `@opentui/react` peers `react >=19.2.0`, and the hoisted `react-reconciler` is 0.33.0. Run `bun add react@^19.2 && bun add -d @types/react@^19.2` (devDep is still `^18.2.0`).
2. **Ink compatibility.** Ink 6.3.1 peers `react >=19.0.0` and ships its own nested `react-reconciler@0.32.0`, so two reconcilers coexist. **Verify** with `bun bin/explorbot-cli.ts start --ink` and `bun test tests/unit/autocomplete-pane.test.tsx`. If Ink breaks on 19.2, bump Ink to the first 6.x that depends on reconciler 0.33.
3. **JSX typing.** Root `tsconfig.json` uses `"jsx": "react"`. Add `src/tui/tsconfig.json` extending the root with `"jsx": "react-jsx", "jsxImportSource": "@opentui/react"`. Augmenting React's `IntrinsicElements` is not an option because `input`, `select`, `textarea`, `code`, `text`, `a`, `b` collide with DOM types. Every `src/tui/*.tsx` still does `import React from 'react'`, so the file runs whichever transform Bun or `tsc -p tsconfig.build.json --noCheck` applies. **Verify** that Bun honours the nested tsconfig; nothing breaks if it does not.
4. **Stray console output.** Create the renderer with `exitOnCtrlC: false, screenMode: 'alternate-screen', consoleMode: 'disabled', useMouse: true`. Commands still call `console.log` (`printTestList` in `src/utils/test-files.ts:57-60`, `exit-command.ts:30`, `explorbot.ts:130`), so `src/tui/index.tsx` bridges `console.log/warn/error` to `tag('info' | 'warning' | 'error').log` while mounted and restores them on destroy. **Verify** that `consoleMode: 'disabled'` leaves `console.*` un-captured.
5. Add `src/tui/**` to `coverageExclude` in `bunfig.toml` beside `src/components/**/*.tsx`.

## 4. Architecture

```
bin/explorbot-cli.ts  start ──> StartTuiCommand-free: startTUI(explorBot, { ink })
                                   ├─ --ink or load failure ─> Ink App (unchanged)
                                   └─ import('../src/tui/index.tsx').launch(explorBot)

src/tui/
  index.tsx            launch(): renderer, console bridge, attach store, createRoot().render(<App/>)
  store/
    tui-store.ts       external store (subscribe/getSnapshot) + actions; no React
    tui-destination.ts LogDestination: 'data' entries -> store (state/test/plan/screenshot/research/report/usage)
    log-reducer.ts     pure merge/dedup/collapse of log entries (port of LogPane.tsx:35-85)
    session-driver.ts  submit(), interrupt(), stop(), skip(), queue; wraps CommandHandler + executionController
  App.tsx              layout + global keymap + overlay stack
  layout/  LogView.tsx  Sidebar.tsx  StatusBar.tsx  PromptBar.tsx  AutocompleteList.tsx  AskBanner.tsx
  overlays/ Dialog.tsx  FilterList.tsx  CommandPalette.tsx  ModelPicker.tsx  ArtifactBrowser.tsx
            PlanEditor.tsx  KnowledgeForm.tsx  RuleForm.tsx  SessionSummary.tsx  Setup.tsx
  theme.ts  keymap.ts
```

### 4.1 Store

`tui-store.ts` holds plain data, read by components through `useSyncExternalStore` with selectors:

- `logs` (capped at 2000 entries)
- `page` (url, title, h1, region)
- `operation` (`{ label, startedAt, phase: 'idle' | 'running' | 'asking' | 'stopping' }`)
- `activity`
- `plan` (`{ title, url, tests[] }`)
- `ask` (the prompt text)
- `queue[]`
- `artifacts[]` (screenshots, research and reports produced this session)
- `usage`, `models`, `overlay`, `sidebar` (`{ open, tab }`)

Sources, all existing:

| Store field | Source |
|---|---|
| `logs` | `registerLogPane(addLog)` (`logger.ts:414`). `ReactDestination` is only a callback sink with buffering and debug/operation filtering (`logger.ts:283-338`); reuse it as is. |
| `page` | `tag('data').log('state', …)` (`state-manager.ts:134`), primed from `explorBot.stateManager().getCurrentState()` |
| `plan`, test status | `'plan'` (`test-plan.ts:476`) and `'test'` (`test-plan.ts:393`). This removes the 2-second `getCurrentPlan()` poll in `App.tsx:181-192`. |
| `artifacts` | `'screenshot'` (`action.ts:69,120`), `'research'` (`researcher/cache.ts:25`), `'report'` (`session-analyst.ts:126`), `'scout'` (`scout.ts:219`) |
| `activity` | `addActivityListener` (`activity.ts:101`) |
| `operation` | `session-driver.submit()` start and end, plus `executionController` `'interrupt'` and `'idle'` events |
| `usage` | new `'usage'` data event (§6.4) |
| `models` | `explorBot.getProvider().getConfiguredModels()` (`provider.ts:175`), refreshed after `/model` |

`TuiDestination implements LogDestination` is registered with `addDestination()` (`logger.ts:407`). It handles only `entry.type === 'data'` and ignores everything else, because regular entries already arrive through the log pane callback.

### 4.2 Logger and interactive flags (requirement 6)

- `launch()` sets `process.env.INK_RUNNING = 'true'` exactly as `startTUI` does (`bin/explorbot-cli.ts:139`). That flag already means "a TUI owns the terminal":
  - `ConsoleDestination.isEnabled()` turns off (`logger.ts:94`).
  - `DebugDestination` turns off (`logger.ts:168`).
  - Debug and regular entries route to `this.react` (`logger.ts:477, 518`).
  - `isInteractive()` returns true (`task-agent.ts:17`).
- No logger change is needed in Phases 1-5.
- Phase 6 renames the flag to `EXPLORBOT_TUI` behind one exported `isTuiRunning()` in `logger.ts`. That touches `logger.ts:94,168,305,473,477,518`, `task-agent.ts:17`, `explorbot-cli.ts:139` and `App.tsx:56`.
- `isInteractive()` also holds through `executionController.hasInputCallback()` (`task-agent.ts:18`), which the TUI installs.

## 5. Layout (requirement 1)

```
┌ explorbot · session-name ─────────────────────────────────┬─ Run | Plan | Session ─┐
│ log / conversation (scrollbox, sticky bottom)             │ PAGE  /users/sign_in   │
│  > /explore                                               │  Sign in · h1 Welcome  │
│  ● Researching page…                                      │ OPERATION              │
│    I.click('Sign in')                                     │  /explore   03:12      │
│  ┌ markdown block (research / plan / captain reply)       │  ⠋ Tester: filling form│
│                                                           │ PLAN  Sign in (3/8)    │
│                                                           │  ✓ valid login         │
│                                                           │  ▶ wrong password      │
│                                                           │  ○ reset link          │
├───────────────────────────────────────────────────────────┤ TOKENS 412K · 2 models │
│ ? Test interrupted. Enter new instruction…  (ask banner)  │ ARTIFACTS 2 research…  │
│ > _                                   [queued: 1]         │                        │
│   /plan  /plan:load  /plans   (autocomplete)              │                        │
├───────────────────────────────────────────────────────────┴────────────────────────┤
│ esc interrupt · ctrl+p commands · ctrl+b sidebar · ctrl+o models   anthropic/haiku │
└────────────────────────────────────────────────────────────────────────────────────┘
```

- **LogView**: `<scrollbox stickyScroll stickyStart="bottom" viewportCulling>`.
  - One row component per `LogType` (`logger.ts:14`).
  - `multiline` and `details` render through `<markdown>`; `step` rows through `<code filetype="javascript">`.
  - PageUp/PageDown and the mouse wheel scroll; a "↓ new output" marker shows when not at the bottom.
  - Collapsing of step bursts lives in `log-reducer.ts`, not in the component.
- **Sidebar**: 36 columns, toggled by Ctrl+B, auto-hidden under 100 columns (`useTerminalDimensions`). A `<tab-select>` switches three tabs:
  - **Run**: page, operation with elapsed time (`useAnimationTick(1, …)`), activity, compact plan list, token total.
  - **Plan**: full test list with priority, status and result. Enter on a test opens its notes; `space` toggles `enabled`; `r` submits `/test <n>`.
  - **Session**: counts from `Stats.tests/plans/researches` (`stats.ts:15-17`), per-model tokens (`Stats.models`), configured models per role, and this session's artifacts. Enter opens an artifact in the browser overlay.
  - Cost is not shown: nothing in the codebase prices tokens (`stats.ts` records counts only). Tokens are the honest number.
- **PromptBar**:
  - Single-line `<input>` with history (up/down when autocomplete is closed) and paste via `usePaste`.
  - Suggestions come from `commandHandler.getAutocomplete(value, cursor)` (`command-handler.ts:86`), which already covers slash commands, plan files and CodeceptJS commands.
  - Tab or Enter accepts a suggestion; `argumentHint` renders as dim ghost text.
  - This replaces the 717-line `InputReadline.tsx` and `autocomplete-store.ts`.
  - **Verify** in Phase 2 the cursor-offset property on `InputRenderable`.
- **AskBanner**: shown while `store.ask` is set, with a yellow prompt line and quick replies: `enter` send, `esc` stop, `ctrl+s` skip test, `ctrl+g` continue.
- **StatusBar**: context-sensitive key hints on the left; provider/model, session name and elapsed time on the right.

## 6. Agentic control (requirement 3)

### 6.1 What exists and what looks broken

- `interrupt()` sets the flag, aborts the `AbortController`, emits `'interrupt'` then `'idle'` (`execution-controller.ts:48-58`).
- `loop()` races the handler against `waitForInterrupt()`, then calls `handleInterrupt()` to ask the user. `null`, `stop` or `exit` ends the loop; other text is passed to `onInterrupt` or becomes `userInput` for the next iteration (`utils/loop.ts:100-121`).
- Tester routes that text through the Captain supervisor, which returns `inject | stop | pass | skip` via an AI call (`tester.ts:424-443`, `captain.ts:340-360`).
- Ink only interrupts when the input is hidden (`App.tsx:197-201`).
- **Suspected bug.** `startExecution()` is the only place a fresh `AbortController` is created, and only the Ink App calls it (`App.tsx:266, 293`). After an interrupt, `handleInterrupt()` clears `interrupted` but leaves the aborted controller in place. Every later AI call receives an already-aborted signal (`provider.ts:66, 413, 735`). If so, "interrupt, then give a new instruction" cannot continue, the supervisor's own AI call fails, and after "stop" the next test in `/explore` or `/test *` dies with `AbortError`. Reproduce this first in Phase 3; the fix is hook 1 below.

### 6.2 Minimal non-TUI hooks

In `src/execution-controller.ts`:

1. **Renew the signal.** `handleInterrupt()` and `checkInterrupt()` replace an aborted controller with a new one after the input returns.
2. **`interrupt(reply?: string)`.** An optional canned reply is stored; `requestInput()` returns it and clears it without calling the input callback. This gives deterministic one-key actions and "send now" for a queued instruction.
3. **`requestStop()` and `isStopRequested()`.** A flag cleared by `startExecution()`. `requestStop()` calls `interrupt('stop')`.

Consumers of the stop flag, one line each:

- `test-command.ts:80` — the `for (const [index, test] of toExecute.entries())` loop breaks.
- `explore-command.ts:732` — `isLimitReached()` returns true.
- The per-test loop in `src/ai/rerunner.ts`.

In `src/ai/tester.ts:424-443`: always pass `onInterrupt`. When the reply is literally `skip` or `pass`, apply the existing `terminalResults` mapping directly; otherwise call the supervisor as today, or `context.setUserInput` when there is none. No AI call for a control word.

In `src/command-handler.ts`: add `currentCommand(): string | null` over the existing `runningCommands` set (`command-handler.ts:60`), so the sidebar can label work Captain started through `setCommandExecutor` (`command-handler.ts:65`).

### 6.3 Key semantics (pure TUI, `keymap.ts` and `session-driver.ts`)

| State | Esc | Ctrl+C |
|---|---|---|
| Overlay or autocomplete open | close it | close it |
| Idle, input has text | first press hints, second within 600 ms clears | clear input |
| Idle, input empty | nothing | first press hints "again to exit"; second within 2 s exits (§6.5) |
| Running | `interrupt()`; phase becomes `asking` and the banner appears | `requestStop()`; phase becomes `stopping` |
| Asking | answer `null` (stop this operation), as `App.tsx:108-112` does | `requestStop()` |
| Stopping | hint "waiting for the browser action to finish" | second press within 2 s exits |

Other controls:

- **Ctrl+S** while running or asking: `interrupt('skip')` — skip the current test and continue the run.
- **Double Esc while running**: `requestStop()`.
- **Queue**: Enter while running, with no ask pending, appends to `store.queue`. The bar shows `[queued: n]`, and Up on an empty input pops the last item back for editing. On `'idle'` the driver submits the next item. Alt+Enter is "send now": `interrupt(text)`, so the text reaches the running loop as the user instruction. The queue itself is pure TUI.
- **Input while running**: the input stays focused and visible. Ink hides it (`App.tsx:333`), which is why Esc and typing fight today.
- **Limits**: an in-flight Playwright action is not abortable, so `stopping` is an honest state, not a bug. A stop request is checked between tests only, so it takes effect at the next test boundary.

`session-driver.submit(text)` reproduces `handleInputSubmit` (`App.tsx:245-305`):

1. Answer a pending ask (`interruptResolveRef`) or pending user-resolve (`explorBot.setUserResolve`, `App.tsx:58-70`).
2. Otherwise call `executionController.startExecution()` then `commandHandler.executeCommand()`.
3. Catch `AbortError` and log "Operation cancelled".

### 6.4 Usage event

`Provider.recordUsage` (`provider.ts:263-271`) adds `tag('data').log('usage', { agent, model, input, output, cached })`. It is one line, `Remote` forwards it for free (`remote.ts:97-101`), and the sidebar needs no polling.

### 6.5 Exit and Ink-rendering commands

- **Exit.** The TUI intercepts `/exit` and `/quit` before `CommandHandler`, the same way Ink intercepts `/plan:edit` (`App.tsx:258`). It restores the console, awaits `renderer.destroy()`, then runs the existing `ExitCommand.execute('')`. That prints the Ink `StatusPane` on the normal screen and exits (`exit-command.ts:13-32`).
- **`/learn` and `/add-rule` with no arguments, and `/status`.** The TUI intercepts these and opens `KnowledgeForm`, `RuleForm` or `SessionSummary` instead. An Ink `render()` on top of the alternate screen would corrupt it.
  - Forms submit back as commands: `/learn <text>` (`learn-command.ts:34-43`).
  - **Verify** in Phase 4 that `/add-rule` accepts a one-shot form and that `/learn` can take a URL pattern. If either is missing, add an option to the command, not logic to the form.
  - Residual risk: Captain can invoke those commands without arguments through `setCommandExecutor`. Wrap the executor in `session-driver` with the same intercept.

## 7. Overlays (requirement 2)

All overlays share `Dialog.tsx` (an absolutely positioned centred `<box>` with a title and footer hints) and `FilterList.tsx` (filter `<input>`, `<select showDescription>`, and an optional preview pane on the right). Esc closes; the overlay stack lives in the store.

| Overlay | Key | List source | Preview | Actions |
|---|---|---|---|---|
| Command palette | Ctrl+P | `commandHandler.getCommandDescriptions()` (`command-handler.ts:111`) plus TUI actions | description and options | Enter inserts the command into the input, or runs it if it takes no arguments |
| Model picker | Ctrl+O, `/model` | `providerChoices()` (§7.1) | models per role, key status, `keyUrl` | Enter submits `/model <provider>`; `k` shows the `export KEY=` hint |
| Plans | palette, `/plans` with no arguments | `ArtifactIndex.plans()` | `<markdown>` of the file | Enter `/plan:load <name>`; `r` `/test <name> *`; `e` load then PlanEditor |
| Generated tests | palette | `ArtifactIndex.tests()` | `<code filetype="javascript">` | Enter `/runs <file>`; `r` `/rerun <file>` |
| Reports | palette | `ArtifactIndex.reports()` | `<markdown>` | `y` copies the path via OSC52 |
| Research | palette | `ArtifactIndex.research()` | `<markdown>` | Enter `/navigate <url>`; `r` `/research` |
| Knowledge and experience | palette | `ArtifactIndex.knowledge()`, `.experience()` | `<markdown>` | `n` KnowledgeForm; `c` `/compact` |
| Plan editor | Ctrl+E | current plan from the store | — | space toggles a test, as `PlanEditor.tsx` does today |

### 7.1 Provider and model switching

How models resolve today:

- `ConfigParser.loadConfig` produces `config.ai` once.
- `new AIProvider(this.config.ai)` keeps that object by reference (`explorbot.ts:141`, `provider.ts:102-108`).
- Agents fetch models per call through `getModelForAgent`, `getAgenticModel` and `getVisionModel` (`provider.ts:131-173`; callers include `captain.ts:142`, `pilot.ts:187`, `planner.ts:379`, `researcher.ts:735`).

So a swap inside `Provider` takes effect on the next AI call with no agent changes.

Constraint: CLAUDE.md says Config "resolves immutable settings once at startup" and must not change mid-run. The switch therefore lives in `Provider`, on its own copy, never in `ConfigParser`.

Changes, all non-TUI:

- **`src/config.ts`**: `export function providerChoices(): ProviderChoice[]`, next to `providerWithKey()` and `providerKeyHelp()` (`config.ts:855-863`). For each key of `ConfigParser.recommendedModels()` (`config.ts:368`, read from `models.json`) it returns `{ provider, envKey, keyUrl, hasKey, models }` using `PROVIDERS` (`config.ts:15-34`). `RecommendedModelsCommand.render` (`recommended-models-command.ts:35-60`) should be refactored onto the same function so nothing is duplicated.
- **`src/ai/provider.ts`**: `async useModels(ai: AIConfig): Promise<void>`.
  1. Build `{ ...this.config, model, agenticModel, visionModel, toolChoice }` as a new object.
  2. Run `validateConnection()` (`provider.ts:110-126`).
  3. On failure, restore the previous config and rethrow.
- **`src/commands/model-command.ts`** (new, registered in `commands/index.ts`): `/model` prints `providerChoices()`; `/model <provider>` or `/model <provider>/<id>` resolves the roles and calls `getProvider().useModels(ai)`.
  - Resolution uses the existing `resolveConfigModels({ recommendedModels: provider })` (`config.ts:915-947`) or `resolveModel(spec)` (`config.ts:829`).
  - It refuses when the provider's `envKey` is unset, printing the `keyUrl` line.
  - It refuses while another command is running.
  - It logs the new role table on success.
- **Known limits to state in the UI**:
  - Per-agent overrides `ai.agents.<name>.model` still win (`provider.ts:136, 166`).
  - The judge keeps its startup `decisionModel` (`explorbot.ts:207`, `judge-provider.ts:28`).
  - Quartermaster caches `this.model` (`quartermaster.ts:497`).
  - The switch is session-only. Persisting it is a later `/model --save` that reuses `writeGlobalConfig` from `init-command.ts`.

### 7.2 First-run setup

Today a missing config throws `ConfigMissingError` (`config.ts:669`) and `ExplorBot.start()` exits (`explorbot.ts:128-133`).

- Phase 5 makes `start` catch that error and launch `overlays/Setup.tsx` standalone.
- Setup shows the provider list from `providerChoices()` with detected keys preselected, a masked key `<input>`, a validation step and a URL field.
- The save and validate logic that currently sits inside `InitWizard.tsx:34-40` (`writeGlobalConfig`, `createModel`, `AIProvider`) moves into an `InitCommand` method that both wizards call.
- Then `start` re-runs `explorBot.start()`.

## 8. Data access (requirement 4)

New data-tier module `src/artifact-index.ts`. It does deterministic listing only, with no AI and no semantics, and it wraps what exists:

```ts
export class ArtifactIndex {
  constructor(explorBot: ExplorBot)
  plans(): ArtifactEntry[]
  tests(): ArtifactEntry[]
  reports(): ArtifactEntry[]
  research(): ArtifactEntry[]
  knowledge(): ArtifactEntry[]
  experience(): ArtifactEntry[]
  read(entry: ArtifactEntry): string
}
export interface ArtifactEntry { kind: string; name: string; path: string; title: string; detail: string; modifiedAt: number }
```

| Method | Wraps |
|---|---|
| `plans()` | `Plan.listFiles(explorBot.getPlansDir())` (`test-plan.ts:514`) |
| `tests()` | `listTestFiles(ConfigParser.getInstance().getTestsDir())` (`utils/test-files.ts:15`) plus mtime. It does not call `loadTestSuites`, which mutates the CodeceptJS container. |
| `reports()` | lists `outputPath('reports')` (`session-analyst.ts:122`, `reporter.ts:78-88`) |
| `research()` | lists `outputPath('research')` (`researcher/cache.ts:20-21`) |
| `knowledge()` | `knowledgeTracker().listAllKnowledge()` (`knowledge-tracker.ts:218`) |
| `experience()` | `experienceTracker().getAllExperience()` (`experience-tracker.ts:234`) |
| `read()` | file content; only accepts paths the index itself returned |

Titles come from `mdq()` (first heading), per the CLAUDE.md rule. `PlansCommand.completeArguments` and `RerunCommand.completeArguments` keep using the underlying functions.

The TUI's complete import surface from the rest of the app:

- `ArtifactIndex`, `CommandHandler`, `executionController`
- `addDestination`, `registerLogPane`, `tag`
- `addActivityListener`, `Stats`
- `ExplorBot` getters: `stateManager().getCurrentState()`, `getCurrentPlan()` (plan editor only), `getProvider().getConfiguredModels()`, `setUserResolve`, `visitInitialState`

## 9. Testing (requirement 7)

`tests/unit/tui/*.test.tsx`, run by the existing `bun test tests/unit`, using `testRender` from `@opentui/react/test-utils` at a fixed size such as `{ width: 120, height: 40 }`. Assert on `captureCharFrame()` after `renderOnce()`.

1. `log-reducer.test.ts` — pure: dedup within 1 s, step-burst collapsing, the 2000-entry cap.
2. `tui-destination.test.ts` — pure: `state`, `plan`, `test` and `usage` entries produce the expected snapshot; unknown kinds are ignored.
3. `layout.test.tsx` — the frame contains the log line, page URL, plan test with status icon, and model name; `resize(80, 30)` hides the sidebar.
4. `prompt.test.tsx` — typing `/pl` shows suggestions from a stub `getAutocomplete`; Tab completes; Enter calls `submit` once.
5. `keys.test.tsx` — with a stub driver: Esc while running calls `interrupt`; Esc with an overlay open only closes it; Ctrl+C while running calls `requestStop`; Enter while running enqueues.
6. `model-picker.test.tsx` — providers without a key are marked; Enter submits `/model <provider>`.
7. `tests/unit/execution-controller.test.ts` — the abort signal is renewed after `handleInterrupt`; `interrupt('skip')` makes `requestInput` return `'skip'` without the callback; the stop flag clears on `startExecution`.
8. `tests/unit/model-command.test.ts` and `artifact-index.test.ts`, using `ConfigParser.setupTestConfig()` (`config.ts:582`).

## 10. Phases (requirement 8)

Each phase is verified in tmux:

```
tmux new -d -s eb -x 160 -y 45 'bun bin/explorbot-cli.ts start /'
tmux send-keys -t eb …
tmux capture-pane -pt eb
```

**Phase 0 — toolchain.** `package.json` (react 19.2, @types/react), `src/tui/tsconfig.json`, `bunfig.toml`. Check: `start --ink` behaves as before; the Ink unit test passes; a scratch `testRender(<text>hi</text>)` test passes.

**Phase 1 — shell with parity.**
- New: `src/tui/index.tsx`, `App.tsx`, `store/tui-store.ts`, `store/log-reducer.ts`, `store/session-driver.ts`, `layout/LogView.tsx`, `layout/PromptBar.tsx` (plain input), `layout/StatusBar.tsx`, `theme.ts`.
- Changed: `bin/explorbot-cli.ts` — `--ink` option, `startTUI` picks the renderer by dynamic import, signal handlers call `renderer.destroy()` first.
- Check: logs stream; `/research` and `/navigate` work; Esc interrupts; `/exit` prints the summary and restores the terminal.

**Phase 2 — observation.**
- New: `store/tui-destination.ts`, `layout/Sidebar.tsx`, `layout/AutocompleteList.tsx`, `keymap.ts`.
- Changed: `provider.ts` (`usage` data event), `command-handler.ts` (`currentCommand()`).
- Check: `/explore` shows page changes, the elapsed timer, the plan filling in with test statuses, and tokens growing; Ctrl+B toggles; autocomplete matches Ink's.

**Phase 3 — control.**
- New: `layout/AskBanner.tsx`; queue in the store and driver.
- Changed: `execution-controller.ts` (signal renewal, `interrupt(reply)`, stop flag), `tester.ts` (literal `skip`/`pass`), `test-command.ts`, `explore-command.ts`, `rerunner.ts` (stop check).
- Check: during `/test *`, Esc then an instruction continues the test; Ctrl+S skips to the next test; Ctrl+C stops the run and returns to idle; a queued `/plans` runs after the operation ends.

**Phase 4 — browsers.**
- New: `src/artifact-index.ts`, `overlays/Dialog.tsx`, `FilterList.tsx`, `CommandPalette.tsx`, `ArtifactBrowser.tsx`, `PlanEditor.tsx`, `KnowledgeForm.tsx`, `RuleForm.tsx`, `SessionSummary.tsx`.
- Check: Ctrl+P, then plans, preview, Enter loads the plan into the sidebar and `r` runs it; reports and research preview as markdown; `/learn` opens the form.

**Phase 5 — models and setup.**
- New: `src/commands/model-command.ts`, `overlays/ModelPicker.tsx`, `overlays/Setup.tsx`.
- Changed: `config.ts` (`providerChoices`), `provider.ts` (`useModels`), `commands/index.ts`, `recommended-models-command.ts` (reuse), `init-command.ts` (extracted setup method), `explorbot-cli.ts` (catch the missing config in `start`).
- Check: Ctrl+O lists providers with key status; switching changes the status-bar model and the next AI call's model in `output/explorbot.log`; with no config, `start` opens Setup.

**Phase 6 — cleanup.**
- Rename `INK_RUNNING` to `EXPLORBOT_TUI`.
- Update `docs/`, the `package.json` description and keywords, and add `test:ui`.
- Decide on removing the Ink App once OpenTUI has been the default for a release. `StatusPane` and `InitWizard` stay on Ink until ported.
- Run the dedup pass CLAUDE.md requires. The one intentional duplicate is `log-reducer.ts` versus `LogPane.tsx`, which goes away with the Ink App.

## 11. Risks

- React 19.2 with Ink 6.3's nested reconciler 0.32 is unverified (Phase 0).
- The abort-signal bug in §6.1 is inferred from code, not reproduced.
- The alternate screen removes terminal scrollback. Mitigations: `output/explorbot.log` (`logger.ts:233`), mouse selection with OSC52 copy, and `y` to copy paths in browsers.
- Node users below 26.4 silently get Ink; the warning line must name the reason.
- Code style for `src/tui`: no ternaries in JSX (compute values with early-return helpers or `&&`), no comments, types at the end of each file.

### Critical Files for Implementation
- /home/davert/projects/explorbot-opentui/bin/explorbot-cli.ts
- /home/davert/projects/explorbot-opentui/src/execution-controller.ts
- /home/davert/projects/explorbot-opentui/src/components/App.tsx
- /home/davert/projects/explorbot-opentui/src/utils/logger.ts
- /home/davert/projects/explorbot-opentui/src/ai/provider.ts