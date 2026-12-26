---
name: lintobot
description: What lintobot is, how to treat its results and how to write its rules. Use when asked to run lintobot, read or act on its report, set it up in a project, or add or change a rule in lintobot.yml.
---

# lintobot

A linter whose rules are plain sentences: `lintobot.yml` describes what good code is for this project. For each file it asks a decision model whether a sentence holds and gets back only a probability: the **confidence that the rule is broken**, never an explanation or a line.

## What it is and is not

- **Rules are intentions, not laws.** They say what the team would like to see in the code. A rule that must hold exactly and can be read from syntax belongs in the real linter: `/linto-lint` moves it there.
- **Results are signals, not problems.** A finding is advice to look, never a call to action. Pass it to an agent or a person to review: read the code, judge it against the sentence, then fix it or dismiss it. Never fix code just to silence a finding.
- **Not deterministic.** The same file can score a few points differently between runs, and the scores are not calibrated. Nothing here is strict.
- **It can say what a file is for.** A `composition` names the purposes a file may have, reports which one each file serves, and fails the file with the wrong one.
- **Between a linter and a subagent.** It checks what a linter cannot (does a comment match the code, does a function belong in this file, is the file about one thing) and is much faster and cheaper than a subagent reading the file.
- **Flexible.** Each rule has its own thresholds: lower `error` to enforce a rule harder, raise it or set it to `false` to keep the rule as a quiet hint.

Run it as an agent hook after edits (`lintobot --diff`) or on a pull request (`lintobot --diff origin/main`), and hand the findings to the agent as things to review.

## Run

```bash
lintobot                     # every file matched by lintobot.yml
lintobot app/jobs            # only this folder or file
lintobot src --rule "no magic numbers"
lintobot src --dry-run       # shows the exact questions, sends nothing
lintobot --diff              # only lines added since the last commit (a new file whole)
lintobot --diff origin/main  # only lines this branch adds
```

Needs `LINTOBOT_MODEL` and the provider's key in the environment or `.env`. Exit codes: `0` clean, `1` errors, `2` bad config, `3` model unreachable.

In the report ❌ is an error, ⚠️ a warning, ✅ passed. The percent is the confidence that the rule is broken; `lines 120–300` is the part of a large file where it failed.

## Write rules

```yaml
files:
  - pattern: "app/jobs/**_job.rb"
    except: "app/jobs/legacy/**"
    rules:
      - "all methods are private except perform"
      - "no direct database access":
          error: 0.8
          ask: Does the code open a database connection or run a query itself?
      - "file is too long":
          error!: file.lines > 800
    info:
      - "sends email"
```

- A rule is a sentence that must hold for the file. It is quoted as written: `A code rule says: "<sentence>". Does the code … follow this rule?`. Any grammar works (`no …`, `all …`, `does not …`, `… except in styles`); say one thing per rule and name what to look for.
- `info:` items are observations, not rules: start them with a verb. The true ones are printed under the file name and never fail the run.
- Options, all optional:
  - `error`, `warning`: confidence threshold (defaults 0.9 and 0.7), or `false` to switch the level off
  - `ask`: the question to send instead of the generated one. Under a `no …` sentence yes means broken, otherwise yes means fine
  - `criteria`: `yes:` / `no:` descriptions of what counts; under a `no X` sentence `yes` describes X being there
  - `hint`: the author's advice, shown as `Hint: …` under the rule when it fails; not from the model, follow it when fixing
  - `except`: globs the rule skips
  - `whole: true`: the rule is about the file as a whole
- A key ending in `!` is a formula over `confidence` and `file` (`lines`, `complexity`, `imports`, `path`, …): `error!: confidence > 0.8 and file.lines > 300`. `$if!:` decides whether the rule applies. A formula that does not read `confidence` makes no model call.

A `composition` measures what a file is made of. Each key is a category with an optional description; formulas over `share.<category>` (0 to 1) decide when the mix is wrong. `other` is always added and readable as `share.other`. With no formula it is only shown:

```yaml
      - composition:
          code:
          sql: Raw SQL strings or query fragments
          error!: share.sql > 0.1
```

The strongest use is the **purpose of a file**: make the categories the purposes a file in this folder may have, each described as a statement about the file, and fail the file that serves the wrong one.

```yaml
  - pattern: "app/controllers/projects/**/*.rb"
    rules:
      - composition:
          project: focused on a single Project and has a @project instance
          nonproject: works across projects or without any project
          error!: share.project < 0.7      # or cap the catch-all: share.other > 0.7
```

```
  ❌ works across projects or without any project (64%)  project  project 31% < 70%
```

The report prints one line: the description of the largest category with its percent, the names of the others and, when it fails, the comparison that is true and the lines where that category is. Every share is in the `jsonl` record, so write descriptions that read well as a statement about the file.

A good start for any code file is a few basic checks, then the project's own intentions on top:

```yaml
rules:
  - "no duplicated code"
  - "no magic numbers"
  - "no comments that restate the code"
```

## Start from the agent rules

A project that has `CLAUDE.md` or `AGENTS.md` (at the root or in subfolders) has already written down what good code is. Use them as the first source of rules:

1. `lintobot init` writes a starter `lintobot.yml` when there is none.
2. Read the agent files and keep every statement about **how the code should look** that can be judged by reading one file: "jobs only call services", "no business logic in controllers", "comments explain why".
3. Rewrite each as a rule sentence, in the `no …` form where it fits, under the `pattern` of the files it speaks about. A file in a subfolder gives rules for that folder.
4. Leave out what is not about one file's code: how to run tests, commit and PR habits, tool usage, anything that needs several files. Send strict syntax rules ("all methods private except perform") to the linter with `/linto-lint`.
5. `lintobot --dry-run` to read the questions, then run it on a few known good and bad files and set thresholds from what they score.

Show the list of rules taken from the agent files, with the line each came from, before writing them.

A rule that fires on most files is too vague: add `ask` and `criteria`, check the wording with `--dry-run`. The README has the rest: context, part sizes, output formats.
