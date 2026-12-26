# Rendering Coverage

`coverage generate` and `coverage merge` write data, not a page. This guide describes the [coverage file](./basics.md) and the recommended ways to show it.

## Choose an output

| You need | Recommended |
|----------|-------------|
| A summary in a pull request or CI job | [Markdown table](#markdown-table) and [Mermaid map](#exploration-map), both made with `jq` |
| A page to look through | [An HTML report](./html-report.md) with annotated screenshots |
| Numbers in a spreadsheet or dashboard | [CSV](#csv) |

Start with the Markdown summary. Build an HTML report when people need to see *where* the untested elements are.

## The coverage file

| Key | Holds |
|-----|-------|
| `coverage` | Totals: `total`, one count per level (`tested`, `checked`, `explored`, `untested`) and `percent` |
| `pages` | Every visited page: `id` (its address), `title`, `visits`, `tests` and its own `coverage` |
| `states` | What a page looked like: `page`, `h1`, the open `region` (a dialog or panel), the `elements` shown and the `views` |
| `elements` | Every interactive element: `page`, `role`, `name`, `area`, `level`, `skip`, `pages` and `hits` |
| `transitions` | Moves between states: `from`, `to`, a `count` and the `label` of the action, empty when the page was opened by its address |
| `tests` | Every test: `scenario`, `plan`, `session`, `durationMs` and `result` (`passed`, `failed`, `skipped`, `unfinished`, `not run`) |
| `assertions` | Passed assertions: `page`, `label`, `count`, `tests` |
| `unvisited` | Linked pages that were never opened, with the `links` that lead there |
| `sessions` | The merged runs: `name`, `mode`, `startedAt`, `endedAt` |

[`boat/coverage/src/schema.ts`](https://github.com/testomatio/explorbot/blob/main/boat/coverage/src/schema.ts) defines every field with [Zod](https://zod.dev), for this file and for the recordings behind it. `coverage merge` checks each file against it.

How the parts connect:

- **Ids.** `states[].elements`, `views[].boxes[].element` and `unvisited[].links` hold element ids. `transitions` hold state ids. `tests` lists and `hits[].test` hold test ids. Element and state ids are valid only inside one file.
- **Shared layout.** Elements found on most pages have `shared layout` as their `page`. They count in the totals but not in the `coverage` of any entry in `pages`. The real pages are in the element's own `pages`.
- **Hits.** Each hit is one kind of use: `{ action, page, session, test, count }`. A hit without `test` happened outside a test.
- **Sessions.** On pages, states, transitions and assertions, `sessions` maps a session name to its count. On `elements[].pages[]` it counts how often the element was seen there.
- **Views.** A state has one or more views: `{ file, session, takenAt, size, boxes }`. `size` is `[width, height]` and `box` is `[x, y, width, height]`, both in pixels of the screenshot. `file` is relative to `coverage.json`. It is absent when there is no screenshot, and the boxes still show where the elements were.

## Markdown table

GitHub and GitLab render this in comments, and GitHub Actions in job summaries:

```bash
jq -r '
  "**Coverage \(.coverage.percent)%**: \(.coverage.tested + .coverage.checked) of \(.coverage.total) elements", "",
  "| Page | Coverage | Not covered |", "|---|---|---|",
  (.pages | sort_by(.coverage.percent)[] | "| `\(.id)` | \(.coverage.percent)% | \(.coverage.total - .coverage.tested - .coverage.checked) |")
' coverage.json
```

Append `>> "$GITHUB_STEP_SUMMARY"` to put it on the GitHub Actions run page.

## Exploration map

States are nodes and transitions are edges. [Mermaid](https://mermaid.js.org) draws them without any code of your own:

```bash
jq -r '
  def text: gsub("\""; "#quot;");
  "flowchart LR",
  (.states[] | "  \(.id)[\"\([.page, .region // empty] | join(" · ") | text)\"]"),
  (.transitions[] | "  \(.from) -->" + (if .label == "" then "" else "|\"\(.label | text)\"|" end) + " \(.to)")
' coverage.json > map.mmd
```

Mermaid gets hard to read beyond a few dozen states. For a larger app draw `pages` instead of `states`, or use a graph library with pan and zoom, such as [Cytoscape.js](https://js.cytoscape.org) with its dagre layout.

## HTML report

A static page with the screenshots and a box around every element shows where the untested ones are. [HTML Report](./html-report.md) lists what to show, how to build it, and has a script to start from.

## CSV

```bash
jq -r '
  ["page", "role", "name", "level", "uses"],
  (.elements[] | select(.skip == null) | [.page, .role, .name, .level, ([.hits[].count] | add // 0)])
  | @csv' coverage.json
```
