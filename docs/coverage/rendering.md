# Rendering Coverage

`coverage generate` and `coverage merge` write data, not a page. This guide describes the [coverage file](./basics.md) and the recommended ways to show it.

## Choose an output

| You need | Recommended |
|----------|-------------|
| A summary in a pull request or CI job | [Markdown table](#markdown-table) and [Mermaid map](#exploration-map), both made with `jq` |
| A page to look through | [A static HTML page](#static-page) with annotated screenshots |
| Numbers in a spreadsheet or dashboard | [CSV](#csv) |

Start with the Markdown summary. Build a page when people need to see *where* the untested elements are.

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

## Static page

Build one HTML file that opens from disk or from a CI artifact, with no server:

1. **Embed the data.** A page opened from disk cannot fetch `coverage.json`, so write the JSON into a script tag. Escape `<`, or a page title containing `</script>` ends the tag: `JSON.stringify(report).replaceAll('<', '\\u003c')`.
2. **Keep screenshots as files.** Put the page next to `coverage.json` and use `file` as it is.
3. **Insert names as text.** Element names, titles and addresses come from the tested app. Use `textContent` or your framework's normal escaping, never `innerHTML`.

Useful views, most important first: the totals with a bar per page, each page with its annotated screenshots, the list of what is not tested (`untested` elements without `skip`, `unvisited` pages and `not run` tests), and the map.

### Annotated screenshots

Draw the boxes over the image instead of into it. They stay sharp, clickable and easy to filter. An SVG with the `size` of the view as its `viewBox` takes the coordinates as they are and scales with the page:

```js
const SVG = 'http://www.w3.org/2000/svg';

function node(name, attributes, ...children) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}

function annotatedScreenshot(report, view) {
  const [width, height] = view.size;
  const svg = node('svg', { viewBox: `0 0 ${width} ${height}` });
  if (view.file) svg.append(node('image', { href: view.file, width, height }));

  for (const { element: id, box } of view.boxes) {
    const { role, name, level } = report.elements.find((element) => element.id === id);
    const [x, y, boxWidth, boxHeight] = box;
    const title = node('title', {}, `${role} "${name}": ${level}`);
    svg.append(node('rect', { x, y, width: boxWidth, height: boxHeight, class: level }, title));
  }
  return svg;
}
```

```css
rect { fill: transparent; stroke-width: 2; }
rect.tested { stroke: #00b894; }
rect.checked { stroke: #257de0; }
rect.explored { stroke: #9c9c9c; stroke-dasharray: 2 3; }
rect.untested { stroke: #f47230; stroke-dasharray: 6 4; }
```

The dash patterns matter: they help people who cannot tell the colors apart. Use the same four colors in every chart.

### Charts

- **Coverage by page or by role:** one horizontal stacked bar per row, with the levels in the order `tested`, `checked`, `explored`, `untested`. A few lines of CSS are enough.
- **How often elements are used:** a sorted bar list of the summed `hits[].count`.

Avoid a pie chart of the totals. It hides which page needs work.

### Filter by session

The `level` on an element covers the whole file. To show one session, take only its `hits` and work the level out again with the first rule that matches:

1. A hit with a `test` and an `action` other than `check`: `tested`
2. A hit with a `test`: `checked`
3. Any hit: `explored`
4. No hits: `untested`

Count only elements that this session saw: those with its name in the `sessions` of one of their `pages`.

### Let a coding agent build it

The format is regular enough for a coding agent to write the page. Run the agent in the folder with `coverage.json` and point it at this guide:

> Read https://github.com/testomatio/explorbot/blob/main/docs/coverage/rendering.md and write a script that turns coverage.json into a single static HTML page. Show totals, a page list sorted by what is left to test, annotated screenshots for every state, and a list of untested elements. Follow the rules in "Static page".

Keep the script it writes, not only the page, so the next report costs no AI calls.

## CSV

```bash
jq -r '
  ["page", "role", "name", "level", "uses"],
  (.elements[] | select(.skip == null) | [.page, .role, .name, .level, ([.hits[].count] | add // 0)])
  | @csv' coverage.json
```
