/** Where a recording fills the canvas: whole and centred, or as wide as the canvas with the edge the preset names cut off */
export function fit({ width, height }, canvas, cut) {
  let scale = Math.min(canvas.width / width, canvas.height / height);
  if (cut) scale = canvas.width / width;
  const view = { x: (canvas.width - width * scale) / 2, y: (canvas.height - height * scale) / 2, width: width * scale, height: height * scale };
  if (cut === 'bottom') view.y = 0;
  if (cut === 'top') view.y = canvas.height - view.height;
  return view;
}

/** The recording drawn so that the target stands in the middle, as far as the recording still fills its place; a target too large for the level gets less of it */
export function closeUp(view, target, level, margin) {
  const most = Math.max(1, Math.min(margin / target.width, margin / target.height));
  const scale = Math.min(level, most);
  const width = view.width * scale;
  const height = view.height * scale;
  const x = view.x + view.width / 2 - (target.x + target.width / 2) * width;
  const y = view.y + view.height / 2 - (target.y + target.height / 2) * height;
  return { x: clamp(x, view.x + view.width - width, view.x), y: clamp(y, view.y + view.height - height, view.y), width, height };
}

/** The moves the camera makes over one recording, in the order they start. An area that leaves out the element a step acts on is approached once the action is done, so the action stays in view, and only when there is time left to get there: otherwise the next piece of the step makes the move */
export function cameraMoves(segments, base, camera) {
  const moves = [];
  segments.forEach((segment, index) => {
    const end = segment.at + segment.seconds;
    const next = segments[index + 1];
    if (!framed(segment)) {
      moves.push({ at: segment.at, seconds: camera.moveSeconds, to: base });
      if (next || !segment.hold) return;
      const held = segment.target || { x: 0.35, y: 0.35, width: 0.3, height: 0.3 };
      moves.push({ at: end - segment.hold, seconds: segment.hold, to: closeUp(base, held, camera.heldZoom, camera.margin) });
      return;
    }

    let wait = 0;
    if (segment.area && !contains(segment.target, segment.element)) wait = segment.acted;
    const left = segment.seconds - wait;
    if (wait && left < camera.moveSeconds) return;
    const leaves = !next || !framed(next);
    let share = 1;
    if (leaves) share = Math.min(1, left / (camera.moveSeconds + camera.returnSeconds));
    moves.push({ at: segment.at + wait, seconds: Math.min(left, camera.moveSeconds * share), to: closeUp(base, segment.target, segment.zoom, camera.margin) });
    if (leaves) moves.push({ at: end - camera.returnSeconds * share, seconds: camera.returnSeconds * share, to: base });
  });
  return moves;
}

export function viewAt(moves, base, time) {
  let view = base;
  for (const move of moves) {
    if (time <= move.at) break;
    view = mix(view, move.to, ease((time - move.at) / move.seconds));
  }
  return view;
}

export function contains(area, inner) {
  if (!area || !inner) return false;
  const x = inner.x + inner.width / 2;
  const y = inner.y + inner.height / 2;
  return x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height;
}

export function mix(from, to, amount) {
  const between = (key) => from[key] + (to[key] - from[key]) * amount;
  return { x: between('x'), y: between('y'), width: between('width'), height: between('height') };
}

export function ease(part) {
  const at = clamp(part, 0, 1);
  if (at < 0.5) return 4 * at ** 3;
  return 1 - (2 - 2 * at) ** 3 / 2;
}

export function clamp(value, least, most) {
  return Math.min(Math.max(value, least), most);
}

function framed(segment) {
  return Boolean(segment.zoom && segment.target);
}
