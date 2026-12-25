// Preserve viewport scroll without moving fixed elements into a transformed parent.
function restoreViewport(doc, root) {
  const body = root.querySelector(":scope > body");
  const { scrollX, scrollY } = doc.defaultView;
  if (
    body &&
    (scrollX || scrollY) &&
    doc.defaultView.getComputedStyle(doc.body).transform === "none"
  ) {
    Object.assign(body.style, {
      transform: "none",
      position: "relative",
      top: -scrollY + "px",
      left: -scrollX + "px",
    });
  }
}

export async function capturePage(host) {
  const doc = host.ownerDocument;
  if (host.capture) return host.capture();
  // Loaded here so a page pays for the screenshot library only when a review opens.
  const { domToCanvas } = await import("modern-screenshot");
  const win = doc.defaultView;
  const width = win.innerWidth;
  const height = win.innerHeight;
  const canvas = await domToCanvas(doc.documentElement, {
    width,
    height,
    scale: Math.min(1, 1600 / Math.max(width, height)),
    timeout: 2500,
    features: { restoreScrollPosition: true },
    filter: (node) => node !== host,
    onCloneNode: (root) => restoreViewport(doc, root),
  });
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
}
