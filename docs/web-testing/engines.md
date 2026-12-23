# Browser engines

A browser engine is where Explorbot gets its Playwright browser from. The default engine, `playwright`, launches Chromium through the Playwright helper, exactly as before. The `moli` and `lightpanda` engines start a browser server of their own — [Moli](https://github.com/lexmount/moli) or [Lightpanda](https://github.com/lightpanda-io/browser) — and connect to it over the Chrome DevTools Protocol, so the same agents, snapshots and tools drive a much lighter browser.

Everything above the engine is unchanged: the Playwright helper stays the only CodeceptJS helper, pages are read through ARIA snapshots with refs, and actions go through the same locators. Each engine declares a set of capabilities (screenshots, coordinate clicks, screencast, tracing, request routing, init scripts, storage state, popups, iframes, new contexts). Explorbot switches off what an engine cannot do and tells you once in the log; on Moli every capability is on.

## Choosing an engine

```bash
npx explorbot explore /login --engine moli
npx explorbot explore /login --engine lightpanda
EXPLORBOT_ENGINE=moli npx explorbot explore /login
```

Or in the config file:

```javascript
export default {
  defaultEngine: 'moli', // or set per run with --engine / EXPLORBOT_ENGINE
  engine: {
    moli: {
      // endpoint: 'http://127.0.0.1:9222', // attach to a running server; omit to start one
      // binary: 'moli', // or the MOLI_PATH environment variable
      // args: ['--realtime'],
    },
  },
  // ...
};
```

Precedence is flag, then `EXPLORBOT_ENGINE`, then the config file, then `playwright`. The `playwright` section keeps configuring the helper regardless of the engine. Both engines drive Chromium only: combined with `playwright.browser: 'firefox'` or `'webkit'` it stops with an error.

## Installing an engine

Download the Moli binary for Linux, macOS or Windows from the [Moli releases](https://github.com/lexmount/moli/releases) and put it on your `PATH` as `moli`, or point `MOLI_PATH` (or `engine.moli.binary`) at it; Explorbot was verified with Moli 1.1.32. Lightpanda (Linux and macOS only) comes from the [Lightpanda releases](https://github.com/lightpanda-io/browser/releases) the same way, as `lightpanda` or `LIGHTPANDA_PATH`; verified with 1.0.9. On Linux and macOS both need Bun 1.4 or newer: the HTTP client of older Bun releases never completes the DevTools websocket handshake, and the run hangs on connecting.

## Start or attach

Without an endpoint, Explorbot starts `moli serve --realtime --host 127.0.0.1 --port <free port>` for the run, streams its stderr into the debug log, and stops it when the session ends. A browser restart reconnects to the same server; if the server died, a new one is started.

With `--engine-endpoint <url>` (or the engine's `endpoint`), Explorbot attaches to a server you started yourself and leaves it running:

```bash
moli serve --realtime --host 127.0.0.1 --port 9222 &
npx explorbot explore /login --engine moli --engine-endpoint http://127.0.0.1:9222
```

Nothing answers at that endpoint: the run stops with an error rather than silently launching Chromium.

Start Moli with `--realtime`, not `--lazy`. With `--lazy` Moli keeps the layout of the last screenshot, so after a click the visible text of changed elements reads as empty and a menu opened on hover counts as hidden: `I.see` fails on text that is on the page.

## Capabilities

Probed on Moli 1.1.35 with `--realtime` (the `bunx bunosh engine:probe` checklist below):

| Capability | Playwright (Chromium) | Moli |
|---|---|---|
| Screenshots (viewport and full page) | ✅ | ✅ |
| Coordinate clicks | ✅ | ✅ |
| Screencast | ✅ | ✅ |
| Tracing | ✅ | ✅ |
| Request routing (`--base-url` query pinning) | ✅ | ✅ |
| Init scripts (resize guard) | ✅ | ✅ |
| Storage state (`--session`) | ✅ | ✅ |
| Popups (new tabs) | ✅ | ✅ |
| Iframes | ✅ | ✅ |
| New browser contexts | ✅ | ✅ |

An engine without a capability degrades instead of failing: no screenshots or coordinate clicks turns the vision tools off for the run, no screencast or tracing skips the recording, no storage state ignores `--session`, no request routing drops the base query from page loads, no new contexts adopts the server's default context and page.

## Probing an engine

`bunx bunosh engine:probe` runs the checklist a new engine has to pass against the local fixture app: connecting, navigation, `page.evaluate`, ARIA snapshots with refs, ref clicks, text and visibility after a page change, lifecycle and network events, and every capability above. It prints a table, writes `output/engine-probe-<engine>.md`, and exits non-zero when a required probe fails.

```bash
bunx bunosh engine:probe --engine playwright
bunx bunosh engine:probe --engine moli
bunx bunosh engine:probe --engine moli --endpoint http://127.0.0.1:9222
bunx bunosh engine:probe --engine moli --args "--realtime --resource"
```

## What to expect

Same commands, plans, reports and tools as on Chromium. On one site with the same models (saucedemo.com, three tests, Moli on `--lazy`), Moli finished the tests in 1m 6s against 1m 39s on Chromium and spent 28% fewer tokens; the browser itself starts in about 220 ms instead of 650 ms.

## Prima

`prima browser start <url> --engine moli` opens the page in Moli instead of Chromium. The Moli server keeps running between commands, so every later prima command finds the same page without the flag, and `prima browser stop` closes it. `PRIMA_CLI_ENGINE=moli` or `defaultEngine: 'moli'` makes it the default.

Prima starts Moli with `--resource` and a 40 ms screencast interval on top of `engine.moli.args`, so screenshots show images and icon fonts and videos are smooth. It keeps a profile per directory, separate from the Chromium one, so sign in once in each.

Chromium opens instead, and `browser start` says why, when Moli is not installed, does not start, does not load the page within 30 seconds or cannot read it within 10. The choice is made once, at `browser start`, and a very large page can pass that check and still be slow afterwards: if a page turns out too heavy for Moli, run `prima browser stop` and start again without `--engine`. Lightpanda is not available in Prima, because it drops the open page when a command disconnects.

## Lightpanda

`--engine lightpanda` drives [Lightpanda](https://github.com/lightpanda-io/browser) the same way, through the DevTools Protocol. Put the `lightpanda` binary on your `PATH` or set `LIGHTPANDA_PATH`; Explorbot was verified with 1.0.9, which needs a fresh browser context — Explorbot creates one, so nothing to configure. It is the fastest engine of the three and the lightest, and it has no rendering at all:

| Capability | Lightpanda |
|---|---|
| Navigation, ARIA snapshots with refs, ref clicks, events | ✅ |
| Init scripts, request routing, cookies, viewport, tracing | ✅ |
| Screenshots, coordinate clicks | off: a screenshot is unstyled HTML, so the vision tools are disabled for the run |
| Screencast, storage state (`--session`), iframes, popups | off |

Runs are therefore judged on the DOM and the accessibility tree only. Linux and macOS only.

## Limitations

- **No browser window.** Moli and Lightpanda are headless only: `--show` and `playwright.show: true` have no effect.
- **Moli rendering is not pixel-perfect.** Screenshots are painted on demand by a software renderer: basic Canvas 2D drawing is supported, while complex Canvas content, WebGL and media playback may differ from Chrome. The vision tools work, but on pages that rely on those the picture is not pixel-identical. Lightpanda has no rendering at all: see below.
- **Large pages are slow on Moli.** On pages with thousands of elements Moli uses several times the CPU of Chromium, and reading the page can take tens of seconds. Small and medium application pages are not affected.
- **`explorbot browser start`** (the persistent Chromium server) is Chromium-only; it is not used when another engine is selected.
