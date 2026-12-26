# HTML Report

How to turn a [coverage file](./basics.md) into a page people can look through. The fields are described in [Rendering](./rendering.md#the-coverage-file).

An HTML report is worth building when people need to see *where* the untested elements are. For a number in a pull request, a [Markdown table](./rendering.md#markdown-table) is enough.

## What to show

In this order, because each view answers the question the previous one raises:

| View | Question | Data |
|------|----------|------|
| Summary | How much is left, and where? | `coverage`, then `pages` sorted by what is left to test, each with a bar |
| Page | What does it look like, and what was used? | The `states` of the page with [annotated screenshots](#annotated-screenshots) |
| Not tested | What should be tested next? | `elements` with the level `untested` and no `skip`, `unvisited` pages, `tests` with the result `not run` |
| Test | What did this test cover? | `elements` with a hit whose `test` is the id of the test |
| Map | How do the pages connect? | `states` and `transitions`, see [Exploration map](./rendering.md#exploration-map) |

The first three are enough for most teams.

## Recommendations

**The file**

- **Write one HTML file with a script.** No server, no build step, no framework needed. It opens from disk and from a CI artifact. Run the script again for every new coverage file.
- **Embed the data.** A page opened from disk cannot fetch `coverage.json`. Put the JSON into a script tag and escape `<`, or a page title that contains `</script>` ends the tag.
- **Keep screenshots as files.** Write the page next to `coverage.json` and use the `file` of each view as it is. Inline them as `data:` addresses only when the report has to be a single file, since that makes it a third larger and slow to open.
- **Insert names as text.** Element names, titles and addresses come from the tested app. Use `textContent`, `append` or the escaping of your framework, never `innerHTML`.

**The content**

- **List elements that have no box.** Hidden, scrolled away or covered elements are in the `elements` of a state but not in the `boxes` of its views. Without a list next to the screenshot nobody sees that they are untested.
- **Show every view of a state.** One screenshot often misses elements that another one has.
- **Say where a screenshot comes from.** A view can be borrowed from another run. Show its `session` and `takenAt`.
- **Give the shared layout its own place.** The numbers of the pages do not add up to the total, because elements found on most pages count only under `shared layout`.
- **Leave out skipped elements.** Those with a `skip` are not part of any percentage, and their level is usually `untested`. Show them greyed out or not at all.
- **List a planned test once.** A plan that several sessions share repeats its tests for each of them. A test is a gap only when no session ran its scenario.

**The behavior**

- **Draw a page when it is opened.** A report can have hundreds of screenshots. Loading all of them at once makes it slow.
- **Make pages linkable.** Put the page in the address, such as `#/issues`, so people can send each other a link.
- **Do not use ids in links or comparisons.** Element and state ids are different in every file. An element keeps its `page` and `key`, a state its `key` and `query`.
- **Use one set of colors for the levels everywhere,** and never color alone: dashed boxes and a written number help people who cannot tell the colors apart.

A report shows screenshots and addresses of your app. Publish it only where the app itself may be seen.

## Start from this script

It follows the recommendations above and covers the summary, the pages and the list of what is not tested. Save it as `coverage-html.mjs` and change what you need:

```js
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const file = process.argv[2];
const data = JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))).replaceAll('<', '\\u003c');

const styles = `
  :root { color-scheme: light dark; font: 15px/1.5 system-ui, sans-serif; }
  body { max-width: 1100px; margin: 2rem auto; padding: 0 1rem; }
  details { padding: 0.75rem 0; border-top: 1px solid #8884; }
  summary { cursor: pointer; }
  svg { display: block; max-width: 100%; height: auto; margin: 0.5rem 0; border: 1px solid #8884; }
  .bar { display: flex; gap: 2px; height: 10px; margin: 0.4rem 0; }
  .bar span, .key { background: var(--level); border-radius: 2px; }
  .key { display: inline-block; width: 10px; height: 10px; margin: 0 0.4rem 0 1rem; }
  .key:first-child { margin-left: 0; }
  rect { fill: transparent; stroke: var(--level); stroke-width: 2; vector-effect: non-scaling-stroke; }
  .tested { --level: #00b894; }
  .checked { --level: #257de0; }
  .explored { --level: #9c9c9c; stroke-dasharray: 2 3; }
  .untested { --level: #f47230; stroke-dasharray: 6 4; }
`;

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Coverage</title>
<style>${styles}</style>
<body><script>(${render})(${data})</script></body>
</html>`;

writeFileSync(join(dirname(file), 'index.html'), page);

function render(report) {
  const LEVELS = ['tested', 'checked', 'explored', 'untested'];
  const html = maker('http://www.w3.org/1999/xhtml');
  const svg = maker('http://www.w3.org/2000/svg');
  const elements = new Map(report.elements.map((element) => [element.id, element]));
  const label = ({ role, name }) => `${role} "${name}"`;
  const status = (element) => `${label(element)}: ${element.level}`;
  const left = ({ total, tested, checked }) => total - tested - checked;

  const counted = report.elements.filter((element) => !element.skip);
  const executed = new Set(report.tests.filter((test) => test.result !== 'not run').map((test) => test.scenario));
  const planned = new Set(report.tests.map((test) => test.scenario));
  document.body.append(
    html('h1', {}, `${report.coverage.percent}% covered, ${left(report.coverage)} of ${report.coverage.total} elements to go`),
    bar(report.coverage),
    html('p', {}, ...LEVELS.flatMap((level) => [html('span', { class: `key ${level}` }), `${report.coverage[level]} ${level}`])),
    html('h2', {}, 'Pages'),
    ...[...report.pages].sort((a, b) => left(b.coverage) - left(a.coverage)).map(pageSection),
    list('shared layout', counted.filter((element) => element.page === 'shared layout').map(status)),
    html('h2', {}, 'Not tested'),
    list('Elements', counted.filter((element) => element.level === 'untested').map((element) => `${element.page}: ${label(element)}`)),
    list('Pages never opened', report.unvisited.map((item) => `${item.id}, linked from ${item.from.join(', ')}`)),
    list('Planned tests never run', [...planned].filter((scenario) => !executed.has(scenario)))
  );
  addEventListener('hashchange', openLinkedPage);
  openLinkedPage();

  function openLinkedPage() {
    const section = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!section) return;
    if (!section.open) section.addEventListener('toggle', () => section.scrollIntoView(), { once: true });
    section.open = true;
    section.scrollIntoView();
  }

  function pageSection(item) {
    const summary = html('summary', {}, `${item.id}: ${item.coverage.percent}%, ${left(item.coverage)} to go`, bar(item.coverage));
    const section = html('details', { id: item.id }, summary);
    const states = report.states.filter((state) => state.page === item.id);
    section.addEventListener('toggle', () => section.append(...states.flatMap(stateSection)), { once: true });
    return section;
  }

  function stateSection(state) {
    const boxed = new Set(state.views.flatMap((view) => view.boxes.map((box) => box.element)));
    const hidden = counted.filter((element) => state.elements.includes(element.id) && !boxed.has(element.id));
    return [
      html('h3', {}, state.region || state.h1 || state.title || state.url),
      ...state.views.flatMap((view) => [screenshot(view), html('small', {}, source(view))]),
      list('Not on the screenshots', hidden.map(status)),
    ];
  }

  function screenshot({ file, size: [width, height], boxes }) {
    const picture = svg('svg', { viewBox: `0 0 ${width} ${height}`, width });
    if (file) picture.append(svg('image', { href: file, width, height }));
    const area = ({ box }) => box[2] * box[3];
    for (const { element: id, box } of [...boxes].sort((a, b) => area(b) - area(a))) {
      const element = elements.get(id);
      if (element.skip) continue;
      const [x, y, boxWidth, boxHeight] = box;
      const title = svg('title', {}, status(element));
      picture.append(svg('rect', { x, y, width: boxWidth, height: boxHeight, class: element.level }, title));
    }
    return picture;
  }

  function source({ file, session, takenAt }) {
    if (!file) return 'No screenshot, only the places of the elements';
    return `${session}, ${new Date(takenAt).toLocaleString()}`;
  }

  function bar(counts) {
    const used = LEVELS.filter((level) => counts[level]);
    const parts = used.map((level) => html('span', { class: level, style: `flex: ${counts[level]}` }));
    return html('div', { class: 'bar', role: 'img', 'aria-label': used.map((level) => `${counts[level]} ${level}`).join(', ') }, ...parts);
  }

  function list(title, items) {
    if (!items.length) return '';
    return html('details', {}, html('summary', {}, `${title} (${items.length})`), html('ul', {}, ...items.map((item) => html('li', {}, item))));
  }

  function maker(namespace) {
    return (name, attributes, ...children) => {
      const node = document.createElementNS(namespace, name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      node.append(...children);
      return node;
    };
  }
}
```

```bash
node coverage-html.mjs output/reports/coverage/coverage.json    # writes index.html next to it
```

## Annotated screenshots

Draw the boxes over the image, not into it: they stay sharp, clickable and easy to filter. The script does it with an SVG:

- The `size` of the view is the `viewBox`, so the coordinates fit as they are and scale with the page.
- `vector-effect: non-scaling-stroke` keeps the lines equally thick at any scale.
- Large boxes are drawn first, or a card that is a link hides the buttons inside it.
- A `<title>` in each box names the element and its level on hover.
- A view without a `file` still gets its boxes, on an empty background.

When you add a list of elements next to the screenshot, highlight the box when a row is selected and the row when a box is clicked.

## Charts

- **Coverage by page or by role:** one horizontal stacked bar per row, with the levels in the order `tested`, `checked`, `explored`, `untested`. A few lines of CSS are enough.
- **How often elements are used:** a sorted bar list of the summed `hits[].count`.

Avoid a pie chart of the totals. It hides which page needs work.

## Filter by session

The `level` on an element covers the whole file. To show one session, take only its `hits` and work the level out again with the first rule that matches:

1. A hit with a `test` and an `action` other than `check`: `tested`
2. A hit with a `test`: `checked`
3. Any hit: `explored`
4. No hits: `untested`

Count only elements that this session saw: those with its name in the `sessions` of one of their `pages`. Or skip the filter and build a report from `npx explorbot coverage generate <session>`.

## Let a coding agent build it

Run the agent in the folder with `coverage.json` and point it at this guide:

> Read https://github.com/testomatio/explorbot/blob/main/docs/coverage/html-report.md and write a script that turns coverage.json into a single static HTML page. Start from the script in the guide and follow its recommendations. Add a view for each test that lists the elements it used, and a filter by session.

Keep the script it writes, not only the page, so the next report costs no AI calls.

## Check the result

- Open the page from disk, not only from a dev server. That is where a missing file or data that was not embedded shows.
- Compare the total and the numbers of one page with what `coverage generate` prints.
- Delete the `screenshots/` folder from a copy. The page should still show the boxes.
- Open a link to a page in a new tab. It should show that page.
