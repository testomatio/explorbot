# props format — Design

A props file is a YAML file of **properties** (props) about a web app: which states it has, where actions must lead, and what must be true in a state. People write them; Explorbot checks them on every event it sees while exploring, and later a fuzzer will start from a state and try to break them.

In property-based-testing terms: exploration checks properties on the paths Tester takes (runtime verification); the fuzzer generates paths (model-based testing); a failed property gives a counterexample.

Props files live in `props/` (config `dirs.props`) and are written in [scripted-yaml](https://github.com/DavertMik/scripted-yaml). The format is the DSL `props/props.dsl.yml`; every file starts with `$dsl: ./props.dsl.yml`. The commands live in the `props` boat: `explorbot props …`, or the standalone `boat/props/bin/props-cli.ts`.

## Example

```yaml
$dsl: ./props.dsl.yml

url: /projects/*/runs*

states:
  runs list:
    url: /projects/*/runs
  new run:
    url: /projects/*/runs/new
  run:
    url: /projects/*/runs/*
  approval:
    url: /projects/*/runs/*
    dialog: Approval

properties:
  - name: Escape closes any dialog
    from:
      dialog: any
    on:
      key: Escape
    to:
      dialog: none

  - name: At most one dialog
    check!: vars.state.count.dialog <= 1

  - name: Launch opens the run
    from: new run
    on:
      click: /Launch|Save/
    after:
      response: POST
      url: /api/runs
      status: 2xx
    to: run
    then: a success message is visible
    within: 5s

  - name: Approval closes back to the run
    from: approval
    on: click
    when: the clicked button approves or rejects the run
    to: previous

  - name: Approval shows who reviews
    from: approval
    then: the dialog shows the run title and the reviewer name
```

## Document keys

| Key | Meaning |
|---|---|
| `$dsl` | Required: `./props.dsl.yml`. |
| `url` | Optional. Pages the file applies to, same patterns as knowledge files. |
| `states` | Optional. Named states, each a matcher: `url`, `title`, `heading`, `dialog`. A state without `dialog` matches only when no dialog is open. |
| `properties` | Required. A flat list of properties. |
| `$vars` | Optional. Values for formulas, e.g. per environment or feature flag. |

## Property keys

| Key | Checked by | Meaning |
|---|---|---|
| `name` | | Shown in reports. Optional. |
| `from` | code | State the event happens in: a state name, an inline matcher (`{ dialog: any }`, `{ url: … }`), or a list of them. |
| `on` | code | The event: a name (`on: click`) or a map with one event and its filter (`{ key: Escape }`, `{ click: /Save/ }`, `{ request: POST, url: … }`, `{ navigate: /users }`). |
| `after` | code | Browser events that must follow `on`, in order: one map or a list. Same form as `on`, browser events only. A missing event fails the property; a matching URL with another status means it does not apply. |
| `when` | decision model | A sentence that narrows the trigger ("the clicked button deletes something"). Answers are saved per element. `when!` is a formula instead, with no AI. |
| `to` | code | Where the event must land: a state name, `previous` (the state before the current one), an inline matcher (`{ dialog: none }`), or a list of allowed states. |
| `then` | decision model | A sentence about the page after the event, judged by the decision model only. |
| `check` | code | Deterministic checks, no AI: `check!` is a formula (`vars.state.count.dialog <= 1`), `check!js` is CodeceptJS assertions, one per line, read-only (`I.see*`, `I.dontSee*`, `I.grab*`, `I.wait*`), run on the live page. A property may have `then` and `check`; both must hold. |
| `within` | code | Time window for `after`, `to` and `then`: `500ms`, `5s`. Counts from the event, `then` from the last `after` event. |

Kinds of property, by keys:

| Keys | Kind |
|---|---|
| `from` + `then` | invariant: holds whenever you are in that state |
| `from` + `on` + `to` | transition |
| `on` + `then` | postcondition |
| + `within` | eventual: holds within the window |
| + `after` | ordered: checked after those events |

### Events

Actions Explorbot takes: `click`, `doubleClick`, `rightClick`, `hover`, `fill`, `select`, `check`, `drag`, `upload`, `key`.
Things the browser does: `navigate`, `request`, `response`, `dialog`, `popup`, `download`.

In `on` and `after` maps the event's value is its main filter (the accessible name for clicks, the key, the HTTP method, the target URL for `navigate`). Request and response events also take `url` and `status` (`200`, `2xx`, `4xx`, `5xx`). Names match exactly, ignoring case; `/…/` is a regular expression. URLs use Explorbot's URL patterns (`*`, `^…`, `~…~`).

## Formulas

A key ending in `!` is a FEEL formula computed by code, never by AI. Explorbot supplies these variables on every event:

| Variable | Fields |
|---|---|
| `vars.state` | the settled state after the event: url, path, title, heading, dialog, status, count (visible elements by ARIA role) |
| `vars.before` | the state the event happened in |
| `vars.origin` | the state before `before`; `to: previous` compares with it |
| `vars.event` | type, name and role of the target, key, method, url, status |
| `vars.requests` | requests made while the event was handled |

Uses: deterministic checks (`check!: vars.state.count.dialog <= 1`), deterministic landings (`to!: vars.state.status < 400`), deterministic conditions (`when!: vars.before.dialog != null`), turning properties on and off (`$if!: vars.APPROVALS`), stamping one property for several pages (`$each!`), filling values into AI claims (`{{ vars.event.name }}`), and `$tests` for deterministic properties.

`then` is a reserved word in FEEL, so formulas cannot read a property's `then`; formulas read Explorbot's data through `vars.`.

## Checking a property

```
event
  ├─ code:            url, from, on (pending check opens; exploration continues)
  ├─ code:            after events in order, within the window
  ├─ decision model:  when (saved per element)
  ├─ code:            to, on the last settled state in the window
  └─ code or decision model: check! formula, or then judged from evidence collected in the window
```

Checks never block exploration. Each pending check ends as **pass**, **fail**, **interrupted** (Explorbot left the state before the window closed) or **needs review** (the decision model could not decide, or there is none). The fuzzer waits for pending checks before its next action, so its results are always conclusive.

## Checking during runs

Every web run checks the props in `props/` with no flag; `--no-props` turns them off. Files that fail validation are skipped.

After each action Explorer runs (one `I.*` block), StateManager emits an action event: the state before, the state after, the CodeceptJS steps, and the requests sent. The checker matches `url`, `from`, `on` and `after` against it and checks `to` and the `check!` / `to!` formulas in code. Properties whose `when` or `then` is a sentence go to Sentinel, which asks the decision model without blocking the run and finishes before the test is reported.

**Records.** Sentinel keeps one record per property in `output/props/<yaml-file>.json`: the state hashes it passed on, the `when` answers per element (`click:Approve`), and the assertion the decision model picked for its `then`. Answers are reused across runs, so an element is asked about once. After each test Historian rewrites `output/props/<yaml-file>.js` from the records that reached 3 passes.

**Counting.** Every check is counted on the test that was running, repeats included (the same property on another page counts again). The test is reported with `Props: <count>` in its meta.

**Failures.** Only failures are reported. A failed property becomes its own test:

- titled `PROP: <name>`, or, without a name, built from its keys: `PROP: From new run, on click Cancel, goes to runs list`;
- in the `Props` suite;
- carrying the steps and notes of the test that was running up to the violation, then a failed note with what was expected and what happened, and the screenshot of the state it landed on;
- with `Origin test: <scenario>` in its meta.

One test per property per run: later failures of the same property are logged but not reported again.

## AI checks: decision model only

Sentences in `when` and `then` are judged by the decision model (`Judge`, `ai.decisionModel`) and nothing else. There is no fallback to a chat model, and no LLM writes assertions.

- **No decision model configured:** properties with a `when` or `then` sentence are skipped, with one log line at the start of the run. Formula properties and recorded JS properties still run, because they need no AI.
- **`when`:** one yes/no question per element (`Judge.assert`), with the action record and the ARIA of the state before. The answer is saved per element (role + accessible name + container).
- **`then`:** one yes/no question with the ARIA after the event, the ARIA diff, the action record and the screenshot. Yes is a pass, no is a fail, and below the confidence threshold (or a decision-model error) is **needs review**, never a pass.
- **Assertions for recording** are chosen by the decision model, not written by it. Code builds candidate CodeceptJS assertions from the ARIA diff and the landing state (`seeElement({ role, name })` for what appeared, `dontSeeElement` for what disappeared, `seeInCurrentUrl`, `seeNumberOfVisibleElements`). The decision model picks the ones that verify the claim. If none fits, the property passes but can't be recorded and stays YAML-only.

## Recording props as CodeceptJS properties

Props come in two formats that run on one engine:

| | `props/*.yml` | `props/*.js`, `output/props/*.js` |
|---|---|---|
| Written by | people | people (`props/`) or Explorbot (`output/props/`) |
| Format | this DSL | CodeceptJS `Property(...)` |
| AI | decision model, for `when` / `then` sentences | never |
| Runs in | Explorbot | Explorbot and plain CodeceptJS (`-p properties`) |

**The engine.** CodeceptJS's `properties` plugin runs inside Explorbot's container, with `specs` covering `props/**/*.js` and `output/props/*.js` and `store.saveStepTargetElement` on. Explorbot's actions are CodeceptJS steps and Explorer already emits `test.before` / `test.after`, so JS properties are checked on every Explorbot step. Deterministic YAML properties are compiled to `Property` objects when their file loads, so the plugin is the only checker.

**Compiling YAML to `Property`:**

| YAML | JS |
|---|---|
| `url` | `.url(glob)` |
| `on: { click: /Save/ }` | `.when(step => step.name === 'click' && /Save/.test(step.element?.text))` |
| `on: { key: Escape }` | `.when(step => step.name === 'pressKey' && step.args[0] === 'Escape')` |
| `on: { response: POST, url, status }` | `.when(step => step.responses.some(...))` |
| `from` (url part) | `step.previousUrl` matched against the state's url |
| `from` (dialog part) | `.before()` counting `{ role: 'dialog', name }` |
| `after` + `within` | `.async().timeout(ms)` and `step.waitForResponse({ method, path })` |
| `to` | `grabCurrentUrl()` against the state's url, and a dialog count |
| `to: previous` | `step.history` |
| `check!` / `to!` | the formula, when it only reads `state.count`, url, title, heading, dialog or status; otherwise YAML-only |
| `when` sentence | the elements the decision model said yes to |
| `then` sentence | the assertions the decision model picked |

**When a property is recorded.** After it has passed on **3 distinct states** (state hashes). Fewer passes: not recorded. Historian writes `output/props/<yaml-file>.js`, regenerated as a whole; each property carries a header with its source file, name and a hash of its YAML.

```js
// recorded from props/runs.yml · "Approval closes back to the run" · source 3f9a1c
Property('Approval closes back to the run')
  .url('/projects/**')
  .when(step => step.name === 'click' && ['Approve', 'Reject'].includes(step.element?.text))
  .before(async ({ I }) => ({ approval: await I.grabNumberOfVisibleElements({ role: 'dialog', name: 'Approval' }) }))
  .check(async ({ I, before, step }) => {
    if (!before.approval) return
    I.dontSeeElement({ role: 'dialog', name: 'Approval' })
    I.seeInCurrentUrl(new URL(step.previousUrl).pathname)
  })
```

**Switching.** When a recorded property and its YAML source both exist and the hash matches, the recorded one runs and the YAML one is skipped: no AI. When the hash differs, the YAML was edited: the YAML one runs and the property is recorded again.

**When a recorded property fails,** the decision model re-judges the YAML sentence on that state:

- the claim still fails: a real bug, reported as a PROP test;
- the claim holds: the recording is out of date; the YAML one takes over and the property is recorded again once it has 3 passes.

**Reporting** stays as it is: `property.violation` becomes a PROP test with the origin test's trace and `Origin test` meta; `Props: <count>` comes from the plugin's coverage before and after each test.

**Dependency.** Needs CodeceptJS with step elements (codeceptjs/CodeceptJS#5942) and properties (codeceptjs/CodeceptJS#5943).

## YAML and JS props together

The engine reads both kinds and runs them in the same run:

- `props/*.yml` — checked by Sentinel, in code and with the decision model.
- `props/*.js` and `output/props/*.js` — CodeceptJS `Property` files, loaded into CodeceptJS's `properties` plugin in Explorbot's browser. Their violations become PROP tests the same way, and their checks count in `Props: N`.

A recorded property whose header names the same source hash as a YAML property replaces it: the YAML one is skipped while the JS one runs. JS props need a CodeceptJS release with the `properties` plugin; without it they are skipped with a warning and every YAML property runs.

## Time windows

`within` and `during` keep a check open after the action: code records every ARIA change with its time, checks `to` and formulas on each change, and asks one decision-model question per `then` sentence when the window closes. Windows that close together share one call. A window still open when the test ends is counted as `Props interrupted`. See `2026-12-20-props-window-judging-design.md`.

## Commands

```bash
explorbot props init       # create props/ with props.dsl.yml, or update the DSL copy
explorbot props validate   # check every props file; exits 1 on errors
```

Validation uses scripted-yaml's validator with the DSL shipped with Explorbot, plus three checks of its own: the file has `$dsl`, every state name in `from` / `to` is declared, and every property has a `to` or a `then`.

## Not built yet

- Compiling deterministic YAML to `Property`, and re-judging a failed recorded property.
- `until`, `vars.state.errors` / `vars.state.console`, `vars.trigger`, `vars.event.value`, default props, and recording `within` as `wait*` (see `2026-12-20-props-time-and-data-design.md`).
- Recording formula properties (`check!`, `to!`, `when!`), `to: previous`, `title` / `heading` matchers and regex dialog names: they stay YAML-only.
- The fuzzer.
