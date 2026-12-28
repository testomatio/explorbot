# Evals

An eval measures how well an AI feature works, as a number you can compare between models, prompts and releases. This page explains the idea, what Explorbot measures today, how to set it up in a Langfuse project and how to label results.

## What an eval is

A unit test checks one exact output for one input. An AI agent gives a different output on every run, so a single check proves little. An eval runs the agent over many cases, scores each result and reports a rate.

Every eval has three parts:

| Part | What it is | In Explorbot |
|------|------------|--------------|
| Dataset | Inputs with a known right answer | A page, a scenario or a whole app whose behaviour is known |
| Scorer | Decides whether one result is right | Code when the answer has a checkable form, a person or a second model when it is about meaning |
| Aggregate | A rate over many runs, next to a baseline | Pass rate, verdict error rate, cost per test |

A test tells you the code is wired correctly. An eval tells you whether the agents got better or worse.

## What we have

| Layer | Where | What it measures |
|-------|-------|------------------|
| Unit and integration tests | `tests/unit`, `tests/integration` | Wiring and prompt construction with a mocked model. Not an eval. See [AI integration tests](ai-integration-tests.md) |
| Regression scenarios | `tests/regression`, `bunosh regression:*` | End-to-end runs with real models on the Trackly fixture, scored by code. See [regression tests](regression-tests.md) |
| Model benchmark | `bunosh bench:model`, `bench:report` | The same scenario with one model slot swapped: pass rate, cost, latency |
| Verdict scores | Langfuse, this page | The result of every test on every run, and whether that result was right |

The rest of this page covers the last row. It needs Langfuse tracing: see [Observability](observability.md) for the keys.

## Scores Explorbot sends

Every finished test attaches a `test_result` score to its `test: <scenario>` trace:

| Value | Meaning |
|-------|---------|
| `passed` | Explorbot reported the expected outcomes as reached |
| `failed` | Explorbot reported an expected outcome as not reached, or could not finish |
| `skipped` | The scenario did not apply to the page |

The score comment is the test summary. The trace output holds the result, the summary and the notes, so the verdict is readable without opening the spans.

Nothing needs configuring for this score. It appears as soon as tracing is on.

To compare builds, set a release on the run:

```bash
LANGFUSE_RELEASE=$(git rev-parse --short HEAD) explorbot explore /issues
```

## Setting up a Langfuse project

Human review needs two objects in the project. Create them once.

### 1. The `verdict_review` score config

A score config defines the labels a reviewer can pick. In Langfuse, open **Settings → Scores → Add new score config** and create a categorical config named exactly `verdict_review` with the four labels below. Or create it through the API:

```bash
curl -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" \
  -H 'Content-Type: application/json' \
  "$LANGFUSE_BASE_URL/api/public/score-configs" \
  -d '{
    "name": "verdict_review",
    "dataType": "CATEGORICAL",
    "categories": [
      { "label": "correct", "value": 1 },
      { "label": "false_pass", "value": 2 },
      { "label": "false_fail", "value": 3 },
      { "label": "unclear", "value": 0 }
    ],
    "description": "Human review of the verdict Explorbot gave a test"
  }'
```

The response holds the config `id`. A score config can be archived later but not deleted, so check the name before creating it.

### 2. The `Test verdicts` annotation queue

An annotation queue is a to-do list of traces waiting for a label. Open **Annotation Queues → New queue**, name it `Test verdicts` and select the `verdict_review` config. Or through the API, with the config id from step 1:

```bash
curl -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" \
  -H 'Content-Type: application/json' \
  "$LANGFUSE_BASE_URL/api/public/annotation-queues" \
  -d '{ "name": "Test verdicts", "scoreConfigIds": ["<config id>"] }'
```

## Reviewing verdicts

A pass rate only means something if the verdicts are right. A review answers one question per test: **was the result Explorbot reported correct?**

| Label | Meaning |
|-------|---------|
| `correct` | The verdict matches what happened in the app |
| `false_pass` | Reported passed, but the expected outcome was not reached or not checked |
| `false_fail` | Reported failed, but the app behaved correctly and Explorbot failed to operate or read it |
| `unclear` | The trace does not hold enough evidence to tell |

To decide, read the trace input (scenario and expected outcomes) and output (result and notes), then check the screenshots and the last page states against the expectation. Judge what happened in the app, not whether the run looked tidy.

### From the terminal

Label a test by its session name. Explorbot prints the name in the `Test started. Session name: …` note, and Langfuse shows it as the session of the trace.

```bash
bunosh score BaseUgly76 correct
bunosh score BaseUgly76 false_pass "the item was never saved"
```

The command reads `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_BASE_URL` from `.env`. It takes its labels from the score config, so a label added in Langfuse is accepted without a code change. Labelling the same session again replaces the earlier label.

### From Langfuse

1. In **Traces**, filter by name starting with `test:`. Add a filter on the `test_result` score to review only failures or only passes.
2. Select rows and choose **Actions → Add to queue → Test verdicts**.
3. Open **Annotation Queues → Test verdicts** and work through the items.

Review passes as well as failures. A wrong pass hides a bug and is the more expensive mistake, and nobody opens a green test by accident.

## Reading the numbers

| Number | How to get it | What it tells you |
|--------|---------------|-------------------|
| Pass rate | Share of `passed` among `test_result` scores, per release | How often tests go green. Meaningless without the next two |
| False-pass rate | Share of `false_pass` among reviewed `passed` tests | How far a green result can be trusted |
| False-fail rate | Share of `false_fail` among reviewed `failed` tests | How much of the red is Explorbot's own trouble |

In Langfuse, build these under **Dashboards** with a chart over scores grouped by value, filtered by release or tag.

## What a verdict label does not cover

The verdict label says whether the result was right. It does not say why a test failed. Keep those apart when you review:

| Case | Verdict label |
|------|---------------|
| The app has a real defect and the test failed | `correct` |
| The app works but the UI is confusing, slow or inaccessible | Usually `correct`; describe the UI problem in the comment |
| Explorbot could not click, find or read something and reported failed | `false_fail` |
| The scenario expected something the app never promised | `false_fail`; say so in the comment |

**Flakiness is not a label.** One trace cannot show it. It appears only when the same scenario on the same build gives different results, so measure it by repeating a run and comparing `test_result` per scenario within one release.

## Rules

- **Never read one run.** A single pass or fail cannot tell a 60% success rate from a 95% one. Repeat, then compare rates.
- **Always compare against a baseline** measured on the same day with the same code, changing one thing: one prompt, or one model slot.
- **A failure found in the field becomes a case, not a prompt example.** Label the trace so it is counted. Fix the prompt by stating the general principle; do not paste the failing input into it.
- **Check an automatic reviewer against human labels before trusting it.** A model that grades verdicts has its own error rate, and it is unknown until measured.
- **Prefer a code check where the truth is knowable.** On the regression fixture the server knows whether a record was created; no model reviewer is as exact.
- **Real-model runs cost money.** Regression and benchmark runs spend tokens. Do not start the regression workflow yourself; see [regression tests](regression-tests.md).

## Not built yet

- A cause label for failures (app defect, UX issue, automation, environment, plan), separate from the verdict label.
- Automatic verdict review by a model on production traces.
- Langfuse datasets built from reviewed traces, to replay fixed cases after a prompt or model change.
- Planted defects in the Trackly fixture, to measure how many real bugs Explorbot finds and how many it invents.
