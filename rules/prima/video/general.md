# Editing a styled Prima video

The first `prima video --style` already gives a finished video. Edit it only where the result can be clearer, then run the same command again.

## Files

- `storyboard.json`: recordings, captions, page addresses, logged events and check results. Rewritten on every run, so never edit it. Change its content with the options of `prima video`: `--only`, `--steps`, `--caption`, `--speed`, `--step-time`, `--hold`, `--overlay`, `--keep-loading`, `--transition`, `--zoom`, `--focus`, `--title`, `--subtitle`, `--end`, `--evidence`
- `design.json`: colors, fonts, labels, and the order and length of scenes. Yours to edit
- `scenes/*.svg`: one template per scene, and `background.svg` under all of them. Yours to edit, and you may add more: a scene shows once `design.json` lists it
- `media/`: fonts and images. An SVG may use a font only if its file is here
- Delete `design.json` or `scenes/` to get the original back on the next run

## The recording in the frame

The `flow` scene shows a recording over the whole frame, and its caption lies on a dark plate over the bottom edge. Two settings in `design.json` under `theme` adjust that without touching the scene:

- `crop`: which edge of a recording taller than 16:9 is cut so that it fills the width, by command number: `{ "0001": "top", "0002": "bottom" }`. A recording not named here is shown whole, with empty margins when it is not 16:9. Cut only an edge where nothing of the story happens; when both edges matter, record again in a 16:9 window
- `raised_captions`: captions moved to the top edge, as `<command>.<caption index>`: `["0001.2"]`. A caption already moves up by itself when the element its step clicks or fills is under the plate; name one here when what the step shows is under it
- `focus`: `dim`, how dark a focused step makes all around its element (0 to 1), and `padding`, the room left around the element in pixels

The recording already shows each click: Prima's pointer moves to the element and presses it. Draw no rings, ripples, cursors or other click marks in a scene. To make a moment stand out, use `--zoom` or `--focus`, and frame an area with `--zoom <place>=@x,y,width,height` when the step shows more than its element; never place a camera by step numbers in a template, which breaks as soon as the cuts change.

The cover and the end card have colors of their own under `theme.cover`: `paper` the background, `light` and `deep` the two glows over it, `ink` the title, `muted` the lines under it, `frame` the edge of the rounded screen of the app.

## Facts

- Show only what was recorded. Never invent a step, a number, a request or a result
- A check keeps the status it was given. Failed, contradicted and not verified stay visible as such; never restyle them to look passed, and never remove one to make the result look better
- Captions say what happens on screen at that moment, in the language of the user
- Write labels in `design.json` in the same language as the captions

## Scenes in design.json

- `template`: file name in `scenes/` without `.svg`
- `each`: `clips` repeats the scene for every recording, `checks` for every `page` check results, `end` shows it once when `--end` gave lines and leaves it out otherwise; leave it out for a scene shown once
- `seconds`: length of the scene. A `clips` scene adds the length of its recording, a `checks` scene adds `seconds_per_item` for each result

## Template language

Templates are SVG with Jinja syntax, drawn again for every frame on a 1920x1080 canvas, the size of the video, at 30 frames a second, the rate Prima records at. Each file has one `<g>` at its root. CSS and `<style>`, scripts and SMIL animation do not work: motion comes from computing attributes from `t`.

Every scene has:

- `t`, `seconds`: time since the scene began and its length
- `title`, `subtitle`, `end` (the lines of `--end`), `theme`
- `scene.index`, `scene.total`, `scene.previous`, `scene.next`: place in the video and the names of its neighbours, empty at the ends
- `checks`: `number`, `text`, `status` (`passed`, `failed`, `contradiction`, `unverified`), `evidence`; on a `checks` scene only those of this page
- `passed`, `total`: counts over all checks; `page.index`, `page.total`

A scene without a recording of its own, such as the cover, check results or the end card, has `<image href="clip" … />` too: the first frame of the video when it comes before the recordings, the last one when it comes after them, with `clip.width` and `clip.height`. Draw it in the place where the recording next to it is shown, so the two meet without a jump.

A `clips` scene also has:

- `<image href="clip" x y width height />`: the recording at this moment. Give it whole-pixel `x`, `y` and `width` (`|round`), so its frames are copied and not resampled
- `<image href="previous" x y width height />`: the last frame shown before a cut, while `transition` lasts; nothing afterwards
- `clip.width`, `clip.height`, `clip.number`: the size is the recording's own, larger than the frame when the browser was started with `--scale`
- `segment.index`, `segment.total`, `segment.t`, `segment.seconds`, `segment.hold` (how much of `segment.seconds` the last frame is held), `segment.url`, `segment.events` (`source`, `error`, `text`): the step being shown, with the time since it began and its length on screen
- `segment.target`: the element the step clicked or filled, or the area `--zoom` gave it, as `x`, `y`, `width`, `height` in fractions of the recording; nothing for a step that only checked or waited. `segment.area` is true when it is such an area
- `segment.element`: the element the step acted on when `segment.target` is an area, or nothing
- `segment.acted`: seconds into the segment, on screen, when the step's action was done, 0 when it was done before the segment began, and the whole segment when it is done after. Move the camera onto an area that leaves out `segment.element` only from then, so the action itself stays in view; an area around the element can be approached while the step acts
- `segment.zoom` (how many times larger, 0 for none) and `segment.focus`: what `--zoom` and `--focus` asked for this step. `segment.before` and `segment.after` hold `zoom`, `focus`, `target`, `area`, `element`, `acted`, `seconds` and `caption` of the steps around it, so a camera can stay on and move between zoomed steps instead of going back each time
- `transition.kind` (`fade`, `slide`, `zoom`, or empty where nothing is cut or nothing came before), `transition.seconds`, `transition.t`: how this step takes over from the footage before it
- `caption.text`, `caption.t`, `caption.left` (seconds since it appeared and until it goes), `caption.index`, `caption.total`

Functions:

- `ease(t, start, end, from, to)`, `ease_in(…)`, `ease_in_out(…)`: a value moving between two others over a span of time
- `spring(t, start, from, to)`: the same, settling like a spring
- `zoom(view, target, level)`: where to draw a recording placed at `view` (`x`, `y`, `width`, `height`) so that it shows `target` `level` times larger. The target comes to the middle as far as the recording still fills its place, and a target too large for the level gets less
- `fit(clip)`: where a recording fills the frame, as `x`, `y`, `width`, `height`: whole and centred, or cut at the edge `theme.crop` names. Place every picture of a recording with it, so scenes meet without a jump
- `mix(from, to, amount)`: the rectangle `amount` (0 to 1) of the way between two others, to move a camera or a highlight
- `contains(area, inner)`: whether the middle of `inner` lies within `area`; false when either is missing
- `text_width(text, style)` and `wrap(text, width, style, lines)`: measure text and break it into lines. SVG does not wrap text by itself, so pass every text of unknown length through `wrap`. `style` is an object with `font`, `size` and `weight`

## Motion that never stops

Prima cuts each wait inside a recording down to a beat, so the picture keeps moving. Keep the scenes you draw moving too: a scene that stands still for more than about a second reads as a frozen video. Let a card drift a few pixels over its length and let the camera come closer slowly while a result is held, as the built-in scenes do.

## Render time

Each element is painted again for every frame, so the time a render takes grows with the area painted, not with the number of elements. Large translucent shapes cost the most: paint a shadow or a glow only where it shows, around the shape it belongs to and not under it, and avoid stacking several full-size layers. Run `render` on a short range, such as `render 5s..8s`, to compare the time of a change.

## Checking

1. After an edit look at the `strip` contact sheet, then at single `frame` pictures where something moves or a text is long
2. Check every frame for text that is cut, overlaps or is too small, and for a caption that does not match the screen
3. Run `inspect`; fix what it reports
4. Run `prima video` again with the same options and tell the user the path of the video
