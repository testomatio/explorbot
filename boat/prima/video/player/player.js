import { fit } from './camera.js';
import { html } from './html.js';
import { Recording, setClock } from './recording.js';

const [preset, board] = await Promise.all(['preset.json', 'storyboard.json'].map((file) => fetch(file).then((answer) => answer.json())));
const { canvas } = preset;
const stage = document.getElementById('stage');
stage.style.width = `${canvas.width}px`;
stage.style.height = `${canvas.height}px`;
setVariables(document.documentElement, preset.theme);

const recordings = [];
for (const [index, clip] of board.clips.entries()) recordings.push(new Recording(clip, index, preset, recordings.at(-1)));
const scenes = await Promise.all(
  board.scenes.map(async (scene) => {
    if (scene.scene === 'recording') return scene;
    const { default: draw } = await import(`./scenes/${scene.scene}.js`);
    return { ...scene, draw };
  })
);
await Promise.all([...document.fonts].map((font) => font.load()));

let shown = null;
let root = null;
let pictures = [];

window.__hfWaitForSeekCompletion = () => Promise.all(pictures);
window.__hf = { duration: board.seconds, seek };

/** Draws the frame at a time. It depends on nothing drawn before, so frames can be made in any order and by several pages */
function seek(time) {
  const position = Math.max(
    0,
    scenes.findLastIndex((candidate) => candidate.at <= time + 0.001)
  );
  const scene = scenes[position];
  if (shown !== scene) mount(scene, position);
  setClock(root, time - scene.at);
  pictures = [...root.querySelectorAll('.screen img')].map((image) => image.decode());
  if (scene.scene === 'recording') pictures = recordings[scene.clip].draw(Math.min(time - scene.at, recordings[scene.clip].seconds));
}

function mount(scene, position) {
  shown = scene;
  root = document.createElement('section');
  root.className = `scene ${scene.scene}`;
  root.dataset.previous = scenes[position - 1]?.scene || '';
  root.dataset.next = scenes[position + 1]?.scene || '';
  root.style.setProperty('--seconds', scene.seconds);
  stage.replaceChildren(root);
  if (scene.scene === 'recording') {
    recordings[scene.clip].mount(root);
    return;
  }

  const follows = scenes.slice(0, position).some((candidate) => candidate.scene === 'recording');
  let recording = recordings[0];
  if (follows) recording = recordings.at(-1);
  const { segments } = recording.clip;
  let segment = segments[0];
  if (follows) segment = segments.at(-1);
  setVariables(root, { fit: fit(recording.clip, canvas, preset.recording.crop[recording.clip.number]) });
  let moment = 0;
  if (follows) moment = segment.seconds;
  const screen = html`<div class="screen"><img src="${recording.frame(segment, moment)}" /></div>`;
  root.innerHTML = scene.draw({ ...board, ...scene, html, screen, labels: preset.labels }).text;
}

function setVariables(element, values, prefix = '-') {
  for (const [name, value] of Object.entries(values)) {
    if (value && typeof value === 'object') {
      setVariables(element, value, `${prefix}-${name}`);
      continue;
    }
    element.style.setProperty(`${prefix}-${name}`, value);
  }
}
