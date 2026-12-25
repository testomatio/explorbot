# WebSocket Stream

`--ws <url>` (or `EXPLORBOT_WS_URL`) streams a run to your own UI. Explorbot dials **out** — your side is the server — so the same flag covers a child process you spawned and a CI bot connecting from elsewhere.

```bash
npx explorbot explore /dashboard --ws ws://127.0.0.1:8787
```

Every message is JSON with a `type` and a `ts`, plus whatever that type carries. Nothing is validated on either side: render the types you know, ignore the rest, and expect new ones.

## What a run sends

| Type | What it is |
|---|---|
| `hello` | the run itself: command, working directory, pid |
| `state` | the page under test: url, path, title, heading |
| `test` | a test starting or finishing, with its status, result and plan |
| `plan` | the current plan and the status of every test in it |
| `screenshot` | the screenshot file just written, and the `area` of the page it shows; without one it shows the whole page |
| `action` | the steps an action ran, with the page's console messages and requests |
| `request` | an API call Explorbot made itself: method, path, status, timing |
| `check` | a check of an API response, and whether it passed |
| `research` | the researcher's map of a page: markdown and its file |
| `report` | the analyst's end-of-session report: markdown and its file |
| `docs` | the doc collector's spec index: markdown and its file |
| `activity` | what the run is doing this second |
| `log` | a log line and its level |
| `ask` | a question for a human, carrying an `askId` |
| `result` | the run exited, with its code |

Each type carries the latest truth, so keep the last frame per type — that is what the terminal itself shows.

## Drawing the run

With `--ws` on, a UI gets what it needs to show the page as it is tested:

- A `screenshot` frame of the visible page follows every `action`. Its `image` is the picture itself, a base64 JPEG, so a UI on another machine can show it. Its `path` is always the same `live.jpg`, overwritten each time. Its `area` holds the page's `url`, the scroll position `x`, `y`, and the `width` and `height` shown.
- Each step of an `action` that touched an element has a `target`: the page's `url`, the point `x`, `y` and the element's box `left`, `top`, `width`, `height`, all in page coordinates.

An action's `target` belongs on the picture before it, and the picture after it shows what came of it. Subtract `area.x` and `area.y` to place the point on the picture.

## What you can send back

| Type | What it does |
|---|---|
| `answer` | answers an `ask`: same `askId`, plus `value` — or `null` to skip the question |
| `interrupt` | stops the current step; the run then asks what to do instead |

A run with nobody to answer never asks in the first place, so connecting a listener that answers is what makes a headless run interactive.

## Delivery

Frames queue while disconnected — the last 1000 — and the connection retries on its own, so treat it as a live feed rather than a history. On exit the queue is flushed after `result`.

## Adding a frame

Frames are logged, not published:

```ts
tag('data').log('coverage', { visited: 12, total: 30 });
```

That reaches listeners as a `coverage` frame. A `data` entry never goes to the console, the log file, or the TUI.
