# props: judging sentences over time windows — Design

How Sentinel checks `then` sentences in timed properties (`within`, `during`, `until`; see `2026-12-20-props-time-and-data-design.md`) without asking the decision model on every sample, and without ever passing a window it hasn't verified.

## Problem

A timed window is sampled every 250 ms plus after every action. A `during: 5s` property can see 20+ samples. Asking the decision model about each one is slow (each call takes hundreds of milliseconds to seconds), costly, and pointless: most samples are identical, and the ones that differ usually differ in parts of the page the sentence isn't about.

## Rules

1. **The decision model is never polled.** Sampling is code: URL, ARIA snapshot, overlay, errors. No timer ever triggers a decision-model call.
2. **Judge states, not samples.** A sentence about the page can only change when the page changes. Samples are grouped into distinct states; at most one judgment per distinct state.
3. **Once the claim holds, code keeps watching.** The decision model points at the element that makes the claim true (its *witness*); code checks the witness in every later sample and asks the decision model again only when the witness is gone or changed.
4. **Never pass what wasn't verified.** A state that needed a judgment and didn't get one makes the result *needs review*, never *pass*.
5. **Formulas first.** Anything expressible as a formula (`then!`) is checked in code on every sample and never reaches the decision model. The format docs recommend formulas for `during` / `until`.

## Distinct states

A sample's **state key** is `url + ARIA hash + dialog`. The ARIA hash is over the compact snapshot with volatile parts removed by the existing compaction (repeated text, offloaded values), so a ticking clock or a counter inside an unrelated region doesn't make every sample new.

Consecutive samples with the same key form one **segment**: `{ key, first sample, last sample, from, to }`. A window is a list of segments. Only segments are judged.

## Judgment cache

`(claim text, state key) → holds | does not hold | undecided`, kept for the whole run in Sentinel. The same state reached again — later in the window, in another window, in another test — is not judged again. Undecided answers are cached too, so an ambiguous state doesn't cost a call every time it appears.

## Witnesses

A witness is a small set of ARIA facts that code can check on any sample:

```
{ role: 'form', name: 'New run' }                       presence
{ role: 'button', name: 'Save', disabled: true }        presence + ARIA state
{ role: 'dialog', name: 'Approval', absent: true }      absence
```

The ARIA states a witness may carry are the ones the snapshot exposes: `disabled`, `checked`, `expanded`, `selected`, `pressed`, `level`.

### Finding a witness

When the decision model says a claim **holds** in a segment, Sentinel asks once more, with `Judge.pick`: *"Which of these shows that the claim holds?"* The options are built in code from that segment's ARIA:

- elements that appeared since the trigger state (from the ARIA diff),
- elements that disappeared since the trigger state, as `absent` facts,
- named landmarks, dialogs, alerts, statuses and form controls present in the segment, with their ARIA states,
- capped at 15, changed elements first.

If the decision model picks none (undecided or no fit), the claim has no witness: every later segment is judged on its own (see *Claims without a witness*).

### Using a witness

For every later segment in the window:

| Witness in the segment | What happens |
|---|---|
| holds (present / absent / state matches) | the claim counts as holding; no call |
| gone or changed | the segment is judged; if the claim still holds, a new witness is picked from it |

### Persisting witnesses

The witness is saved in the property's record (`output/props/<file>.json`, next to the `when` answers and the recording assertion), keyed by the claim. When the property fires again — this run or a later one — and the saved witness holds in the first segment, that segment needs no judgment either. A witness that is contradicted (it holds, but a judgment on the same segment says the claim doesn't) is dropped from the record.

When a property is recorded as CodeceptJS (`output/props/*.js`), its witness is the natural source of the recorded assertion: `seeElement` for presence, `dontSeeElement` for absence.

## Algorithms

Segments are visited oldest first. *Judge(s)* means: cache lookup, else one decision-model call; *Witness(s)* means: the current witness holds in s.

### `within` (eventually)

```
for each segment s:
  if Witness(s): pass
  answer = Judge(s)
  holds          → pass (pick a witness for the record)
  does not hold  → next segment
  undecided      → remember, next segment
end: any undecided → needs review, else fail
```

Stops at the first pass. An undecided segment doesn't block a later pass.

### `during` / `until` (always)

```
for each segment s:
  if Witness(s): continue
  answer = Judge(s)
  holds          → pick a witness from s, continue
  does not hold  → fail (s is the counterexample)
  undecided      → needs review, stop
end: pass
```

Stops at the first failure. Every segment is either covered by a witness or judged.

### Budget

At most **6 judgments per window**. Witness checks and cache hits don't count. If a window needs a seventh:

- `within`: fail is not proven, so the result is **needs review**;
- `during` / `until`: the remaining segments are unverified, so the result is **needs review**.

The budget is the only way a window ends without a verdict apart from undecided answers and interruption.

## Claims without a witness

Some claims aren't about an element: overlap, position, colour, layout ("the toast is in the top right corner", "nothing overlaps the dialog"). The pick step returns nothing for them. Such claims are judged per segment, with the segment's screenshot when one exists (samples taken after an action have one; ticks between actions don't). They are bound by the same budget, so a `during` over a busy page ends as needs review rather than a guess.

The props docs say this plainly: for `during` / `until`, prefer a formula; then a sentence about something ARIA shows; a visual sentence works only on windows with few page changes.

## Known limits

- **A witness proves presence and ARIA state only.** "The form is shown" is fully covered; "the form is shown and its values are kept" is not — values aren't part of the witness, so a cleared field with the form still present passes. Claims about content belong in formulas over `vars.state.names` (names) or in `then` on a narrower state.
- **Compaction decides what "changed" means.** Changes the compact snapshot drops (offloaded long values, repeated text) don't create a new segment, so a claim about them isn't re-judged. This is the same trade-off every ARIA-based check in Explorbot already makes.
- **A cached judgment is about a state key, not a moment.** Two moments with the same key are the same state for the claim. Claims about time ("the spinner has been shown for at least a second") can't be sentences; they're formulas over `vars.elapsed`.

## Cost, in practice

| Window | Distinct states | Calls |
|---|---|---|
| `during: 2s`, nothing changes, witness saved from an earlier run | 1 | 0 |
| `during: 2s`, nothing changes, first time | 1 | 2 (judge + pick) |
| `within: 5s`, message appears on the third state | 3 | 3–4 |
| `during: 5s`, page changes 4 times, witness survives | 5 | 2 |
| `during: 5s`, visual claim, page changes 8 times | 9 | 6, then needs review |

## Changes by module

| Module | Change |
|---|---|
| `src/ai/sentinel.ts` | segments per open check; judgment cache; witness pick, check and re-pick; the two algorithms; budget; witness persistence in records |
| `src/props-tracker.ts` | `PropRecord.witnesses: Record<claim, Witness>` |
| `src/utils/aria.ts` | `ariaStateKey(snapshot)`; `ariaFacts(snapshot)` (named elements with their ARIA states); `holdsWitness(snapshot, witness)` |
| `src/ai/historian/props.ts` | recorded assertion from the witness when there is one |

No change to Judge or to the props format.

## Tests

With a fake decision model that counts calls and fake samples:

- 20 identical samples → 1 segment → at most 2 calls.
- `during`: witness holds through 4 page changes → 2 calls, pass.
- `during`: witness disappears, claim still holds → re-judge, new witness, pass.
- `during`: witness disappears, claim fails → fail at that segment, with its timestamp.
- `during`: undecided segment → needs review, stops.
- `within`: undecided then holds → pass; only undecided → needs review; all "does not hold" → fail.
- Budget: a seventh judgment needed → needs review for both kinds.
- Cache: the same state key in two windows → judged once.
- Saved witness from the record → first segment needs no call; a contradicted witness is removed from the record.
- Witness with ARIA state: `button "Save" disabled` stops matching when the button is enabled.
