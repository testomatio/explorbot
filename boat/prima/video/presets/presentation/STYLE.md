# Presentation

A video shown to people who did not take part in the work: a demo, a release review, a report that something is fixed. A viewer should follow it once, without sound and without pausing.

## Story

1. Cover: the result in one sentence, what is now true for the user, with one short line under it (`--subtitle`). Not the name of a ticket or a command. The first screen of the app rises under it and grows into the recording
2. The flow: every step that proves it, in order, and nothing else
3. Evidence: what was checked and how it ended
4. End card, when `--end` gives it lines: the product, one line that sums up what was shown, where to find it

Aim for 20 to 60 seconds. Leave out a step that adds nothing to the story instead of speeding up everything.

## Captions

- One short phrase for each step, up to about 40 characters and on one line: the action or its result, no full stop
- Say what the user does or sees. No selectors, code, function names or test vocabulary
- Caption a step where something changes; steps that only lead there can share the caption before them
- Long enough on screen to read twice: about 2 seconds. Use `--hold` of 1.5 to 3 seconds on the last step, so its result can be taken in

## Picture

- The recording is the subject. During the steps it fills the whole frame, edge to edge: no window around it, no margins, no step numbers
- Only the caption lies over it, on a dark plate centered at the bottom. It never covers the part of the page the step is about
- Record in a 1920x1080 window, the size of the video, with the browser started at `--scale 1.5`: nothing is cut, no margins are left, and the page has pixels to spare, so it stays sharp when the camera moves in
- The cover and the end card stand on the strong colors of `theme.cover` in `preset.json`, with the screen of the app in rounded corners; the results have one quiet background and one accent color. Red, amber and green mean failed, not verified and passed, and nothing else
- Two fonts: one for words, a monospaced one for requests and logs
- Text at least 28px, captions at least 32px; requests and logs may go down to 22px
- Keep 40px free between text and the edges

## Motion

- Things enter in 0.2 to 0.6 seconds, slowing down, and leave faster than they came. A caption fades in, in its place, and the next one replaces it; it fades out only where no caption follows
- Items of a list follow each other by about 0.1 seconds
- Move one thing at a time. Nothing loops, blinks or spins, and the recording itself is never tilted, nor scaled except by the camera of `--zoom`
- The title is readable from the very first frame, because players and chats use that frame as the cover
- The last scene stays on screen instead of fading out
- Nothing stands still for more than about a second: waits in the recording are cut to a beat, cards drift slowly, and the camera moves in slowly on a held result

## Camera and transitions

- `--zoom` and `--focus` are for the moments the story turns on: the field where the key value is typed, the control that changes the result, a detail too small to read at full size. Most steps need neither. A video where every step zooms tells nothing apart
- Zoom when the element is small or the change happens in a small part of the page; focus when the page around it is busy and the eye needs a pointer. Use one of them on a step, not both
- Keep the default zoom of 1.5, or less for a larger element: past the `--scale` the browser was started with the recording turns blurry, and more hides where on the page the step is
- Neighbouring zoomed steps keep the camera close and move it from one element to the next. Zoom a run of steps when they happen in one small area
- Leave transitions to the default quick dissolve. Use `--transition` where the story moves on: `fade` between parts, `slide` to move to the next page or task, `zoom` into a detail; one kind for the same kind of change throughout. `cut` jumps without a transition
- Never put a transition between steps that follow each other without a cut

## Requests and logs

- Show them with `--overlay` only when they are part of the story: a request that is now sent once, an error that is gone or that is the defect
- Prefer `network-errors` and `console-errors`. Use `network` when the request itself is the point, and only on the steps where it is
- An error is marked by color and stays readable for the whole step

## Check results

- Group results so that a screen holds up to four; a longer list gets more screens
- Write the count as passed out of all, with the ones that did not pass included
- A result that did not pass names its status in words, not by color alone
