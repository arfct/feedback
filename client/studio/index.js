import { pageTheme } from "../page-theme.js";
import markup from "./studio.html";
import style from "./studio.css";
import { capturePage } from "./capture.js";
import { drawMark, ReviewSurface } from "./surface.js";
import { StudioTransport } from "./transport.js";
import { finishSignIn, signIn } from "./session.js";

function control(text, action, css) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.onclick = action;
  if (css) button.className = css;
  return button;
}
function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
function entry() {
  const url = new URL(location.href);
  // Apps can return a safe route from getView for query-based navigation.
  const hash = /^#[\w/-]*$/.test(url.hash) ? url.hash : "";
  return url.pathname + hash;
}
function sameView(a, b) {
  return (
    a &&
    b &&
    a.route === b.route &&
    a.theme === b.theme &&
    a.device === b.device
  );
}
function groupByPage(notes) {
  const groups = new Map();
  for (const n of notes) {
    if (!groups.has(n.route)) groups.set(n.route, []);
    groups.get(n.route).push(n);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

export class FeedbackStudio extends HTMLElement {
  #root = this.attachShadow({ mode: "open" });
  #surface;
  #api;
  #state;
  #view;
  #pixels;
  #draft;
  #editing;
  #tool = "comment";
  #busy = false;
  #generation = 0;
  #queue = Promise.resolve();
  #nextView;
  #batchId;
  #recordUrl;
  #recordGeneration = 0;
  #requestedNote;
  #onStorage = (e) => {
    if (
      this.#$("sheet").open &&
      this.#api &&
      e.key === "feedback:" + this.#api.relay + ":token"
    )
      this.#load().catch((error) => this.#error(error));
  };

  connectedCallback() {
    if (!this.#surface) {
      this.#root.innerHTML = "<style>" + style + "</style>" + markup;
      this.#surface = new ReviewSurface(
        this.#root,
        () =>
          this.#busy || this.#editing || !this.#pixels || !this.#state
            ? null
            : this.#tool,
        (geometry) => this.#target(geometry),
      );
      this.#bind();
    }
    window.addEventListener("storage", this.#onStorage);
    const id = new URL(location.href).searchParams.get("feedback-note");
    if (id && /^[\w-]{1,128}$/.test(id)) queueMicrotask(() => this.open(id));
  }
  disconnectedCallback() {
    window.removeEventListener("storage", this.#onStorage);
    this.close();
  }
  #$(id) {
    return this.#root.getElementById(id);
  }
  #status(message) {
    this.#$("status").textContent = message;
  }
  #error(error) {
    this.#status(error.message || "Could not load feedback.");
    this.#$("signin").hidden = error.status !== 401;
    if (error.status === 401) {
      this.#state = null;
      this.#render();
    }
  }
  #readView() {
    const state = this.getView?.() || {};
    return {
      route: state.route || entry(),
      device: state.device || (innerWidth < 720 ? "phone" : "desktop"),
      theme: state.theme || pageTheme(),
    };
  }
  async open(noteId) {
    if (!this.isConnected) return;
    if (this.#$("sheet").open) {
      if (noteId && this.#state)
        await this.#play(noteId).catch((e) => this.#error(e));
      return;
    }
    this.#tool = "comment";
    this.#requestedNote = noteId;
    this.#view = this.#readView();
    this.#state = null;
    this.#nextView = null;
    this.#clear();
    this.#$("sheet").showModal();
    this.#render();
    try {
      this.#api = new StudioTransport(this);
      await this.#load();
    } catch (e) {
      this.#error(e);
    }
  }
  close() {
    if (!this.#surface) return;
    this.#generation++;
    this.#nextView = null;
    for (const id of ["batch", "playback", "sheet"])
      if (this.#$(id).open) this.#$(id).close();
    this.#pixels = null;
    this.#surface.imageFor(null);
    this.#releaseRecord();
    this.#clear();
  }
  async #load() {
    const version = ++this.#generation;
    this.#status("Loading page review…");
    this.#busy = true;
    try {
      const state = await this.#api.state();
      if (version !== this.#generation) return;
      const pixels = await capturePage(this).catch(() => null);
      if (version !== this.#generation) return;
      this.#state = state;
      this.#pixels = pixels;
      this.#surface.imageFor(pixels);
      this.#$("signin").hidden = true;
      this.#status("");
      if (this.#requestedNote) {
        const id = this.#requestedNote;
        this.#requestedNote = null;
        await this.#play(id);
      }
    } finally {
      if (version === this.#generation) {
        this.#busy = false;
        this.#render();
      }
    }
  }
  #bind() {
    const sheet = this.#$("sheet");
    sheet.addEventListener("cancel", (e) => {
      e.preventDefault();
      this.#exit();
    });
    this.#$("exit").onclick = () => this.#exit();
    this.#$("signin").onclick = () => {
      try {
        signIn(this.#api.relay, this.#api.product);
      } catch (e) {
        this.#error(e);
      }
    };
    for (const tool of ["comment", "draw"])
      this.#$(tool).onclick = () => {
        this.#tool = tool;
        this.#surface.cancelDrawing();
        this.#render();
      };
    for (const key of ["device", "theme"])
      for (const button of this.#root.querySelectorAll("[data-" + key + "]"))
        button.onclick = () => this.#switch({ [key]: button.dataset[key] });
    this.#$("text").oninput = () => {
      if (!this.#draft) this.#draft = this.#newDraft({ wholePage: true });
      if (!this.#$("text").value && this.#draft.wholePage && !this.#editing)
        this.#draft = null;
      this.#renderEditor();
    };
    this.#$("editor").onsubmit = (e) => {
      e.preventDefault();
      this.#save();
    };
    this.#$("text").onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.#$("editor").requestSubmit();
      }
    };
    this.#$("cancel").onclick = () => {
      this.#clear();
      this.#render();
    };
    this.#$("remove").onclick = () => this.#remove();
    this.#$("convert").onclick = () => this.#batch();
    this.#$("batch-form").onchange = () => {
      this.#batchId = null;
      this.#count();
    };
    this.#$("batch-form").onsubmit = (e) => {
      e.preventDefault();
      this.#convert(e.submitter?.id === "publish");
    };
    this.#$("close-batch").onclick = () => {
      if (!this.#busy) this.#$("batch").close();
    };
    this.#$("batch").oncancel = (e) => {
      if (this.#busy) e.preventDefault();
    };
    this.#$("close-playback").onclick = () => this.#$("playback").close();
    this.#$("playback").onclose = () => {
      this.#recordGeneration++;
      this.#releaseRecord();
    };
  }
  #exit() {
    if (this.#busy) return;
    if (
      this.#draft &&
      this.#$("text").value.trim() &&
      (!this.#editing || this.#editing.text !== this.#$("text").value.trim())
    ) {
      this.#status("Save or cancel your comment before exiting.");
      this.#$("text").focus();
      return;
    }
    this.close();
  }
  #switch(update) {
    if (
      !this.setView ||
      !this.#state ||
      this.#$("batch").open ||
      (this.#busy && !this.#nextView)
    )
      return;
    const target = { ...(this.#nextView || this.#view), ...update };
    const version = ++this.#generation;
    this.#nextView = target;
    this.#busy = true;
    this.#render();
    this.#queue = this.#queue.then(async () => {
      if (version !== this.#generation) return;
      try {
        await this.setView(target);
        if (version !== this.#generation) return;
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
        const pixels = await capturePage(this).catch(() => null);
        if (version !== this.#generation) return;
        this.#view = this.#readView();
        this.#pixels = pixels;
        this.#surface.imageFor(pixels);
      } catch (e) {
        if (version === this.#generation) this.#error(e);
      } finally {
        if (version === this.#generation) {
          this.#nextView = null;
          this.#busy = false;
          this.#render();
        }
      }
    });
  }
  #newDraft(geometry) {
    return {
      ...this.#view,
      scope: "site",
      entry: this.getView?.().entry || entry(),
      scrollX: Math.max(0, window.scrollX),
      scrollY: Math.max(0, window.scrollY),
      id: this.#draft?.id || crypto.randomUUID(),
      ...geometry,
      pixels: this.#pixels,
    };
  }
  #target(geometry) {
    if (this.#editing || this.#busy || !this.#state) return;
    this.#draft = this.#newDraft(geometry);
    this.#render();
    this.#$("text").focus();
  }
  #clear() {
    this.#draft = this.#editing = null;
    this.#$("text").value = "";
  }
  #edit(note, originalCapture = false) {
    if (this.#busy) return;
    if (
      this.#draft &&
      (!this.#editing || this.#$("text").value.trim() !== this.#editing.text)
    ) {
      this.#status("Save or cancel your current comment first.");
      return;
    }
    if (note.issueId || (!originalCapture && !sameView(note, this.#view))) {
      this.#play(note.id).catch((e) => this.#error(e));
      return;
    }
    this.#editing = this.#draft = note;
    this.#$("text").value = note.text;
    this.#render();
    this.#$("text").focus();
  }
  async #save() {
    const text = this.#$("text").value.trim();
    if (this.#busy || !this.#draft || !text || !this.#state) return;
    this.#busy = true;
    this.#renderEditor();
    this.#status("Saving…");
    const { pixels, ...note } = this.#draft;
    const automatic = !this.#editing && this.#state.autoCreateIssues === true;
    try {
      this.#state = this.#editing
        ? await this.#api.change({
            action: "edit",
            id: note.id,
            previousText: this.#editing.text,
            text,
          })
        : await this.#api.change({ action: "add", ...note, text });
      this.#clear();
      await this.#finishSave(note.id, pixels, automatic);
    } catch (e) {
      this.#error(e);
    } finally {
      this.#busy = false;
      this.#render();
    }
  }
  async #finishSave(id, pixels, automatic) {
    try {
      if (pixels) {
        const result = await this.#api.snapshot(id, pixels);
        const saved = this.#state.notes.find((note) => note.id === id);
        if (saved) saved.snapshotUrl = result.snapshotUrl;
      }
    } catch {
      this.#retrySave(
        "Comment saved. The screenshot upload failed.",
        "Retry upload",
        () => this.#finishSave(id, pixels, automatic),
      );
      return;
    }
    if (!automatic) {
      this.#status("Comment saved.");
      return;
    }
    try {
      this.#state = await this.#api.change({
        action: "convert",
        mode: "separate",
        requestId: id,
        ids: [id],
      });
      let issue = this.#state.issues.find((item) => item.noteIds.includes(id));
      if (!issue.githubUrl) {
        this.#state = await this.#api.change({
          action: "publish",
          id: issue.id,
        });
        issue = this.#state.issues.find((item) => item.noteIds.includes(id));
      }
      this.#status("This conversation moved to GitHub.");
      this.#handoff(issue.githubUrl, this.#$("status"));
    } catch (error) {
      this.#retrySave("Comment saved. " + error.message, "Retry filing", () =>
        this.#finishSave(id, null, true),
      );
    }
  }
  #retrySave(message, title, action) {
    this.#status(message);
    const retry = control(title, async () => {
      if (this.#busy) return;
      this.#busy = true;
      retry.disabled = true;
      try {
        await action();
      } finally {
        this.#busy = false;
        this.#render();
      }
    });
    this.#$("status").append(" ", retry);
  }
  async #remove() {
    if (!this.#editing || this.#busy) return;
    this.#busy = true;
    this.#renderEditor();
    try {
      this.#state = await this.#api.change({
        action: "remove",
        id: this.#editing.id,
        previousText: this.#editing.text,
      });
      this.#clear();
      this.#status("Comment removed.");
    } catch (e) {
      this.#error(e);
    } finally {
      this.#busy = false;
      this.#render();
    }
  }
  #outstanding() {
    return (this.#state?.notes || []).filter((n) => !n.issueId && !n.resolved);
  }
  #renderEditor() {
    const d = this.#draft;
    const kind =
      d?.wholePage || !d
        ? "Whole screen"
        : d.strokes
          ? "Drawing"
          : d.w
            ? "Area comment"
            : "Pin comment";
    this.#$("target").textContent =
      kind +
      (d && !sameView(d, this.#view)
        ? " · " + d.route + " · " + d.device + " · " + d.theme
        : "");
    this.#$("editor").classList.toggle("targeted", Boolean(d && !d.wholePage));
    this.#$("text").placeholder =
      !d || d.wholePage
        ? "Anything about the whole screen?"
        : "What about this spot?";
    this.#$("text").readOnly = this.#busy || !this.#state;
    this.#$("save").textContent =
      this.#state?.autoCreateIssues && !this.#editing
        ? "Save and create GitHub issue"
        : "Save";
    this.#$("save").disabled =
      this.#busy || !this.#state || !this.#$("text").value.trim();
    this.#$("cancel").hidden = !d;
    this.#$("cancel").disabled = this.#busy;
    this.#$("remove").hidden = !this.#editing;
    this.#$("remove").disabled =
      this.#busy || Boolean(this.#editing?.replies?.length);
  }
  #render() {
    const view = this.#nextView || this.#view;
    if (!view) return;
    this.dataset.siteTheme = view.theme;
    this.#$("variants").hidden = !this.setView || !this.getView;
    for (const key of ["device", "theme"])
      for (const b of this.#root.querySelectorAll("[data-" + key + "]"))
        b.setAttribute("aria-pressed", String(b.dataset[key] === view[key]));
    for (const tool of ["comment", "draw"])
      this.#$(tool).setAttribute("aria-pressed", String(tool === this.#tool));
    this.#renderEditor();
    const list = this.#$("page-notes"),
      groups = this.#$("groups"),
      marks = this.#surface.marks;
    const opened = new Set(
      [...groups.querySelectorAll("details[open]")].map(
        (el) => el.dataset.page,
      ),
    );
    list.replaceChildren();
    groups.replaceChildren();
    marks.replaceChildren();
    const active = this.#outstanding();
    this.#$("count").textContent = String(active.length);
    for (const [page, notes] of groupByPage(active)) {
      const group = document.createElement("details");
      group.dataset.page = page;
      group.open = opened.has(page);
      group.append(node("summary", page + " (" + notes.length + ")"));
      for (const n of notes)
        group.append(
          control(
            n.text + " · " + n.device + " · " + n.theme,
            () => this.#edit(n),
            "group-note",
          ),
        );
      groups.append(group);
    }
    for (const [i, n] of (this.#state?.notes || []).entries()) {
      if (n.issueId || n.resolved || !sameView(n, this.#view)) continue;
      const row = document.createElement("li"),
        badge = node("span", String(i + 1));
      badge.className = "number";
      row.append(
        badge,
        control(n.text, () => this.#edit(n), "summary"),
        control("Edit", () => this.#edit(n)),
      );
      if (n.snapshotUrl)
        row.append(
          control("View capture", () =>
            this.#play(n.id).catch((e) => this.#error(e)),
          ),
        );
      list.append(row);
      const offsetX =
        ((n.scrollX ?? window.scrollX) - window.scrollX) / innerWidth;
      const offsetY =
        ((n.scrollY ?? window.scrollY) - window.scrollY) / innerHeight;
      const shifted = (p) => ({ ...p, x: p.x + offsetX, y: p.y + offsetY });
      const visible = shifted(n);
      if (
        visible.x >= 0 &&
        visible.x <= 1 &&
        visible.y >= 0 &&
        visible.y <= 1
      ) {
        if (n.strokes)
          visible.strokes = n.strokes.map((stroke) => stroke.map(shifted));
        drawMark(marks, visible, i + 1, () => this.#edit(n));
      }
    }
    if (this.#draft && !this.#editing && sameView(this.#draft, this.#view))
      drawMark(marks, this.#draft, "+");
    this.#$("convert").disabled =
      !this.#state || this.#busy || Boolean(this.#draft);
  }
  #batch() {
    if (this.#busy || this.#draft || !this.#state) return;
    const field = this.#$("choices");
    field.replaceChildren(node("legend", "Select comments"));
    for (const [page, notes] of groupByPage(this.#outstanding())) {
      const group = document.createElement("fieldset");
      group.append(node("legend", page));
      for (const n of notes) {
        const label = document.createElement("label"),
          check = document.createElement("input");
        check.type = "checkbox";
        check.value = n.id;
        check.checked = sameView(n, this.#view);
        label.append(check, document.createTextNode(n.text));
        group.append(label);
      }
      field.append(group);
    }
    this.#batchId = null;
    this.#$("batch-status").textContent = "";
    this.#drafts();
    this.#count();
    if (!this.#$("batch").open) this.#$("batch").showModal();
  }
  #count() {
    const count = this.#$("choices").querySelectorAll("input:checked").length;
    this.#$("quantity").textContent =
      count + " selected " + (count === 1 ? "comment" : "comments");
    this.#$("prepare").disabled = this.#busy || !count;
    this.#$("publish").disabled =
      this.#busy || !count || !this.#state?.repository;
  }
  #drafts() {
    const box = this.#$("drafts");
    box.replaceChildren();
    const filed = this.#state.issues.filter((i) => i.githubUrl);
    if (filed.length) box.append(node("h3", "Moved to GitHub"));
    for (const issue of filed) {
      const row = node("p", issue.title);
      this.#handoff(issue.githubUrl, row);
      box.append(row);
    }
    const drafts = this.#state.issues.filter((i) => !i.githubUrl);
    if (drafts.length) box.append(node("h3", "Saved issue drafts"));
    for (const issue of drafts) {
      const row = node("p", issue.title + " ");
      if (this.#state.repository)
        row.append(
          control("Publish", async () => {
            if (this.#busy) return;
            this.#busy = true;
            this.#count();
            try {
              this.#state = await this.#api.change({
                action: "publish",
                id: issue.id,
              });
              this.#handoff(
                this.#state.issues.find((i) => i.id === issue.id)?.githubUrl,
              );
            } catch (e) {
              this.#$("batch-status").textContent = e.message;
            } finally {
              this.#busy = false;
              this.#drafts();
              this.#count();
              this.#render();
            }
          }),
        );
      box.append(row);
    }
  }
  #handoff(address, box = this.#$("batch-status")) {
    if (!address) return;
    const url = new URL(address);
    if (url.protocol !== "https:" || url.hostname !== "github.com") return;
    const link = node("a", "Issue #" + url.pathname.split("/").pop());
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    box.append(" ", link);
  }
  async #convert(publish) {
    if (this.#busy) return;
    const ids = [...this.#$("choices").querySelectorAll("input:checked")].map(
      (n) => n.value,
    );
    if (!ids.length) return;
    this.#batchId ??= crypto.randomUUID();
    this.#busy = true;
    this.#count();
    try {
      this.#state = await this.#api.change({
        action: "convert",
        requestId: this.#batchId,
        mode: this.#$("batch-form").elements.mode.value,
        ids,
      });
      const batch = this.#state.issues.filter((i) =>
        i.noteIds.some((id) => ids.includes(id)),
      );
      this.#$("choices").replaceChildren(node("legend", "Select comments"));
      if (publish) {
        this.#$("batch-status").textContent =
          "This conversation moved to GitHub.";
        for (const draft of batch) {
          if (!draft.githubUrl)
            this.#state = await this.#api.change({
              action: "publish",
              id: draft.id,
            });
          this.#handoff(
            this.#state.issues.find((i) => i.id === draft.id)?.githubUrl,
          );
        }
      } else this.#$("batch-status").textContent = "Issue drafts saved.";
    } catch (e) {
      this.#$("batch-status").textContent = e.message;
    } finally {
      this.#busy = false;
      this.#drafts();
      this.#count();
      this.#render();
    }
  }
  #releaseRecord() {
    if (this.#recordUrl) URL.revokeObjectURL(this.#recordUrl);
    this.#recordUrl = null;
    this.#$("record-image").removeAttribute("src");
  }
  async #play(id) {
    const generation = ++this.#recordGeneration;
    let note = this.#state?.notes.find((n) => n.id === id);
    const archived = !note;
    if (!note)
      note = await this.#api.request(
        "/v1/studio/archive/" + encodeURIComponent(id),
      );
    if (generation !== this.#recordGeneration || !this.#$("sheet").open) return;
    this.#$("playback-title").textContent = archived
      ? "Archived feedback"
      : "Saved feedback";
    this.#$("where").textContent = [
      note.iteration,
      note.route,
      note.device,
      note.theme,
    ]
      .filter(Boolean)
      .join(" · ");
    this.#$("record-text").textContent = note.text;
    const edit = this.#$("edit-record");
    edit.hidden = archived || Boolean(note.issueId || note.resolved);
    edit.onclick = () => {
      this.#$("playback").close();
      this.#edit(note, true);
    };
    const discussion = this.#$("discussion");
    discussion.replaceChildren(
      ...(note.replies || []).map((r) => node("p", r.text)),
    );
    if (note.githubUrl) {
      const url = new URL(note.githubUrl);
      if (url.origin === "https://github.com") {
        const a = node("a", "Open GitHub issue");
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        discussion.append(a);
      }
    }
    this.#releaseRecord();
    this.#$("record-frame").hidden = true;
    this.#$("record-marks").replaceChildren();
    if (!this.#$("playback").open) this.#$("playback").showModal();
    if (note.snapshotUrl) {
      let blob;
      try {
        blob = await this.#api.request(note.snapshotUrl, { binary: true });
      } catch {
        if (generation === this.#recordGeneration)
          discussion.append(
            node("p", "The original capture could not be loaded."),
          );
        return;
      }
      if (generation !== this.#recordGeneration || !this.#$("playback").open)
        return;
      this.#recordUrl = URL.createObjectURL(blob);
      this.#$("record-image").src = this.#recordUrl;
      this.#$("record-frame").hidden = false;
      drawMark(this.#$("record-marks"), note, "•");
    }
  }
}
finishSignIn();
if (!customElements.get("feedback-studio"))
  customElements.define("feedback-studio", FeedbackStudio);
