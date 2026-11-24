function reject(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function string(value, limit, field) {
  if (typeof value !== "string" || !value.trim() || value.length > limit)
    reject(`Enter a valid ${field} (up to ${limit} characters).`);
  return value.trim();
}

function identifier(value) {
  if (typeof value !== "string" || !/^[\w-]{1,128}$/.test(value)) reject("Invalid feedback ID.");
  return value;
}

function choice(value, choices) {
  if (!choices.includes(value)) reject("Unknown feedback option.");
  return value;
}

function number(value, max) {
  if (!Number.isFinite(value) || value < 0 || value > max) reject("Invalid feedback position.");
  return value;
}

function drawing(strokes) {
  if (!Array.isArray(strokes) || !strokes.length || strokes.length > 64)
    reject("Use between one and 64 drawing strokes.");
  let points = 0;
  return strokes.map((stroke) => {
    if (!Array.isArray(stroke) || !stroke.length) reject("Each stroke needs a point.");
    points += stroke.length;
    if (points > 2048) reject("This drawing has too many points.");
    return stroke.map((point) => ({ x: number(point?.x, 1), y: number(point?.y, 1) }));
  });
}

function capture(input, origin) {
  const wholePage = input.wholePage === true;
  if (wholePage && (input.strokes != null || input.w != null || input.h != null))
    reject("A whole-screen comment cannot also mark a drawing or region.");
  const note = {
    id: identifier(input.id),
    scope: choice(input.scope ?? "site", ["site"]),
    route: pagePath(input.route, origin),
    entry: pagePath(input.entry ?? input.route, origin),
    device: choice(input.device, ["desktop", "phone"]),
    theme: choice(input.theme, ["light", "dark"]),
    x: number(input.x ?? (wholePage ? 0.5 : undefined), 1),
    y: number(input.y ?? (wholePage ? 0.5 : undefined), 1),
    text: string(input.text, 8000, "comment"),
  };
  if (wholePage) note.wholePage = true;
  if (input.strokes != null) note.strokes = drawing(input.strokes);
  if (input.w != null || input.h != null) {
    note.w = number(input.w, 1);
    note.h = number(input.h, 1);
    if (!note.w || !note.h || note.w + note.x > 1.000001 || note.h + note.y > 1.000001)
      reject("Keep the selected region inside the screen.");
  }
  for (const field of ["scrollX", "scrollY", "scrollLeft", "scrollTop"])
    if (input[field] != null) note[field] = number(input[field], Number.MAX_SAFE_INTEGER);
  for (const field of ["anchor", "scrollContainer"])
    if (input[field]) note[field] = string(input[field], 2048, field);
  for (const field of ["anchorX", "anchorY"])
    if (input[field] != null) note[field] = number(input[field], 1);
  return note;
}

function pagePath(value, origin) {
  const raw = string(value, 4096, "page");
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\\s<>]/u.test(raw)) reject("Use a path on the reviewed app.");
  const page = new URL(raw, origin);
  if (page.origin !== origin || page.pathname.startsWith("//")) reject("Use a path on the reviewed app.");
  page.searchParams.delete("feedback-note");
  return page.pathname + page.search + page.hash;
}

// Both relays apply these transitions to a product- and app-origin-scoped store.
export function newWorkspace() {
  return { notes: [], issues: [], removed: [] };
}

export function workspaceState(store, iteration, archived = false) {
  const include = item => (item.iteration !== iteration) === archived;
  const issues = store.issues.filter(include);
  const byNote = new Map(issues.flatMap(issue => issue.noteIds.map(id => [id, issue])));
  const notes = store.notes.filter(include).map(note => {
    const issue = byNote.get(note.id);
    return { ...note, ...(note.hasSnapshot && { snapshotUrl: "/v1/studio/snapshots/" + note.id }),
      ...(issue && { issueId: issue.id, githubUrl: issue.githubUrl }) };
  });
  return { notes, issues: issues.map(draft => { const issue = { ...draft }; delete issue.requestId; return issue; }) };
}

function issueBody(notes, origin) {
  return notes.map(note => {
    const link = new URL(note.entry, origin);
    link.searchParams.set("feedback-note", note.id);
    return [
      `### ${note.route} · ${note.device} · ${note.theme}`, "", note.text, "",
      `[Reopen this feedback](<${link.href}>)`,
    ].join("\n");
  }).join("\n\n");
}

export async function applyWorkspaceAction(store, input, { iteration, origin, repository, publish }) {
  if (!input || typeof input !== "object") reject("Send a feedback action.");
  const state = workspaceState(store, iteration);
  const byId = new Map(state.notes.map((note) => [note.id, note]));
  const now = new Date().toISOString();
  if (input.action === "add") {
    const note = capture(input, origin);
    if (store.removed?.includes(note.id)) reject("This note has been removed.", 409);
    const existing = byId.get(note.id);
    if (existing) {
      if (JSON.stringify(capture(existing, origin)) === JSON.stringify(note)) return;
      reject("This ID already belongs to a different note.", 409);
    }
    if (store.notes.some((n) => n.id === note.id))
      reject("This ID belongs to an earlier review.", 409);
    store.notes.push({ ...note, iteration, created_at: now });
  } else if (input.action === "edit" || input.action === "remove") {
    const id = identifier(input.id);
    const previous = string(input.previousText, 8000, "original comment");
    if (input.action === "remove" && store.removed?.includes(id)) return;
    const note = byId.get(id);
    if (!note) reject("Feedback not found.", 404);
    if (note.issueId)
      reject("Only current feedback without an issue draft can be changed.", 409);
    const text = input.action === "edit" ? string(input.text, 8000, "comment") : null;
    if (text === note.text) return;
    if (note.text !== previous)
      reject("This comment changed. Reopen it to see the latest text.", 409);
    if (input.action === "edit") {
      store.notes.find((entry) => entry.id === id).text = text;
    } else {
      store.notes = store.notes.filter((entry) => entry.id !== id);
      (store.removed ??= []).push(id);
    }
  } else if (input.action === "convert") {
    const mode = choice(input.mode, ["combined", "separate"]);
    const requestId = identifier(input.requestId);
    if (!Array.isArray(input.ids) || !input.ids.length) reject("Select at least one note.");
    const ids = [...new Set(input.ids.map(identifier))];
    const prior = store.issues.filter((issue) => issue.requestId === requestId);
    if (prior.length) {
      if (prior.some((issue) => !state.issues.some((active) => active.id === issue.id)))
        reject("This request belongs to an earlier review.", 409);
      const converted = prior.flatMap((issue) => issue.noteIds);
      if (
        prior[0].mode === mode &&
        converted.length === ids.length &&
        ids.every((id) => converted.includes(id))
      )
        return;
      reject("This request already created a different set of drafts.", 409);
    }
    const notes = ids.map((id) => {
      const note = byId.get(id);
      if (!note) reject("One of the selected notes no longer exists.", 404);
      if (note.issueId)
        reject(
          "A selected note already has an issue draft. Refresh and select the remaining notes.",
          409,
        );
      return note;
    });
    if (mode === "combined" && issueBody(notes, origin).length > 60000) reject("Choose fewer comments for one issue.");
    for (const group of mode === "combined" ? [notes] : notes.map((note) => [note])) {
      store.issues.push({
        id: crypto.randomUUID(),
        iteration,
        ...(repository && { repository }),
        number: store.issues.length + 1,
        created_at: now,
        mode,
        requestId,
        title:
          group.length === 1
            ? group[0].text.split("\n")[0].slice(0, 120)
            : `Feedback on ${group.length} notes`,
        body: issueBody(group, origin),
        noteIds: group.map((note) => note.id),
      });
    }
  } else if (input.action === "publish") {
    const id = identifier(input.id);
    const draft = store.issues.find((issue) => issue.id === id);
    if (!draft || !state.issues.some((issue) => issue.id === id))
      reject("Issue draft not found.", 404);
    if (!draft.githubUrl) {
      if (!repository || !publish) reject("Configure a repository to publish this draft.", 409);
      if (draft.repository && draft.repository.toLowerCase() !== repository.toLowerCase())
        reject("Resume publication using the repository configured for this draft.", 409);
      draft.repository = repository;
      try {
        draft.githubUrl = await publish(draft);
      } catch (error) {
        reject(error.message, 502);
      }
    }
  } else reject("Unknown feedback action.");
}

export function imageType(bytes) {
  const starts = (offset, values) => values.every((n, i) => bytes[offset + i] === n);
  if (bytes.length >= 45 && starts(0,[137,80,78,71,13,10,26,10]) && starts(12,[73,72,68,82]) &&
      starts(bytes.length - 8,[73,69,78,68,174,66,96,130])) return "image/png";
  if (bytes.length >= 16 && starts(0,[255,216,255]) && starts(bytes.length - 2,[255,217])) return "image/jpeg";
  return null;
}
