import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, Ring, boundBlock, clip, consoleEntry, networkEntry } from "../../src/lib/ring.js";
import { originOf, originPattern, stripQuery } from "../../src/lib/net.js";

test("a ring keeps the newest items and says it dropped some", () => {
  const ring = new Ring(3);
  for (let i = 1; i <= 5; i++) ring.push(i);
  assert.deepEqual(ring.snapshot(), { truncated: true, entries: [3, 4, 5] });
  ring.clear();
  ring.push(9);
  assert.deepEqual(ring.snapshot(), { entries: [9] });
});

test("a ring at capacity is not truncated", () => {
  const ring = new Ring(LIMITS.consoleEntries);
  for (let i = 0; i < LIMITS.consoleEntries; i++) ring.push(i);
  assert.equal(ring.truncated, false);
  ring.push("one more");
  assert.equal(ring.truncated, true);
  assert.equal(ring.items.length, 200);
  assert.equal(ring.items[0], 1);
});

test("the bounds are those of Settled 7", () => {
  assert.equal(LIMITS.consoleEntries, 200);
  assert.equal(LIMITS.consoleText, 2000);
  assert.equal(LIMITS.networkEntries, 100);
});

test("console text is clipped to 2000 characters and levels are known ones", () => {
  const entry = consoleEntry({ level: "trace", text: "x".repeat(5000) });
  assert.equal(entry.level, "log");
  assert.equal(entry.text.length, 2000);
  assert.ok(entry.text.endsWith("…"));
  assert.equal(clip("short", 10), "short");
});

test("network lines carry only method, URL, status, duration and error", () => {
  const line = networkEntry(/** @type {any} */ ({ method: "post", url: "https://a.example/x", status: 422, durationMs: 130.6, headers: { cookie: "no" }, body: "no" }));
  assert.deepEqual(line, { method: "POST", url: "https://a.example/x", status: 422, durationMs: 131 });
  assert.deepEqual(networkEntry({ url: "https://a.example", status: 0 }), { method: "GET", url: "https://a.example", status: 0 });
  assert.deepEqual(networkEntry({ url: "https://a.example", status: 1000 }), { method: "GET", url: "https://a.example" });
});

test("a block from elsewhere is cut to the newest entries", () => {
  const entries = Array.from({ length: 150 }, (_, i) => ({ url: `https://a.example/${i}` }));
  const block = boundBlock({ entries }, LIMITS.networkEntries, networkEntry);
  assert.equal(block?.entries.length, 100);
  assert.equal(block?.truncated, true);
  assert.equal(block?.entries[0].url, "https://a.example/50");
  assert.equal(boundBlock({ entries: [] }, 5, networkEntry), undefined);
});

test("query strings and fragments are removed", () => {
  assert.equal(stripQuery("https://menagerie.fyi/api/validate?name=Ada&token=s3cret#top"), "https://menagerie.fyi/api/validate");
  assert.equal(stripQuery("/api/x?y=1", { base: "https://menagerie.fyi/animals/new" }), "https://menagerie.fyi/api/x");
  assert.equal(stripQuery("https://user:pass@menagerie.fyi/a?b=1"), "https://menagerie.fyi/a");
  assert.equal(stripQuery("not a url?with=query"), "not a url");
  assert.equal(stripQuery("data:image/png;base64,AAAA"), "data:…");
});

test("keepQuery keeps the query but still drops the fragment and credentials", () => {
  assert.equal(stripQuery("https://user:pass@menagerie.fyi/a?b=1#c", { keepQuery: true }), "https://menagerie.fyi/a?b=1");
});

test("origins", () => {
  assert.equal(originOf("https://menagerie.fyi/animals/new?x=1"), "https://menagerie.fyi");
  assert.equal(originOf("chrome://extensions"), null);
  assert.equal(originOf("file:///tmp/a.html"), null);
  assert.equal(originPattern("http://127.0.0.1:8812"), "http://127.0.0.1:8812/*");
});
