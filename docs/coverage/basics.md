# Coverage Basics

Explorbot records which elements of your app every run has seen and used. The coverage commands turn those recordings into a **coverage file**: one JSON document that says what was tested, what was not, and where each element is on a screenshot. They are plain scripts: no browser, no AI calls, and the same recordings always give the same numbers.

```bash
npx explorbot explore /projects
npx explorbot explore /settings
npx explorbot coverage generate      # one coverage file for both runs
```

The command prints the percentage and the pages with the most left to test, and writes `coverage.json` with a `screenshots/` folder to `output/reports/coverage/`. Explorbot does not draw a report from it. [Rendering](./rendering.md) describes the format and the recommended ways to show it, and [HTML Report](./html-report.md) how to build a page from it.

## Recording

Recording is always on. Every `explorbot` command that opens its own browser, such as `explore`, `freesail`, `test`, `rerun` and the TUI, appends to `output/coverage/<sessionName>.jsonl`. Uses are recorded from the events the page receives, so an element is credited whichever locator was used to reach it.

Not recorded: `explorbot docs`, `explorbot prima`, runs started through the [scripting API](../reference/scripting.md), and runs made before this feature.

Element names and page addresses with their query strings are stored. Field values, page HTML and requests are not. Screenshots are stored next to the recording and can show whatever was on the page, so review a report before you share it. No screenshots are taken while a test video is recorded, because they would show up in the video as flashes.

## Generate

```bash
npx explorbot coverage generate                          # every session in output/coverage
npx explorbot coverage generate WiseFox42 CleverOwl91    # only these sessions
npx explorbot coverage generate ./other/output           # recordings from another output folder
npx explorbot coverage generate --output ./public/coverage
```

A file for selected sessions counts only what those sessions did. It may borrow a screenshot from another session: `session` on the view says which one took it.

## Merge

`merge` joins coverage files made in different places, such as parallel CI jobs:

```bash
npx explorbot coverage merge shards/*/coverage.json --output coverage
```

The result has the same numbers as one file generated from all the recordings together. A session found in several files is counted once, so jobs that restore the same cached `output/` do not inflate the numbers. Keep the `screenshots/` folder next to each file. `merge` needs no Explorbot config.

In GitHub Actions, each job uploads its own file and a last job merges them:

```yaml
jobs:
  explore:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        path: [/projects, /settings]
    steps:
      # checkout, install and cache as in the CI guide
      - run: npx explorbot explore ${{ matrix.path }} --max-tests 10
      - run: npx explorbot coverage generate
      - uses: actions/upload-artifact@v4
        with:
          name: coverage-${{ strategy.job-index }}
          path: output/reports/coverage

  coverage:
    needs: explore
    runs-on: ubuntu-latest
    steps:
      # checkout and install
      - uses: actions/download-artifact@v4
        with:
          pattern: coverage-*
          path: shards
      - run: npx explorbot coverage merge shards/*/coverage.json --output coverage
```

See [Continuous Integration](../workflow/ci.md) for the full job setup.

## How elements are counted

| Level | Meaning |
|-------|---------|
| `tested` | Clicked, filled, selected or checked while a test was running |
| `checked` | A passed assertion checked it, but no test used it |
| `explored` | Used only outside a test, for example while signing in |
| `untested` | Seen on a page and never used |

The percentage counts the first two levels.

- Pages that differ only by an identifier are one page: `/issues/7` and `/issues/12` are `/issues/{id}`.
- Controls repeated in rows of a table or list count once. Clicking "Delete" in one row covers "Delete" in all of them.
- Controls found on most pages, such as the main menu, are counted once under the page `shared layout`.
- External links and controls that were always disabled are listed with `skip` but not counted.

## Check coverage in a script

```bash
jq -e '.coverage.percent >= 60' coverage.json    # exits 1 below 60%
```

List what is left to test:

```bash
jq -r '.elements[] | select(.level == "untested" and .skip == null) | "\(.page)  \(.role) \(.name)"' coverage.json
```
