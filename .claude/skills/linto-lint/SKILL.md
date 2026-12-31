---
name: linto-lint
description: Move lintobot rules that a real linter can check (RuboCop, ESLint, Biome, Ruff, ...) out of lintobot.yml - enable or write the linter rule, then comment the lintobot rule out with a `# moved to linter` marker. Use when asked to delegate, move or offload lintobot rules to the linter, or to cut model calls for rules that are plain syntax checks.
argument-hint: "[path to lintobot.yml] [--report]"
---

# linto-lint

lintobot asks a model about every rule, on every file, for a probability. A rule that can be decided from syntax alone is cheaper, exact and instant in the project's own linter. This skill finds those rules, makes the linter enforce them, and comments them out of `lintobot.yml`.

A rule is commented out **only after the linter demonstrably enforces it**. Otherwise the check is silently lost.

With `--report`, stop after step 3: print the list and change nothing.

## 1. Find the lintofile and the linter

- The lintofile is the path in the arguments, else the nearest `lintobot.yml` at or above the working directory. Its folder is the project.
- The linter is the one the project already runs. Look for its config and for how it is called in CI or the package scripts:

| Language | Config | Custom rules live in |
|---|---|---|
| Ruby | `.rubocop.yml` | a custom cop: `lib/rubocop/cop/<dept>/*.rb`, loaded with `require:` |
| JS / TS | `eslint.config.*`, `.eslintrc*` | `no-restricted-syntax` / `no-restricted-imports` selectors first; a local plugin only when a selector cannot say it |
| JS / TS | `biome.json` | a GritQL plugin (`plugins:`) |
| Python | `ruff.toml`, `pyproject.toml` | none: built-in rules only |
| Go | `.golangci.yml` | built-in linters, `forbidigo`, `depguard` |

One `files` entry is checked by the linter of its language; a project may have several. If an entry's language has no linter set up, its rules stay. Do not install a linter to make room for this.

## 2. Classify every rule

Read each active rule under `files[].rules` (skip lines already commented out). Decide:

**Delegable** - the answer follows from the file's syntax tree, tokens, names or path, with no judgement:

- visibility, kind or count of declarations ("all methods are private except perform", "no class level methods declared", "one class per file")
- a forbidden or required call, constant, import, inheritance or macro ("no `puts`", "no direct `ActiveRecord::Base.connection`", "inherits from ApplicationJob")
- naming and placement ("class name ends with Job")
- size, nesting, complexity, line length

**Stays in lintobot** - anything that needs to understand what the code means:

- intent, responsibility, quality ("focused on a single thing", "logic is easy to follow", "comments explain intent")
- behaviour reached through other code ("mutates and persists data or performs i/o", "does not call services" when a service is not recognisable by name)
- a rule with `context:` - it is judged against outside material
- a rule whose `ask` / `criteria` describe meaning, even if the sentence looks syntactic: the options are the real rule, read them
- everything under `info:` - observations, not rules; a linter has nowhere to put them
- a formula rule that never reads `confidence` (`error!: file.lines > 800`): it already makes no model call. Move it only when the linter has the exact same check

When unsure, the rule stays. A syntactic-looking rule whose honest linter version would miss half the cases ("no database access" via any of ten gems) stays.

For each delegable rule pick the target, in this order:

1. a rule the linter already has (built in or in an installed plugin) - check its docs or `rubocop --show-cops`, `eslint --print-config`, do not rely on memory for the name or its options
2. a custom rule already in the project that covers it or nearly does
3. a new custom rule, where the table above allows one

## 3. List what can move

Print the rules that can be moved, and only those, before changing anything; then carry on unless `--report` was given. Rules that stay are not listed and not explained.

```
app/jobs/**_job.rb
  all methods are private except perform   -> rubocop  Lintobot/JobPublicInterface (new cop)
  no class level methods declared          -> rubocop  Lintobot/NoClassMethods (new cop)
```

If nothing can move, say so in one line and stop.

## 4. Make the linter enforce it

For every listed rule:

- **Same files.** Limit the linter rule to the entry's `pattern` minus the entry's and the rule's `except` (RuboCop `Include` / `Exclude`, an ESLint `files` / `ignores` block, a Biome `overrides` entry). Check the glob in the linter's own dialect: lintobot's `app/jobs/**_job.rb` is RuboCop's `app/jobs/**/*_job.rb`. A rule that appears in several entries gets all of their patterns.
- **Same strength.** A rule that could only warn (`error: false`) becomes a warning in the linter, everything else an error.
- **Same meaning.** Keep exceptions the sentence states ("except perform"). Put the lintobot sentence into the custom rule's message so the offence reads the same as before.
- **Custom rules** follow the project's existing ones in location, namespace and tests; with none, use the place in the table and add a spec beside it when the project tests its linter rules.
- Never edit application code to make it pass, and no autocorrect.

Then prove it, per rule:

1. It fires: feed the linter a small violating sample under a path inside the pattern, on stdin, with only this rule on (`rubocop --only Dept/Cop --stdin app/jobs/sample_job.rb`, `eslint --stdin --stdin-filename src/sample.ts --rule ...`). No offence means the rule or its scope is wrong: fix it or drop the rule from the list.
2. It stays quiet on a conforming sample, and on a path outside the pattern.
3. Run it over the real files the pattern matches and keep the offence count for the report.

A rule that cannot be proven is reverted in the linter config and stays in lintobot.

## 5. Comment the rule out

Edit `lintobot.yml` as text - never load and re-dump it, that drops comments and formulas. Put the marker line above the rule, at the rule's indentation, and comment out every line of the rule, options included:

```yaml
    rules:
      # moved to linter: rubocop Lintobot/JobPublicInterface
      # - "all methods are private except perform"
      # moved to linter: rubocop Lintobot/NoClassMethods
      # - "no class level methods declared":
      #     warning: 0.8
      #     except: "app/jobs/legacy/**"
      - "mutates and persists data or performs i/o operation"
```

- The marker always starts with `# moved to linter`, followed by `: <linter> <rule name>`.
- Delete nothing. Leave the other rules, `info:`, blank lines and existing comments as they are.
- A rule already under a `# moved to linter` marker is done: skip it on a second run.
- An entry needs `rules` or `info`. If every rule of an entry moved, comment out the `rules:` key as well; if the entry has no `info:` either, comment out the whole entry from `- pattern:` down, markers inside.

Check the file still loads: `lintobot --dry-run` sends nothing and exits `2` on a broken config.

## 6. Report

- the rules that were moved and where to; a rule from the list that failed its proof, with the reason in a few words
- files changed: `lintobot.yml`, the linter config, any new custom rule and its spec
- existing offences the linter now reports for each moved rule, with counts and the worst files. These were lintobot findings before; they will now fail the linter run. Leave fixing them, or adding them to a todo / baseline file, to the user.
