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
    then!: vars.state.count.dialog <= 1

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
| `then` | AI | A claim about the page after the event, turned into CodeceptJS assertions or judged by the decision model. `then!` is a formula instead, with no AI. |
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

Uses: deterministic checks (`then!: vars.state.count.dialog <= 1`), deterministic landings (`to!: vars.state.status < 400`), deterministic conditions (`when!: vars.before.dialog != null`), turning properties on and off (`$if!: vars.APPROVALS`), stamping one property for several pages (`$each!`), filling values into AI claims (`{{ vars.event.name }}`), and `$tests` for deterministic properties.

`then` is a reserved word in FEEL, so formulas cannot read a property's `then`; formulas read Explorbot's data through `vars.`.

## Checking a property

```
event
  ├─ code:            url, from, on (pending check opens; exploration continues)
  ├─ code:            after events in order, within the window
  ├─ decision model:  when (saved per element)
  ├─ code:            to, on the last settled state in the window
  └─ code or AI:      then! formula, or then judged from evidence collected in the window
```

Checks never block exploration. Each pending check ends as **pass**, **fail**, **interrupted** (Explorbot left the state before the window closed) or **needs review** (AI could not decide). The fuzzer waits for pending checks before its next action, so its results are always conclusive.

## Checking during runs

Every web run checks the props in `props/` with no flag; `--no-props` turns them off. Files that fail validation are skipped.

After each action Explorer runs (one `I.*` block), StateManager emits an action event: the state before, the state after, the CodeceptJS steps, and the requests sent. The checker matches `url`, `from`, `on` and `after` against it and checks `to` and the `then!` / `to!` formulas in code. Properties whose `when` or `then` is a sentence wait for Sentinel and are skipped for now.

**Counting.** Every check is counted on the test that was running, repeats included (the same property on another page counts again). The test is reported with `Props: <count>` in its meta.

**Failures.** Only failures are reported. A failed property becomes its own test:

- titled `PROP: <name>`, or, without a name, built from its keys: `PROP: From new run, on click Cancel, goes to runs list`;
- in the `Props` suite;
- carrying the steps and notes of the test that was running up to the violation, then a failed note with what was expected and what happened, and the screenshot of the state it landed on;
- with `Origin test: <scenario>` in its meta.

One test per property per run: later failures of the same property are logged but not reported again.

## Commands

```bash
explorbot props init       # create props/ with props.dsl.yml, or update the DSL copy
explorbot props validate   # check every props file; exits 1 on errors
```

Validation uses scripted-yaml's validator with the DSL shipped with Explorbot, plus three checks of its own: the file has `$dsl`, every state name in `from` / `to` is declared, and every property has a `to` or a `then`.

## Not built yet

- Pending checks across actions (`within`), and the outcomes interrupted / needs review. Today a property is checked on the action that triggered it.
- Sentinel, the agent that **watches**: it judges `when` and `then` sentences, and passed properties get recorded as CodeceptJS properties.
- The fuzzer.
