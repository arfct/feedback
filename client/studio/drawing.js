const svgNamespace = "http://www.w3.org/2000/svg";
const limit = (value) => Math.min(1, Math.max(0, value));

function pathFor(points) {
  const [first, ...rest] = points;
  // A zero-length segment with a round linecap renders a pen tap as a dot.
  const tail = rest.length ? rest : [first];
  return (
    "M" +
    first.x +
    " " +
    first.y +
    tail.map((p) => "L" + p.x + " " + p.y).join("")
  );
}

export function drawingLayer(strokes) {
  const layer = document.createElementNS(svgNamespace, "svg");
  layer.classList.add("studio-drawing");
  layer.setAttribute("viewBox", "0 0 1 1");
  layer.setAttribute("preserveAspectRatio", "none");
  layer.setAttribute("aria-hidden", "true");
  for (const points of strokes) {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("vector-effect", "non-scaling-stroke");
    path.setAttribute("d", pathFor(points));
    layer.append(path);
  }
  return layer;
}

// Pointer coordinates and the persisted line use the same coordinate space as screenshot pins.
export function attachDrawing(overlay, { enabled, onCapture }) {
  let drawing;
  function append(event) {
    const { rect, points } = drawing;
    const x = limit((event.clientX - rect.left) / rect.width);
    const y = limit((event.clientY - rect.top) / rect.height);
    const last = points.at(-1);
    if (last && last.x === x && last.y === y) return;
    // Retain the entire gesture, including its endpoint, for arbitrarily long pen strokes.
    if (points.length >= 512)
      drawing.points = points.filter((_, i) => i % 2 === 0);
    drawing.points.push({ x, y });
  }
  function cancel() {
    if (!drawing) return;
    const { layer, id } = drawing;
    drawing = null;
    layer.remove();
    if (overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id);
  }
  overlay.addEventListener("pointerdown", (event) => {
    if (
      drawing ||
      !enabled() ||
      event.target !== overlay ||
      event.button !== 0 ||
      !event.isPrimary
    )
      return;
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    overlay.setPointerCapture(event.pointerId);
    drawing = { id: event.pointerId, rect, points: [], layer: null };
    append(event);
    drawing.layer = drawingLayer([drawing.points]);
    overlay.append(drawing.layer);
  });
  overlay.addEventListener("pointermove", (event) => {
    if (drawing?.id !== event.pointerId) return;
    for (const sample of event.getCoalescedEvents?.() || []) append(sample);
    append(event);
    drawing.layer.firstChild.setAttribute("d", pathFor(drawing.points));
  });
  overlay.addEventListener("pointerup", (event) => {
    if (drawing?.id !== event.pointerId) return;
    append(event);
    const { points, rect } = drawing;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    // Include half a display pixel at either edge to give even a dot a nonempty extent.
    const x = limit(Math.min(...xs) - 0.5 / rect.width);
    const y = limit(Math.min(...ys) - 0.5 / rect.height);
    const w = limit(Math.max(...xs) + 0.5 / rect.width) - x;
    const h = limit(Math.max(...ys) + 0.5 / rect.height) - y;
    cancel();
    if (enabled()) onCapture({ x, y, w, h, strokes: [points] });
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    overlay.addEventListener(type, (event) => {
      if (drawing?.id === event.pointerId) cancel();
    });
  }
  return cancel;
}
