# Testing Code Changes

Explorbot can test what a branch changed instead of exploring the whole app. Point it at a deploy preview, tell it which branch to compare against, and it plans and runs tests for the features the diff touches. The typical use is reviewing a pull request once its preview is up.

It works in two steps:

1. **Odysseus reads the diff.** The Odysseus agent reads the code changes and the repository around them and writes a **change digest**: which features changed, the pages where a user meets them, what must exist first, and the cases to test. It never opens the app; the code is its only source.
2. **Explorbot plans and tests from the digest.** Each changed page is opened in the browser and planned from the digest's cases, then the tests run like any other plan.

## Quick start

Run from a checkout of the branch under review:

```bash
npx explorbot test --diff origin/main --base-url https://pr-482.preview.example.com
```

This charts the diff, plans the changed pages, runs every test, and writes the session report. Uncommitted changes are included, so you can try it locally before pushing. Explorbot warns you about them, since a preview only runs pushed commits.

## Commands

All diff-based commands share two flags:

- **`--diff [base]`**: the branch to compare against, such as `origin/main`. Without a value, origin's default branch is used. It also accepts a saved digest file instead of a git ref.
- **`--repo <path or git URL>`**: the repository under review, when it is not the current directory.

| Command | What it does |
|---|---|
| `explorbot diff [base]` | Writes the change digest and prints it. No browser, no URL needed |
| `explorbot plan --diff [base]` | Writes a test plan for the changed pages and stops |
| `explorbot test --diff [base]` | Plans, runs every test, writes the session report |
| `explorbot explore --diff [base]` | Explores as usual, but visits the changed pages first |

In the TUI, use `/diff [base]` and `/plan --diff [base]`.

## The change digest

`explorbot diff` saves the digest to `output/odysseus/<base>-<commit>.md` (`-dirty` is added when the working tree has uncommitted changes). Look at it before planning: it is the cheapest place to catch a wrong route or a missed feature.

```bash
npx explorbot diff origin/main
```

A digest opens with a short summary of what the change is about, then has one `##` section per changed feature:

```markdown
Project titles now have a length limit. It applies where a project is created and where it is renamed.

## Limit the project title length

<!-- target: web -->

### Routes

- /projects/new
- /projects/*/settings
  - ?tab=general — required, opens the tab that holds the title

### Requires

- signed-in owner or admin of the project

### Steps

- open the Title field for editing

### Inputs

- Title — text field at the top of the form, required

### Cases

- title of 120 characters → saved
- title of 121 characters → rejected with "Title is too long (maximum is 120 characters)"

### Source

- app/models/project.rb
```

| Part | Meaning |
|---|---|
| `target` | `web` when a user can act on the change in the browser; `api` when only an endpoint changed. Only `web` sections are planned |
| Routes | Pages where the change can be tested, `*` for a dynamic segment. Address parameters are listed under their route |
| Requires | What must exist before the page is opened: a signed-in user, a role, a record, a setting |
| Steps | What to do on the page before the changed behaviour shows up |
| Inputs | Values entered or picked on the page that the cases depend on |
| Cases | `situation → outcome` pairs: these become the tests |
| Source | The changed files, for the human reader |

Changes of appearance only (layout, colours, icons, wording) get no section; the summary mentions them in one sentence. Explorbot does not plan them.

The digest is plain markdown, so you can edit it before planning: fix a route, remove a section, add a case. You can also write one by hand. Explorbot itself reads only the `target` comment and the routes; the rest goes to the Planner as written. Plan from the edited file by passing its path to `--diff`:

```bash
npx explorbot plan --diff output/odysseus/origin-main-3f9c2ab.md --base-url https://pr-482.preview.example.com
```

A digest for a commit without uncommitted changes is reused when the same commit is charted again, so `diff` followed by `plan --diff origin/main` runs Odysseus only once.

## Planning from the digest

`plan --diff` and `test --diff` work through the digest page by page:

- **Every route is opened in the browser.** A fixed path is opened directly; a pattern such as `/projects/*/settings` is reached by the Navigator, which finds a real project to open.
- **The page is planned from the digest, not researched.** Scenarios cover the cases the digest lists, start by setting up what the section requires, and name controls the way the digest does. The tester finds those controls on the page at run time.
- **Routes that could not be opened** are planned from the start page instead: those scenarios start there and make their own way to the target page.
- **Nothing to test in the browser.** When the digest has no `web` section, Explorbot says so and exits before starting the browser.
- **Page limit.** `--max-pages <count>` caps how many changed pages are planned (default 8).

The plan is saved as `output/plans/diff-<base>-<commit>.md`, for example `diff-origin-main-3f9c2ab.md`. A new commit or another branch always gets a new file, so you never rerun tests planned for older code. To rerun a plan, name its file:

```bash
npx explorbot test diff-origin-main-3f9c2ab        # all tests
npx explorbot test diff-origin-main-3f9c2ab 3      # test 3 only
```

The plan file starts with the digest summary, the path of the digest, and a **route check** table that lists every change with its route and what happened to it: reached and planned, not reached (with the reason), or not planned (with the reason).

## The report

After `test --diff`, the session report's Coverage section gets a `Not covered:` line listing what the plan could not reach or plan, with the reason. A feature that silently dropped out of the run still shows up in the report.

## Repositories

By default the repository under review is the git checkout Explorbot runs in. Use `--repo` when Explorbot runs elsewhere, or to add a second repository:

```bash
npx explorbot diff origin/main --repo ../app
npx explorbot diff origin/main --repo https://github.com/org/app/tree/feature-branch
npx explorbot diff origin/main --repo ../backend --repo ../frontend
```

A git URL is cloned under `output/odysseus/repos` and refreshed on each run. With several repositories, the first names the plan file. A second repository helps when the change is in one repository and its pages are declared in another, for example a backend change whose screens live in a separate frontend.

If the routes of a change can't be found in the code, give Odysseus the application documentation with `--spec` (see [Application spec](./application-spec.md)). It is used to place changes whose pages the code doesn't declare.

## Running on CI

The diff needs the base branch in the checkout. Fetch full history, or at least the base branch, before running:

```yaml
name: Test PR preview
on:
  deployment_status:

jobs:
  explorbot:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
      - run: bun install
      - run: npx playwright install --with-deps chromium
      - run: npx explorbot test --diff origin/main --base-url "${{ github.event.deployment_status.target_url }}"
        env:
          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: explorbot
          path: |
            output/odysseus/
            output/plans/
            output/reports/
```

Upload `output/odysseus/` with the reports: the digest shows what Explorbot thought the change was, which is the first thing to check when a test looks off. The rest of a CI setup (login, sessions, caching, budgets) is the same as for exploration, see [Continuous Integration](./ci.md).

## What is sent to the AI provider

Odysseus sends the changed files, their patches, commit messages and git-tracked source files of the repository to the configured AI provider. Untracked files, including `.env` files that aren't committed, are never read. Explorbot logs a notice whenever it does this.

## Limits

- **Untracked files** are not part of the diff. Commit or `git add` a new file to include it.
- **`explore --diff`** only changes which pages are explored first. Those pages are planned the usual way, from page research, not from the digest's cases.
- **Odysseus reads code, not the running app.** A route that the code builds at run time may be missed or wrong. Read the digest's route check, and fix the digest when needed.
- **Charting cost varies.** A diff of a few dozen files takes one to three minutes; token use differs a lot between runs of the same diff.

## Configuration

Odysseus takes its own model and system prompt like any other agent:

```javascript
ai: {
  agents: {
    odysseus: {
      model: openrouter('anthropic/claude-haiku-5.5'),
    },
  },
},
```

See [Configuration](../reference/configuration.md) and the command reference for [`plan --diff`](../reference/commands.md#plan---diff) and [`diff`](../reference/commands.md#diff).
