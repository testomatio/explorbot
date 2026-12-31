import { cameraMoves, clamp, ease, fit, mix, viewAt } from './camera.js';
import { html } from './html.js';

/** One recording: its frames under the camera, the frame before a cut while a transition lasts, the shade around a focused element, logs and captions */
export class Recording {
  constructor(clip, index, preset, before) {
    this.clip = clip;
    this.index = index;
    this.preset = preset;
    this.before = before;
    this.base = fit(clip, preset.canvas, preset.recording.crop[clip.number]);
    this.moves = cameraMoves(clip.segments, this.base, preset.camera);
    this.captions = captionsOf(clip);
  }

  get seconds() {
    const last = this.clip.segments.at(-1);
    return last.at + last.seconds;
  }

  mount(root) {
    root.innerHTML = html`<img class="footage" /><img class="footage" hidden /><div class="focus" hidden></div><div class="layer"></div><div class="layer"></div>`.text;
    [this.footage, this.previous, this.focus, this.events, this.caption] = root.children;
    this.shownSegment = null;
    this.shownCaption = null;
    for (const caption of this.captions) {
      caption.raised = false;
      this.caption.innerHTML = this.captionMarkup(caption);
      caption.raised = this.preset.recording.raisedCaptions.includes(`${this.clip.number}.${caption.index}`) || this.covers(this.caption.firstElementChild, caption);
    }
    this.caption.innerHTML = '';
  }

  /** Draws the recording at a time and gives the promises of the pictures it waits for */
  draw(time) {
    const segment = this.clip.segments.findLast((candidate) => candidate.at <= time) || this.clip.segments[0];
    const view = viewAt(this.moves, this.base, time);
    const pictures = [show(this.footage, this.frame(segment, time - segment.at), view)];
    this.drawTransition(segment, time - segment.at, view, pictures);
    this.drawFocus(segment, time - segment.at, view);

    if (this.shownSegment !== segment) {
      this.shownSegment = segment;
      this.events.innerHTML = '';
      if (segment.events.length) this.events.innerHTML = html`<div class="events">${segment.events.map((event, index) => html`<p class="event ${event.error && 'error'}" style="--index: ${index}">${event.text}</p>`)}</div>`.text;
    }
    setClock(this.events, time - segment.at);

    const caption = this.captions.find((candidate) => time >= candidate.at && time < candidate.at + candidate.seconds);
    if (this.shownCaption !== caption) {
      this.shownCaption = caption;
      this.caption.innerHTML = '';
      if (caption) this.caption.innerHTML = this.captionMarkup(caption);
    }
    if (caption) setClock(this.caption, time - caption.at);
    return pictures;
  }

  frame(segment, time) {
    const { fps } = this.preset.frames;
    const number = clamp(Math.floor(time * segment.speed * fps + 0.01) + 1, 1, segment.frames);
    return `frames/${this.index}/${segment.folder}/${String(number).padStart(5, '0')}.jpg`;
  }

  drawTransition(segment, time, view, pictures) {
    const { kind, seconds } = segment.transition;
    const position = this.clip.segments.indexOf(segment);
    let from = this;
    let left = this.clip.segments[position - 1];
    if (!position) {
      from = this.before;
      left = from?.clip.segments.at(-1);
    }
    const moving = Boolean(left && segment.cut && time < seconds);
    this.previous.hidden = !moving;
    if (!moving) return;

    const part = ease(time / seconds);
    let picture = view;
    if (from !== this) picture = viewAt(from.moves, from.base, from.seconds);
    if (kind === 'slide') {
      this.footage.style.translate = `${this.preset.canvas.width * (1 - part)}px`;
      picture = { ...picture, x: picture.x - this.preset.canvas.width * part };
    }
    if (kind === 'zoom') {
      const grown = 0.3 * part;
      picture = { x: picture.x - (picture.width * grown) / 2, y: picture.y - (picture.height * grown) / 2, width: picture.width * (1 + grown), height: picture.height * (1 + grown) };
    }
    this.previous.style.opacity = 1 - part;
    if (kind === 'slide') this.previous.style.opacity = 1;
    pictures.push(show(this.previous, from.frame(left, left.seconds), picture));
  }

  drawFocus(segment, time, view) {
    const { focus } = this.preset;
    const focused = Boolean(segment.focus && segment.target);
    this.focus.hidden = !focused;
    if (!focused) return;

    const position = this.clip.segments.indexOf(segment);
    const before = this.clip.segments[position - 1];
    const after = this.clip.segments[position + 1];
    const held = Boolean(before?.focus && before.target);
    let spot = segment.target;
    if (held) spot = mix(before.target, spot, ease(time / focus.moveSeconds));
    let shown = 1;
    if (!held) shown = ease((time - focus.afterSeconds) / focus.fadeSeconds);
    if (!after?.focus) shown = Math.min(shown, ease((segment.seconds - time) / focus.fadeSeconds));
    const { padding } = focus;
    Object.assign(this.focus.style, {
      transform: `translate(${view.x + spot.x * view.width - padding}px, ${view.y + spot.y * view.height - padding}px)`,
      width: `${spot.width * view.width + padding * 2}px`,
      height: `${spot.height * view.height + padding * 2}px`,
      boxShadow: `0 0 0 ${this.preset.canvas.width}px rgba(0, 0, 0, ${focus.dim * shown})`,
    });
  }

  captionMarkup({ text, seconds, replaced, raised }) {
    return html`<p class="caption ${replaced && 'replaced'} ${raised && 'raised'}" style="--seconds: ${seconds}">${text}</p>`.text;
  }

  /** Whether the plate lies over an element a captioned step acts on */
  covers(plate, caption) {
    const { left, right, top, bottom } = plate.getBoundingClientRect();
    return this.clip.segments.some(({ at, target }) => {
      if (!target || at < caption.at || at >= caption.at + caption.seconds) return false;
      const x = this.base.x + target.x * this.base.width;
      const y = this.base.y + target.y * this.base.height;
      return x < right && x + target.width * this.base.width > left && y < bottom && y + target.height * this.base.height > top;
    });
  }
}

/** Sets every CSS animation under an element to a time, so that a frame depends on its time alone */
export function setClock(element, seconds) {
  for (const animation of element.getAnimations({ subtree: true })) {
    animation.pause();
    animation.currentTime = seconds * 1000;
  }
}

function show(image, source, { x, y, width, height }) {
  image.style.translate = '';
  image.style.width = `${width}px`;
  image.style.height = `${height}px`;
  image.style.transform = `translate(${x}px, ${y}px)`;
  if (image.getAttribute('src') !== source) image.src = source;
  return image.decode();
}

/** Neighbouring segments with the same text share one caption */
function captionsOf(clip) {
  const captions = [];
  for (const { at, seconds, caption } of clip.segments) {
    const last = captions.at(-1);
    if (last && last.text === caption) {
      last.seconds += seconds;
      continue;
    }
    if (last) last.replaced = Boolean(caption);
    captions.push({ text: caption, at, seconds });
  }
  const shown = captions.filter((caption) => caption.text);
  shown.forEach((caption, position) => {
    caption.index = position + 1;
  });
  return shown;
}
