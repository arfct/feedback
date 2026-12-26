// The overlay's look, taken from client/feedback.js (the web widget's full-screen
// "surface" layout, its colours, pins and regions) so a report looks the same however
// it was made. Changes to the widget's visual language belong there first.

export const INK = "#ff3b30";
export const NOTE = "#c6ff00";
export const NOTE_EDGE = "#0b0d12";

export const STYLE = `
:host { all: initial; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; display: block !important;
  --fb-bg: #fff; --fb-fg: #1d1d1f; --fb-muted: #6e6e73; --fb-line: #d2d2d7; --fb-accent: #1d1d1f; --fb-accent-fg: #fff; --fb-note: ${NOTE}; --fb-note-edge: ${NOTE_EDGE}; --fb-stage: #27282b;
  font: 15px/1.4 system-ui, -apple-system, sans-serif; color: var(--fb-fg); color-scheme: light; }
:host([data-theme="dark"]) { --fb-bg: #1c1c1e; --fb-fg: #f5f5f7; --fb-muted: #ababaf; --fb-line: #48484b; --fb-accent: #f5f5f7; --fb-accent-fg: #1c1c1e; --fb-stage: #27282b; color-scheme: dark; }
:host([data-theme="light"]) { --fb-stage: #e9e9ed; }
:host([data-mode="away"]) { inset: auto 0 16px 0 !important; pointer-events: none; }
:host([data-mode="hidden"]) { display: none !important; }
* { box-sizing: border-box; }
.sheet { position: absolute; inset: 0; display: grid; grid-template-columns: minmax(0, 1fr) min(24rem, 40vw); grid-template-rows: auto minmax(0, 1fr); grid-template-areas: "stage header" "stage panel"; background: var(--fb-bg); }
.sheet > header { grid-area: header; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px 4px; }
h2 { margin: 0; font-size: 17px; font-weight: 600; }
.product { color: var(--fb-muted); font-size: 13px; }
.stage { grid-area: stage; position: relative; display: grid; place-items: center; min-height: 0; background: var(--fb-stage); container-type: size; overflow: hidden; }
.frame { position: relative; width: min(calc(100cqw - 32px), calc((100cqh - 32px) * var(--frame-ratio, 1.6))); aspect-ratio: var(--frame-ratio, 1.6); box-shadow: 0 2px 16px rgb(0 0 0 / 0.35); }
.frame canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.panel { grid-area: panel; display: flex; flex-direction: column; gap: 12px; min-width: 0; overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; padding: 8px 16px 16px; }
button, select { box-sizing: border-box; min-height: 36px; font: inherit; font-size: 14px; color: inherit; background: none; border: 1px solid var(--fb-line); border-radius: 8px; padding: 6px 12px; cursor: pointer; }
select { padding: 6px 8px; background: var(--fb-bg); }
button:focus-visible, textarea:focus-visible, canvas:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--fb-fg); outline-offset: 2px; }
button[aria-pressed="true"] { background: var(--fb-fg); color: var(--fb-bg); border-color: var(--fb-fg); }
button:disabled { opacity: 0.4; cursor: default; }
.close { min-width: 36px; padding: 0; border: none; font-size: 22px; line-height: 1; }
.hint { margin: 0; color: var(--fb-muted); font-size: 13px; }
.tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.tools button { padding-inline: 10px; }
.tools .sep { width: 1px; align-self: stretch; background: var(--fb-line); margin: 0 2px; }
textarea { flex: none; width: 100%; height: 88px; resize: none; font: inherit; color: inherit; background: transparent; border: 1px solid var(--fb-line); border-radius: 8px; padding: 8px 10px; }
.row { display: flex; gap: 8px; align-items: center; }
.row label { font-size: 13px; color: var(--fb-muted); }
.note-editor { display: grid; gap: 8px; padding: 10px; border: 2px solid var(--fb-line); border-radius: 10px; }
.note-editor label { font-weight: 600; font-size: 14px; }
.note-editor textarea { height: 64px; }
.note-editor .target { margin: 0; font: 12px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--fb-muted); overflow-wrap: anywhere; }
.editor-actions { display: flex; gap: 8px; }
.note-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; margin: 0; padding: 0; list-style: none; }
.note-list li { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.num { flex: none; display: inline-grid; place-items: center; min-width: 24px; height: 24px; border-radius: 12px; border: 1.5px solid var(--fb-note-edge); background: var(--fb-note); color: var(--fb-note-edge); font-weight: 700; font-size: 13px; }
.num.area { border-radius: 3px; }
.note-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note-list button { min-height: 28px; font-size: 13px; padding: 2px 8px; }
.marks { position: absolute; inset: 0; pointer-events: none; }
.pick { position: absolute; border: 2px dashed var(--fb-note-edge); outline: 2px solid var(--fb-note); border-radius: 3px; background: color-mix(in srgb, var(--fb-note) 15%, transparent); pointer-events: none; }
.region { position: absolute; border: 3px solid var(--fb-note); background: color-mix(in srgb, var(--fb-note) 10%, transparent); box-shadow: 0 0 0 1.5px var(--fb-note-edge), inset 0 0 0 1.5px var(--fb-note-edge); }
.region.active { background: color-mix(in srgb, var(--fb-note) 22%, transparent); }
.mark { position: absolute; width: 44px; height: 44px; margin: -22px 0 0 -22px; padding: 0; border: 0; border-radius: 50%; display: grid; place-items: center; pointer-events: auto; background: none; min-height: 0; }
.mark span { display: grid; place-items: center; width: 28px; height: 28px; border: 2px solid var(--fb-note-edge); border-radius: 50%; background: var(--fb-note); color: var(--fb-note-edge); font: 700 14px/1 system-ui, sans-serif; box-shadow: 0 0 0 1px rgb(255 255 255 / 0.7), 0 1px 4px rgb(0 0 0 / 0.4); }
.mark.area span { border-radius: 3px; }
.mark.active span { box-shadow: 0 0 0 3px var(--fb-note), 0 0 0 5px var(--fb-note-edge), 0 1px 4px 5px rgb(0 0 0 / 0.4); }
.tray { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.thumb { position: relative; width: 64px; height: 44px; padding: 0; overflow: hidden; border-radius: 6px; }
.thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.thumb[aria-current="true"] { outline: 2px solid var(--fb-fg); outline-offset: 1px; }
.thumb b { position: absolute; left: 3px; top: 3px; min-width: 16px; height: 16px; border-radius: 8px; background: rgb(0 0 0 / 0.6); color: #fff; font-size: 11px; line-height: 16px; text-align: center; }
details { font-size: 13px; color: var(--fb-muted); }
details ul { margin: 6px 0 0; padding-left: 18px; overflow-wrap: anywhere; }
.toggle { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; }
.toggle input { margin: 3px 0 0; }
.toggle small { display: block; color: var(--fb-muted); font-size: 12px; }
.to { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding-top: 12px; border-top: 1px solid var(--fb-line); }
.to label:not(.toggle) { flex: none; width: 5em; }
.to select { flex: 1; min-width: 0; }
.exports button { flex: 1; }
.sender { display: grid; gap: 8px; color: var(--fb-muted); font-size: 13px; }
.sender div { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.sender button { flex: none; font-size: 13px; min-height: 30px; }
.primary { background: var(--fb-accent); color: var(--fb-accent-fg); border-color: var(--fb-accent); padding: 10px; font-weight: 600; min-height: 44px; }
/* Send stays in view while the panel scrolls. */
.panel > .primary { flex: none; position: sticky; bottom: 0; z-index: 1; box-shadow: 0 8px 0 8px var(--fb-bg); }
.status { margin: 0; font-size: 13px; color: var(--fb-muted); }
.status.error { color: #d70015; }
.status:empty { display: none; }
.done { grid-area: panel; display: flex; flex-direction: column; gap: 12px; padding: 8px 16px 16px; }
.done p { margin: 0; }
.results, .result { display: grid; gap: 8px; }
.result + .result { padding-top: 8px; border-top: 1px solid var(--fb-line); }
.row:empty, .hint:empty { display: none; }
.done a { color: inherit; font-weight: 600; text-underline-offset: 2px; }
.away { pointer-events: auto; margin: 0 auto; width: max-content; max-width: calc(100vw - 32px); display: flex; gap: 8px; align-items: center; padding: 8px 8px 8px 16px; border-radius: 14px; background: var(--fb-bg); box-shadow: 0 6px 24px rgb(0 0 0 / 0.3); border: 1px solid var(--fb-line); }
.away p { margin: 0; font-size: 14px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 720px) {
  .sheet { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto 50vh minmax(0, 1fr); grid-template-areas: "header" "stage" "panel"; }
}
[hidden] { display: none !important; }
`;
