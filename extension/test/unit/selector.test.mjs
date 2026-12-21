import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { buildSelector, nameOf, roleOf, targetFor } from "../../src/lib/selector.js";

const pages = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/pages");

/** @param {string} file */
function load(file) {
  return new JSDOM(readFileSync(join(pages, file), "utf8")).window.document;
}

const files = readdirSync(pages).filter((f) => f.endsWith(".html"));

test("there are five fixture pages", () => {
  assert.equal(files.length, 5);
});

for (const file of files) {
  test(`every element in ${file} gets a selector that finds only it`, () => {
    const doc = load(file);
    const elements = Array.from(doc.body.querySelectorAll("*"));
    assert.ok(elements.length > 5);
    for (const el of elements) {
      const selector = buildSelector(el);
      const found = doc.querySelectorAll(selector);
      assert.equal(found.length, 1, `${selector} matched ${found.length} elements`);
      assert.equal(found[0], el, `${selector} matched another element`);
    }
  });
}

test("an id or data-testid is used when it is unique", () => {
  const doc = load("form.html");
  assert.equal(buildSelector(doc.querySelector("#name")), "#name");
  assert.equal(buildSelector(doc.querySelector("[data-testid=save-animal]")), '[data-testid="save-animal"]');
});

test("a path is the shortest unique one", () => {
  const doc = load("form.html");
  const cancel = doc.querySelector(".actions button");
  assert.equal(buildSelector(cancel), "button:nth-of-type(1)");
  const table = load("table.html");
  assert.equal(buildSelector(table.querySelector("tbody tr:nth-child(2) td")), "tr:nth-of-type(2) > td:nth-of-type(1)");
});

test("duplicate ids and test ids fall back to a path", () => {
  const doc = load("duplicates.html");
  const second = doc.querySelectorAll("[data-testid=go]")[1];
  const selector = buildSelector(second);
  assert.equal(doc.querySelector(selector), second);
  assert.ok(!selector.startsWith("#card"));
});

test("ids that need escaping are escaped", () => {
  const doc = load("duplicates.html");
  assert.equal(buildSelector(doc.getElementById("1st")), "#\\31 st");
  assert.equal(buildSelector(doc.getElementById("a:b.c")), "#a\\:b\\.c");
  assert.equal(buildSelector(doc.querySelector("em").parentElement), '[data-testid="quote\\"d"]');
});

test("roles and accessible names", () => {
  const doc = load("nested.html");
  const [close, help] = doc.querySelectorAll("button");
  assert.equal(roleOf(close), "button");
  assert.equal(nameOf(close), "Close dialog");
  assert.equal(nameOf(help), "Help");
  const links = doc.querySelectorAll("nav a");
  assert.equal(roleOf(links[0]), "link");
  assert.equal(roleOf(links[2]), undefined);
  assert.equal(roleOf(doc.querySelector("nav")), "navigation");
  assert.equal(nameOf(doc.querySelector("img")), "A portrait of Charles Babbage");
  assert.equal(roleOf(doc.getElementById("agree")), "checkbox");
  assert.equal(nameOf(doc.getElementById("agree")), "I agree");
  const form = load("form.html");
  assert.equal(nameOf(form.getElementById("name")), "Name");
  assert.equal(nameOf(form.querySelector("input[name=kind]")), "Kind");
});

test("targetFor fills the annotation target", () => {
  const doc = load("form.html");
  const target = targetFor(doc.querySelector("[data-testid=save-animal]"));
  assert.deepEqual(target, {
    selector: '[data-testid="save-animal"]',
    role: "button",
    name: "Save",
    identifier: "save-animal",
    text: "Save",
    rect: { x: 0, y: 0, w: 0, h: 0 },
  });
});

test("text is trimmed to 500 characters", () => {
  const doc = new JSDOM(`<p id="long">${"word ".repeat(300)}</p>`).window.document;
  const target = targetFor(doc.getElementById("long"));
  assert.equal(/** @type {string} */ (target.text).length, 500);
});

test("a path is anchored at a unique parent id when the bare path is not unique", () => {
  const doc = new JSDOM(`<div id="a"><p>x</p><p>y</p></div><div id="b"><p>x</p><p>y</p></div>`).window.document;
  assert.equal(buildSelector(doc.querySelectorAll("#b p")[1]), "#b > p:nth-of-type(2)");
});
