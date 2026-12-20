# props: time, errors and page data — Design

Extends the props format (`2026-12-19-props-format-design.md`) to cover what Bombadil's specification language expresses and props can't yet: bounded *eventually* and bounded *always*, JS errors and console errors, element text read from the ARIA tree, and values remembered from the moment a property fired. Ships Bombadil's default properties as `props/defaults.yml`.

## Principle: code keeps time, the decision model reads meaning

Timing is never delegated to AI. A decision-model call takes hundreds of milliseconds to seconds, and its answer arrives after the page has moved on. So the split is:

- **Code** decides *when*: it opens a check at the trigger, takes timestamped samples of the page while the check is open, closes it at the deadline, and decides every formula (`to`, `check!`, `to!`) on each sample the moment it's taken.
- **The decision model** decides *what*: after a sample has been taken, it is asked whether a `then` sentence holds **in that sample** (its ARIA, its ARIA diff, its screenshot when one exists). It never sees the live page and never decides whether something happened in time.

The verdict of a timed check is computed from the samples' timestamps and their labels. A sentence check can therefore be **reported late but never judged late**: its answer may arrive after the window closed, and it is still about the page as it was inside the window. Code-only checks (formulas, `to`) are decided in real time.

The run never waits for a check. Pending checks finish before the test is reported (`Explorer.onTestFinish`), as today.

## Bombadil coverage after this design

| Bombadil | Props |
|---|---|
| `always(x)` | property without `on` (existing) |
| `next(x)` | `on` + `to` / `then` (existing) |
| `A.implies(B)` | `from` / `on` / `after` / `when` → `to` / `then` (existing) |
| `eventually(x).within(n)` | `within: n` — **this design** |
| `always(x).within(n)` | `during: n` — **this design** |
| `always(x)` until an event | `until:` — **this design** |
| `now(() => { const v = …; return … v … })` | `vars.trigger`, `vars.event.value` — **this design** |
| `extract(state => …)` | `vars.state.names`, `vars.state.errors`, `vars.state.console` — **this design** (ARIA-based, never CSS) |
| `noHttpErrorCodes`, `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors` | `props/defaults.yml` — **this design** |
| `eventually(x)` without a bound | not supported: every eventual check has a deadline (`within`). An unbounded one can't fail during exploration, only time out at the end of a test, which says nothing |
| nested temporal formulas | not supported in YAML; write a JS `Property` |
| `noResourceLeak` | not in this design |
| `actions`, `weighted`, custom actions | the fuzzer, separate design |

## Format changes

### `within` — eventually, bounded

`within: <duration>` turns the property's checks into *eventually*: each of `to`, `then`, `check!`, `to!` must hold in **at least one** sample taken between the trigger and the deadline.

```yaml
- name: An error message goes away
  on: response
  when!: vars.event.status >= 400
  then: no error message is shown
  within: 5s

- name: Saving shows the saved run
  from: new run
  on: { click: Save }
  after: { response: POST, url: /api/runs, status: 2xx }
  to: run
  then: a success message is visible
  within: 5s
```

`after` keeps its meaning: the window starts at the trigger, the listed events must arrive inside it in order, and the other checks are looked for in samples taken after the last of them.

### `during` — always, bounded

`during: <duration>` makes the checks hold in **every** sample from the trigger to the end of the window.

```yaml
- name: The form stays on screen while saving
  on: { click: Save }
  then: the form being saved is still shown
  during: 2s
```

### `until` — always, ended by an event

`until: <browser event>` (same grammar as one `after` item) holds the checks in every sample from the trigger until that event. It can be combined with `during` as an upper bound; without `during` the window is capped at 30s.

```yaml
- name: A spinner is shown until the save finishes
  on: { click: Save }
  then: a loading indicator is visible
  until: { response: POST, url: /api/runs }
```

Rules (DSL): `within`, `during`, `until` need `on`; `within` can't be combined with `during` or `until`; durations are `<n>ms` or `<n>s`, at most `60s`.

### New variables

| Variable | Contents |
|---|---|
| `vars.state.names` | accessible names of visible elements, per ARIA role: `vars.state.names.alert`, `vars.state.names.status`, `vars.state.names.button` (lists of strings; every role present, empty when none) |
| `vars.state.errors` | uncaught page errors and unhandled rejections since the previous sample: `{ message, rejection }` |
| `vars.state.console` | console messages at error level since the previous sample: `{ message }` |
| `vars.trigger` | the state at the moment the property fired (same fields as `state`); constant through a timed window |
| `vars.event.value` | the value typed or selected by a `fill` / `select` event |
| `vars.elapsed` | milliseconds since the trigger, in the sample being checked |
| `vars.window.requests` | requests that finished inside the window so far: `method, url, status` |

`names`, `errors` and `console` are read in code from what Explorbot already captures: the ARIA snapshot, the page `pageerror` / `console` events. No CSS, no DOM queries, no new extractors.

Examples, written the Bombadil way and the props way:

```yaml
# Bombadil: always(() => notificationCount.current <= 5)
- name: At most five notifications
  check!: count(vars.state.names.alert) + count(vars.state.names.status) <= 5

# Bombadil: notification includes the name entered, within 5s
- name: The notification names what was saved
  on: fill
  check!: some n in vars.state.names.status satisfies contains(n, vars.event.value)
  within: 5s

# Bombadil: counter state machine
- name: The counter moves by one
  on: click
  check!: abs(number(vars.state.names.status[1]) - number(vars.trigger.names.status[1])) <= 1
```

`vars.event.value` belongs to the triggering `fill`. To compare with a value typed several actions earlier, use `vars.trigger` on a property triggered by that `fill` and give it a window long enough to reach the later action.

## Default properties

`props init` also writes `props/defaults.yml`, which the user may edit or delete:

```yaml
$dsl: ./props.dsl.yml

properties:
  - name: No uncaught exceptions
    check!: count(vars.state.errors[rejection = false]) = 0
  - name: No unhandled promise rejections
    check!: count(vars.state.errors[rejection = true]) = 0
  - name: No console errors
    check!: count(vars.state.console) = 0
  - name: Pages load without an HTTP error
    on: navigate
    check!: vars.state.status = null or vars.state.status < 400
  - name: No server errors from the app's API
    on: response
    check!: vars.event.status < 500
```

All five are code-only; they run without a decision model.

## Checking timed properties

Code collects the first state, every ARIA change with its time, and the last screenshot while the window is open. Formulas and `to` are checked in code on every change. A `then` sentence is checked by one decision-model call when the window closes. See `2026-12-20-props-window-judging-design.md`.

### Outcomes

| Outcome | When |
|---|---|
| **pass** | within: one sample satisfied all checks; during/until: all samples did |
| **fail** | within: the deadline passed with no satisfying sample; during/until: a sample broke a check; `after`: an event never arrived |
| **interrupted** | the test ended, or the browser left the property's `url` scope, before the window closed and before a verdict; not reported, counted in the test's meta as `Props interrupted: N` |
| **needs review** | the decision model couldn't decide; noted on the test, never a pass |

A failed timed property is reported as a PROP test like any other; its failed note names the window (`within 5s`), the time of the deciding sample (`+3.2s`) and its screenshot when one exists.

## Recording timed properties

| Props | Recorded CodeceptJS `Property` |
|---|---|
| `within` + `to` | `.async().timeout(ms)` and `I.waitInUrl` / `I.waitForInvisible({ role: 'dialog' })` / `I.waitForElement({ role: 'dialog', name })` |
| `within` + picked `then` assertion | the picked assertion as its `wait*` form: `seeElement` → `waitForElement(locator, sec)`, `dontSeeElement` → `waitForInvisible(locator, sec)`, `seeInCurrentUrl` → `waitInUrl(path, sec)` |
| `within` + formula | not recorded |
| `during`, `until` | not recorded (a CodeceptJS check can't assert "for the whole window" without polling) |
| default properties | not recorded: they read data CodeceptJS's `properties` plugin already offers as `step.pageErrors` / `step.consoleErrors`, and its own default templates cover them |

## Changes by module

| Module | Change |
|---|---|
| `props/props.dsl.yml` | `during`, `until`; rules above; new `$vars` entries |
| `props/defaults.yml` (new, shipped) | default properties; `PropsTracker.init()` copies it when missing |
| `src/props-checker.ts` | split into trigger matching (unchanged) and an `Obligation` per timed property: `open(trigger)`, `observe(sample)` → code verdict, `close()`; state vars gain `names`, `errors`, `console`; `vars.trigger`, `vars.elapsed`, `vars.window` |
| `src/utils/aria.ts` | `ariaNamesByRole(snapshot)` next to `countAriaRoles` |
| `src/explorer.ts` | `sample()`: url, title, ARIA, overlay, and the page errors / console messages buffered since the last sample; buffering moves from the per-test handlers to a per-page buffer both use |
| `src/state-manager.ts` | `ActionEvent` gains `endedAt`, `errors`, `console`, and the typed value of `fill` / `select` steps |
| `src/ai/sentinel.ts` | owns open windows and the 250 ms ARIA check (runs only while a window is open); see the window-judging spec |
| `src/ai/historian/props.ts` | `within` → `wait*` forms; skips `during` / `until` |

No change to Judge, the decision-model contract or the reporting format.

## Tests

- Obligation, with fake samples and a fake clock: within passes on the third sample; within fails at the deadline; during fails on the first bad sample; until ends at the event; interrupted on test end and on leaving scope; merged identical samples.
- Formulas over `names`, `errors`, `console`, `trigger`, `event.value`.
- Defaults: each fires on a matching fake sample and stays quiet otherwise.
- Sampler runs only while a timed check is open (fake timers).
- Recording: within + picked assertion becomes the `wait*` form; during / until are skipped.

## Order of work

1. Obligations, `within`, sampler, outcomes (fixes the existing `within` key).
2. `errors` / `console` / `names` variables and `props/defaults.yml`.
3. `vars.trigger`, `vars.event.value`, `vars.elapsed`, `vars.window`.
4. `during` and `until`.
5. Recording `within` as `wait*`.
