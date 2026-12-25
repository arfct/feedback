import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detect, partner, projectList } from "../../src/lib/detect.js";
import { candidate, project } from "../stub-local.mjs";

const RELAY = "https://feedback.example.com";
const web = project({ listening: 1 });
const idle = project({ listening: 0 });
const tree = project({ id: "menagerie-fix", root: "/Users/ada/Code/menagerie/.worktrees/fix", listening: 1 });
const engine = project({ id: "engine", root: "/Users/ada/Code/engine", repo: "arfct/engine", product: "engine", listening: 1 });
const menagerie = { id: "menagerie", repo: "arfct/menagerie", destinations: ["github"] };
const other = { id: "loom", repo: "arfct/loom", destinations: ["github", "inbox"] };
const at = { local: web.root, hosted: menagerie.id };

/** @type {[string, any, any, string][]} */
const cases = [
  ["a served port with an agent listening", { projects: projectList([candidate(web, "port")], [web]) }, { local: at.local }, "detected"],
  ["a listening agent beats a hosted product", { projects: projectList([candidate(web, "port")], [web]), matches: [menagerie] }, { local: at.local }, "detected"],
  ["a hosted product beats a folder with no agent", { projects: projectList([candidate(idle, "port")], [idle]), matches: [menagerie] }, { hosted: at.hosted }, "detected"],
  ["a folder with no agent, and nothing hosted", { projects: projectList([candidate(idle, "port")], [idle]) }, { local: at.local }, "detected"],
  ["the port beats a listed origin", { projects: projectList([candidate(engine, "origin"), candidate(web, "port")], [web, engine]) }, { local: at.local }, "detected"],
  ["two worktrees list the origin", { projects: projectList([candidate(web, "origin"), candidate(tree, "origin")], [web, tree]), matches: [menagerie] }, null, "several"],
  ["a hosted product leads to its checkout", { projects: projectList([], [web, engine]), matches: [menagerie] }, { local: at.local }, "detected"],
  ["a hosted product with two checkouts", { projects: projectList([], [web, tree]), matches: [menagerie] }, { hosted: at.hosted }, "detected"],
  ["several hosted products", { matches: [menagerie, other] }, null, "several"],
  ["an embed script on the signed-in relay names one of them", { matches: [menagerie, other], hints: { embeds: [{ relay: RELAY, product: "loom" }] } }, { hosted: "loom" }, "detected"],
  ["an embed script on another relay counts for nothing", { matches: [menagerie, other], hints: { embeds: [{ relay: "https://evil.example", product: "loom" }] } }, null, "several"],
  ["an embed script can't name a product the relay didn't match", { readable: [other], hints: { embeds: [{ relay: RELAY, product: "loom" }] } }, null, ""],
  ["a meta tag selects nothing", { projects: projectList([], [web, engine]), readable: [menagerie], hints: { product: "engine" } }, null, ""],
  ["the last choice for the site beats detection", { projects: projectList([candidate(web, "port")], [web]), matches: [menagerie], remembered: { hosted: at.hosted } }, { hosted: at.hosted }, "remembered"],
  ["both, remembered", { projects: projectList([candidate(web, "port")], [web]), matches: [other], remembered: { local: web.root, hosted: "loom", adapter: "inbox" } }, { local: web.root, hosted: "loom", adapter: "inbox" }, "remembered"],
  ["nowhere, remembered", { projects: projectList([candidate(web, "port")], [web]), remembered: {} }, {}, "remembered"],
  ["a remembered folder that is gone", { projects: projectList([candidate(web, "port")], [web]), remembered: { local: "/Users/ada/Code/gone" } }, { local: at.local }, "detected"],
  ["nothing matches: the last destination used", { projects: projectList([], [web]), readable: [menagerie], last: { hosted: at.hosted } }, { hosted: at.hosted }, "last"],
  ["nothing at all", {}, null, ""],
];
for (const [name, input, choice, why] of cases) {
  test(`detection: ${name}`, () => {
    const found = detect({ relay: RELAY, ...input });
    assert.deepEqual([found.choice, found.why], [choice, why]);
  });
}

test("a meta tag orders the lists, after what matched", () => {
  const found = detect({ projects: projectList([candidate(web, "origin")], [tree, engine, web]), readable: [menagerie, other], hints: { product: "engine" } });
  assert.deepEqual(found.projects.map((p) => p.product), ["menagerie", "engine", "menagerie-fix"]);
  assert.deepEqual(detect({ readable: [menagerie, other], hints: { product: "loom" } }).products.map((p) => p.id), ["loom", "menagerie"]);
});

test("also send to: the other half of the pair, by product name or repo", () => {
  const both = detect({ projects: projectList([candidate(web, "port")], [web, engine]), matches: [menagerie], readable: [menagerie, other] });
  assert.deepEqual(partner(both, { local: web.root }), { hosted: "menagerie" });
  assert.deepEqual(partner(both, { hosted: "menagerie" }), { local: web.root });
  const byRepo = detect({ projects: projectList([], [project({ id: "web", product: "web" })]), readable: [menagerie] });
  assert.deepEqual(partner(byRepo, { hosted: "menagerie" }), { local: web.root });
  const none = detect({ projects: projectList([], [engine]), readable: [other] });
  assert.deepEqual(partner(none, { local: engine.root }), { hosted: undefined });
});

test("the protocol's resolve example is one listening project, served from its folder", () => {
  const { products } = JSON.parse(readFileSync(new URL("../../../fixtures/local/resolve.json", import.meta.url), "utf8"));
  const [found] = projectList(products, []);
  assert.deepEqual(found, { root: "/Users/ada/Code/menagerie", product: "menagerie", repo: "arfct/menagerie", link: undefined, registered: true, listening: 1, signals: ["port", "origin"] });
});
