# Editing a styled Prima video

The first `prima video --style` already gives a finished video. Edit it only where the result can be clearer, then run the same command again.

## Files

- `storyboard.json`: recordings, captions, logged events, check results and the times of the scenes. Rewritten on every run, so never edit it. Change its content with the options of `prima video`: `--only`, `--steps`, `--caption`, `--speed`, `--step-time`, `--hold`, `--overlay`, `--keep-loading`, `--transition`, `--zoom`, `--focus`, `--title`, `--subtitle`, `--end`, `--evidence`
- `preset.json`: sizes, times, colors, labels, and the order and length of scenes. Each group says in `why` what its numbers are for: read it before changing them. Yours to edit
- `style.css`: how everything looks and moves. Yours to edit
- `scenes/*.js`: the markup of each scene. Yours to edit, and you may add more: a scene shows once `preset.json` lists it
- `media/`: fonts and images. Use only files from here; the video is drawn without the network
- Delete a file or folder to get the original back on the next run
- `sheet.jpg`: pictures from the whole video in reading order, renewed on every run

## Facts

- Show only what was recorded. Never invent a step, a number, a request or a result
- A check keeps the status it was given. Failed, contradicted and not verified stay visible as such; never restyle them to look passed, and never remove one to make the result look better
- Captions say what happens on screen at that moment, in the language of the user
- Write `labels` in `preset.json` in the same language as the captions

## The recording

The scene named `recording` is built in: it shows a recording under the camera, with its captions, logs, transitions and focus. It has no file in `scenes/`. Its look is in `style.css` (`.caption`, `.focus`, `.events`, `.event`) and its numbers in `preset.json` (`camera`, `focus`, `transitions`, `recording`):

- `recording.crop`: which edge of a recording taller than the canvas is cut so that it fills the width, by command number: `{ "0001": "top", "0002": "bottom" }`. A recording not named here is shown whole, with empty margins when it has another shape. Cut only an edge where nothing of the story happens; when both edges matter, record again in a window of the canvas size
- `recording.raisedCaptions`: captions moved to the top edge, as `<command>.<caption index>`: `["0001.2"]`. A caption already moves up by itself when the element its step clicks or fills is under it; name one here when what the step shows is under it

The recording already shows each click: Prima's pointer moves to the element and presses it. Draw no rings, ripples, cursors or other click marks. To make a moment stand out, use `--zoom` or `--focus`, and frame an area with `--zoom <place>=@x,y,width,height` when the step shows more than its element.

## Scenes in preset.json

- `scene`: `recording`, or the name of a file in `scenes/` without `.js`
- `seconds`: length of the scene. A `clips` scene adds the length of its recording, a `checks` scene adds `secondsPerItem` for each result
- `each`: `clips` repeats the scene for every recording, `checks` for every `perPage` check results; leave it out for a scene shown once
- `when`: a list of `storyboard.json`, such as `end`: the scene is left out while that list is empty

## Writing a scene

A scene file exports one function that gets its data and returns markup. It runs once, when the scene begins:

```js
export default ({ html, title, screen }) => html`<h1>${title}</h1>${screen}`;
```

- `html`: the tag for all markup. It escapes every value, joins lists and leaves out what is `false` or missing. Never put markup together from plain strings
- `title`, `subtitle`, `end` (the lines of `--end`), `labels`
- `checks`: `number`, `text`, `status` (`passed`, `failed`, `contradiction`, `unverified`), `evidence`; on a `checks` scene only those of this page, which `page` counts from 0
- `passed`, `total`: counts over all checks
- `screen`: a picture of the app, the first one of the video before the recordings and the last one after them. It is an element with the class `screen` that stands exactly where the recording is drawn. Move it with `transform` alone, and bring it back to its place where it meets the recording, so the two meet without a jump

The scene is a `<section>` with its name as a class, on a canvas of the size in `preset.json`. In CSS it has:

- `--seconds`: length of the scene, to time what leaves at its end: `calc(var(--seconds) * 1s - 0.5s)`
- every value of `theme` as a variable: `cover.paper` is `var(--cover-paper)`
- `data-previous` and `data-next`: names of the scenes around it, empty at the ends

## Motion

Every frame is drawn on its own, in any order, by setting CSS animations to a time. So:

- Move things with CSS `animation` and `@keyframes` only. Transitions, timers, `requestAnimationFrame`, `Date` and random numbers give frames that do not fit together
- Give an animation that brings something in `animation-fill-mode: both`, and one that takes it away again `forwards`, or it covers the first one from the start
- Prefer `transform` and `opacity`

Prima cuts each wait inside a recording down to a beat, so the picture keeps moving. Keep the scenes you draw moving too: a scene that stands still for more than about a second reads as a frozen video.

## Checking

1. After an edit draw single moments with `--frames 4s,50%` added to the same `prima video` command. It takes seconds and writes pictures into `frames/`; the command prints when each scene begins and ends
2. Check them for text that is cut, overlaps or is too small, and for a caption that does not match the screen
3. Run the command again without `--frames`, look at `sheet.jpg` and tell the user the path of the video
