# props: checking sentences in time windows

Applies to properties with `within` or `during` and a `then` sentence.

## What happens

1. **The property fires.** Sentinel saves the current page: ARIA snapshot and screenshot.
2. **While the time window is open,** Sentinel records every ARIA change with the time it happened (+0.4s, +1.2s, …). This is code only, no AI. Changes are detected automatically by comparing ARIA snapshots, taken after each action and every 250 ms in between. When the window closes, Sentinel also saves the last screenshot.
3. **When the window closes,** Sentinel makes **one** decision-model call with:
   - the first state (ARIA + screenshot),
   - the list of ARIA changes with their times,
   - the last screenshot,
   - the question.
4. **The answer** is pass, fail, or needs review if the decision model can't decide.

## within and during

They work the same way. Only the question differs:

| Key | Question to the decision model |
|---|---|
| `within: 5s` | Did "<then>" become true at some point during these 5 seconds? |
| `during: 5s` | Was "<then>" true the whole time during these 5 seconds? |

## Several checks, one call

Checks whose windows close at the same moment (same trigger and same duration, or several properties firing on one action) go to the decision model in **one call**, one question per check. Each question gets its own answer.

## Formulas

`check!`, `check!js`, `to!` and `to` don't go to the decision model. Code checks them on every ARIA change during the window, with the same within/during meaning; `check!js` lines run on the live page when the change is seen.

## Limits

- If the list of changes is longer than the decision model accepts, the middle is cut and the first and last changes are kept.
- Screenshots are only the first and the last. A claim about something visible only in between is judged from the ARIA changes alone.

## Changes

| File | Change |
|---|---|
| `src/ai/sentinel.ts` | collect the first state, ARIA changes with times and the last screenshot per open window; one call per batch of windows that close together |
| `src/ai/judge.ts` | ask several yes/no questions in one call (the decision-model API already supports several questions) |

## Tests

- 20 samples with no change: one call, one change-free timeline.
- within: claim true at +2s: pass; never true: fail; undecided: needs review.
- during: same three cases.
- Two properties firing on one action with the same duration: one call, two answers.
- Formulas checked on every change, no call.
