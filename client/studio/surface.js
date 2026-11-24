import { attachDrawing, drawingLayer } from "./drawing.js";

const clamp = (value) => Math.max(0, Math.min(value, 1));

// The marker, pointer and stored image share one normalized viewport.
export function drawMark(layer, note, label, onSelect) {
  if (note.wholePage) return;
  if (note.strokes) layer.append(drawingLayer(note.strokes));
  else if (note.w && note.h) {
    const box = document.createElement("span");
    box.className = "region";
    Object.assign(box.style, {
      left: note.x * 100 + "%",
      top: note.y * 100 + "%",
      width: note.w * 100 + "%",
      height: note.h * 100 + "%",
    });
    layer.append(box);
  }
  const pin = document.createElement(onSelect ? "button" : "span");
  pin.className = "pin";
  pin.textContent = label;
  if (onSelect) {
    pin.type = "button";
    pin.setAttribute("aria-label", "Edit comment " + label);
    pin.onclick = onSelect;
  } else pin.style.pointerEvents = "none";
  pin.style.left = note.x * 100 + "%";
  pin.style.top = note.y * 100 + "%";
  layer.append(pin);
}

export class ReviewSurface {
  constructor(root, getTool, target) {
    this.root = root;
    this.overlay = root.querySelector("#surface");
    this.frame = root.querySelector("#frame");
    this.image = root.querySelector("#screen");
    this.marks = root.querySelector("#marks");
    this.image.onload = () => this.resize();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.frame.parentElement);
    this.cancelDrawing = attachDrawing(this.overlay, {
      enabled: () => getTool() === "draw",
      onCapture: target,
    });
    const point = (e) => {
      const r = this.overlay.getBoundingClientRect();
      return {
        x: clamp((e.clientX - r.left) / r.width),
        y: clamp((e.clientY - r.top) / r.height),
      };
    };
    const region = (start, end) => {
      const w = Math.abs(start.x - end.x),
        h = Math.abs(start.y - end.y);
      return w * this.frame.clientWidth >= 5 && h * this.frame.clientHeight >= 5
        ? { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w, h }
        : end;
    };
    let press, dragBox;
    const clear = () => {
      press = null;
      dragBox?.remove();
      dragBox = null;
    };
    this.overlay.onpointerdown = (e) => {
      if (getTool() !== "comment" || e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      this.overlay.setPointerCapture(e.pointerId);
      press = { id: e.pointerId, start: point(e) };
    };
    this.overlay.onpointermove = (e) => {
      if (press?.id !== e.pointerId) return;
      const geometry = region(press.start, point(e));
      dragBox?.remove();
      dragBox = document.createElement("div");
      if (geometry.w) drawMark(dragBox, geometry, "+");
      this.marks.append(dragBox);
    };
    this.overlay.onpointerup = (e) => {
      if (press?.id !== e.pointerId) return;
      const geometry = region(press.start, point(e));
      clear();
      if (getTool() === "comment") target(geometry);
    };
    this.overlay.onpointercancel = clear;
    this.overlay.onkeydown = (e) => {
      if (getTool() && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        target({ x: 0.5, y: 0.5 });
      }
    };
  }
  imageFor(blob) {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = blob ? URL.createObjectURL(blob) : null;
    this.frame.hidden = !blob;
    this.root.querySelector("#no-image").hidden = Boolean(blob);
    if (this.url) this.image.src = this.url;
    else this.image.removeAttribute("src");
    this.resize();
  }
  resize() {
    if (this.frame.hidden || !this.image.naturalWidth) return;
    const stage = this.frame.parentElement;
    const scale = Math.min(
      stage.clientWidth / this.image.naturalWidth,
      stage.clientHeight / this.image.naturalHeight,
    );
    this.frame.style.width = this.image.naturalWidth * scale + "px";
    this.frame.style.height = this.image.naturalHeight * scale + "px";
  }
}
