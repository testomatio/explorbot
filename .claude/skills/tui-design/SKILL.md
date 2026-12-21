---
name: tui-design
description: Rules for building or changing Explorbot's OpenTUI terminal UI (src/tui/) — screens, dialogs, fields, sidebar, setup/onboarding, keyboard and mouse handling, copy. Applies Jakob Nielsen's usability heuristics and Nielsen Norman Group writing guidelines to a terminal. Use before adding or editing any TUI component, dialog, prompt, panel, or on-screen text, and when reviewing TUI screenshots from the user.
user_invocable: true
---

# TUI design

The TUI is OpenTUI + React in `src/tui/`. It renders and forwards input; business logic lives in agents, commands and data modules (see CLAUDE.md). This skill is about how screens look, read and behave.

Read it fully before touching a screen. Then check the result live (see Verify).

## 1. Copy: no text walls

Users scan, they do not read (NN/g). Every line on screen must earn its place.

- One question or one purpose per screen. Put it first, in **bold**.
- At most one hint line under a field, dim. If you need two, the design is wrong.
- Front-load: the key word starts the line (`Secret 1 of 2`, not `Here you can enter the first of two secrets`).
- Cut explanations of how things work internally (file paths, storage, mechanisms) unless the user must act on them. One short fact is enough: `Stored in ~/.explorbot/.env · hidden in logs`.
- Examples go into the placeholder of the field, not into a paragraph.
- No sentences that repeat what the title, label or key hints already say.
- Plain words, no jargon the user did not type. Labels are nouns or short questions; buttons/keys are verbs (`continue`, `back`, `remember`).
- Before finishing, count lines of prose in each dialog. More than 3 lines of non-interactive text → cut.

## 2. Hierarchy: show what matters

- One accent per screen for the thing to do now. Secondary text is `theme.dim`, structure is `theme.muted`.
- Errors first, in `theme.error`, inside a left-bordered alert block — never buried at the bottom.
- Warnings only when the user is about to do something risky, in `theme.warning`, one line, starting with `!`.
- What happens next (next step, consequence of Enter) is highlighted (`theme.accent2`).
- Separate sections with spacing (`marginTop={1}`) or a titled box, never with more prose.
- The most important live information (running test, its outcomes, current operation) gets a border or background, and sits highest in the sidebar.

## 3. Fields

- Every input has a visible label above it (bold), the input in its own bordered box, an optional one-line hint below. Use the `Field` / `TextField` building blocks; do not hand-roll `<input>`.
- Placeholder = an example or the default, never the instructions.
- **A placeholder that is a usable default must be acceptable with Tab or →** (`<TextField suggestion />`). Users expect autocompletion: seeing a value and not being able to take it is a defect.
- Empty Enter must do something predictable and the screen must say what (`Leave empty if no login is needed`, `leave empty to keep it`).
- Secrets: ask for them in a separate step, one per screen, store them outside knowledge, mask them in logs. Never ask the user to paste a secret into free text that gets saved.
- Checkboxes render as `[x]` / `[ ]`, toggle by a key shown in the footer and by mouse click on the row. Do not bind the toggle to a key a field needs (Tab, arrows, Space).
- Keep focus on the active field. A click elsewhere must not steal typing (`useKeepFocus`).

## 4. Keyboard and mouse

- Footer lists keys as `key action · key action`; `Dialog` colours key names. Only list keys that work on this screen, most important first. Max ~5.
- Esc always means back/close: closes the innermost thing first (suggestions → panel → dialog → step), interrupts the agent only when nothing is open.
- Enter = primary action. Tab/→ = accept suggestion. Up/Down = move in lists or history.
- Global ctrl shortcuts must not collide with field editing; check `App.tsx` ctrlKeys before adding one.
- Anything listed (tests, artifacts, sites) is clickable and opens something non-blocking (panel) rather than a modal when the user is likely to keep working.

## 5. Jakob Nielsen's 10 heuristics, applied

1. **Visibility of system status** — show phase (READY/RUNNING/INPUT), the running operation with elapsed time, step progress (`✓ AI provider › 2 Site › 3 Sign-in`), test outcomes ticking live.
2. **Match the real world** — the user's words: site, sign-in, test, plan. Not internal class names.
3. **User control and freedom** — Esc goes back one step, never loses typed data silently, Ctrl+C stops the run, skip is always available.
4. **Consistency and standards** — same Field, same footer format, same icons (`✓ ✗ ○ ▶`) and colours everywhere. Reuse components; never a second copy of a view.
5. **Error prevention** — warn before saving secrets in plain text; disable Enter on required empty fields; defaults that are safe.
6. **Recognition rather than recall** — list recent sites, ready providers first, show what will be asked next, offer suggestions in the prompt.
7. **Flexibility and efficiency** — shortcuts for experts (Ctrl+P palette, Tab completion, history), mouse for everyone else.
8. **Aesthetic and minimalist design** — see section 1. Every extra line competes with the important one.
9. **Help users recover from errors** — say what failed in one line, what to do next, and return to the step that can fix it (e.g. rejected key → provider step with the error shown).
10. **Help and documentation** — F1 and the command palette; inline hints only where the task needs them.

## 6. OpenTUI pitfalls we already hit

- Text in JSX containing `${...}` must be a string literal: `{'${env.NAME}'}`. Bare JSX text turns `{...}` into an expression.
- Manual width arithmetic for truncation drifts (borders, padding, scrollbars). Prefer `wrapMode="none"` plus `truncate()` with a width derived from shared constants (`SIDEBAR_WIDTH`), and check live.
- OpenTUI `truncate` prop cuts the middle of a string; for names and scenarios cut the end instead.
- The `focused` prop is applied once; focus lost to a click is not restored without `useKeepFocus`.
- `<input>` has no password mode; do not promise masking on screen.
- Unparseable user input (an address without scheme) must not crash render — normalise it first (`siteUrlFromInput`), and never call `new URL()` on raw input in a component.
- Reading the render buffer (`getRealCharBytes`) can throw while a frame is being drawn; guard it.
- Libraries that freeze globals during async work (`just-bash` defense-in-depth) break React rendering; keep them off.

## Verify

1. Unit test the behaviour with `testRender` (`tests/unit/tui/`): what is on screen, key presses (`mockInput`), clicks (`mockMouse`), what gets submitted.
2. Run it live in tmux at a realistic size and read the captured screen:
   `tmux new-session -d -s ebtui -x 120 -y 34 'bun bin/explorbot-cli.ts start'` then `tmux send-keys` / `tmux capture-pane -p`.
3. For each screen ask: what is the one thing to do here, is it the most visible element, how many lines of prose are there, which keys work and are they shown, what does Esc do, what does empty Enter do.
4. TUI traces in `~/.explorbot/tui-traces/` record keys, logs and screen snapshots; read them when the user reports a broken session.
