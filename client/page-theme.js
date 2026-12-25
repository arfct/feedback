// Respect an explicit host theme and fall back to its rendered background.
export function pageTheme() {
  const root = document.documentElement;
  const explicit = root.dataset.theme;
  if (explicit === "light" || explicit === "dark") return explicit;
  for (const element of [document.body, root]) {
    const style = getComputedStyle(element);
    const match = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(style.backgroundColor);
    if (match && Number(match[4] ?? 1) === 1)
      return Number(match[1]) * .2126 + Number(match[2]) * .7152 + Number(match[3]) * .0722 < 128 ? "dark" : "light";
  }
  const scheme = getComputedStyle(root).colorScheme;
  if (scheme === "dark" || scheme === "light") return scheme;
  return scheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// What the browser paints behind the whole page: the root's background, else the body's, else white.
export function pageBackground() {
  for (const element of [document.documentElement, document.body]) {
    const { backgroundColor } = getComputedStyle(element);
    if (backgroundColor !== "transparent" && backgroundColor !== "rgba(0, 0, 0, 0)") return backgroundColor;
  }
  return "#fff";
}
