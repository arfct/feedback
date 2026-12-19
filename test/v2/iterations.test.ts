import { describe, expect, it } from "vitest";
import { compare, fixedComment, parseIteration, parseVerdict, statusPairs, verdictStatus, type Iteration, type ReportSummary } from "../../src/v2/iterations";

const iteration = (name: string, createdAt: number, previewUrl: string | null = null): Iteration =>
  ({ name, sha: null, branch: null, channel: null, previewUrl, notes: null, createdAt });

let n = 0;
const summary = (iterationName: string | null, status: string, fixedIn: string | null = null): ReportSummary =>
  ({ id: `r${++n}`, number: n, status, title: `Report ${n}`, iteration: iterationName, fixedIn });

const ID_A = "6f1c2a9e-3b7d-4c55-9a10-2e8f4d1b7c03";
const ID_B = "0b6d3c8a-1e2f-4a5b-8c7d-9e0f1a2b3c4d";

describe("compare", () => {
  const A = iteration("A", 1000);
  const B = iteration("B", 2000);
  const C = iteration("C", 3000);
  const registered = new Map([["A", 1000], ["B", 2000], ["C", 3000]]);

  it("sorts reports from A into fixed in B and still open", () => {
    const fixed = summary("A", "fixed", "B");
    const open = summary("A", "triaged");
    const result = compare(A, B, [fixed, open], registered);
    expect(result.fixed.map((r) => r.id)).toEqual([fixed.id]);
    expect(result.open.map((r) => r.id)).toEqual([open.id]);
    expect(result.new).toEqual([]);
    expect(result.verified).toEqual([]);
  });

  it("counts a fix in an iteration registered between from and to, not one after", () => {
    const early = summary("A", "fixed", "B");
    const late = summary("A", "fixed", "C");
    const result = compare(A, B, [early, late], registered);
    expect(result.fixed.map((r) => r.id)).toEqual([early.id]);
    expect(compare(A, C, [early, late], registered).fixed.map((r) => r.id)).toEqual([early.id, late.id]);
  });

  it("lists reports made against to as new, and verified fixes in to", () => {
    const fresh = summary("B", "new");
    const verified = summary("A", "verified", "B");
    const elsewhere = summary(null, "verified", "C");
    const result = compare(A, B, [fresh, verified, elsewhere], registered);
    expect(result.new.map((r) => r.id)).toEqual([fresh.id]);
    expect(result.verified.map((r) => r.id)).toEqual([verified.id]);
    expect(result.fixed.map((r) => r.id)).toEqual([verified.id]);
  });

  it("leaves declined and duplicate reports out of open", () => {
    const result = compare(A, B, [summary("A", "declined"), summary("A", "duplicate"), summary("A", "claimed"), summary("A", "fix_proposed")], registered);
    expect(result.open.map((r) => r.status)).toEqual(["claimed", "fix_proposed"]);
  });

  it("does not count a fixed_in on a report that was reopened", () => {
    expect(compare(A, B, [summary("A", "triaged", "B")], registered).fixed).toEqual([]);
  });
});

describe("parseIteration", () => {
  it("accepts a full registration and drops repeated fixes", () => {
    const parsed = parseIteration({ product: "menagerie", name: "2026-12-19.2", sha: "5264906", branch: "main", channel: "preview", previewUrl: "https://preview.menagerie.fyi", notes: "Save fix", fixes: [ID_A, ID_A, ID_B] });
    expect(parsed).toEqual({ ok: true, value: { product: "menagerie", name: "2026-12-19.2", sha: "5264906", branch: "main", channel: "preview", previewUrl: "https://preview.menagerie.fyi", notes: "Save fix", fixes: [ID_A, ID_B] } });
  });

  it("accepts the minimum", () => {
    expect(parseIteration({ product: "menagerie", name: "A" })).toMatchObject({ ok: true, value: { sha: null, fixes: [] } });
  });

  it.each([
    [{ name: "A" }, "/product"],
    [{ product: "menagerie", name: "a b" }, "/name"],
    [{ product: "menagerie", name: "x".repeat(65) }, "/name"],
    [{ product: "menagerie", name: "A", sha: "XYZ" }, "/sha"],
    [{ product: "menagerie", name: "A", channel: "nightly" }, "/channel"],
    [{ product: "menagerie", name: "A", previewUrl: "javascript:alert(1)" }, "/previewUrl"],
    [{ product: "menagerie", name: "A", fixes: ["7"] }, "/fixes/0"],
    [{ product: "menagerie", name: "A", fixes: "x" }, "/fixes"],
    [{ product: "menagerie", name: "A", extra: 1 }, "/extra"],
    [[], ""],
  ])("refuses %j at %s", (body, path) => {
    expect(parseIteration(body)).toMatchObject({ ok: false, path });
  });
});

describe("verdicts", () => {
  it("works moves to verified, broken back to triaged with the note", () => {
    const works = parseVerdict({ type: "verdict", verdict: "works" });
    expect(works).toEqual({ ok: true, value: { works: true, note: null } });
    const broken = parseVerdict({ type: "verdict", verdict: "broken", note: " Still grey. " });
    expect(broken).toEqual({ ok: true, value: { works: false, note: "Still grey." } });
    if (works.ok && broken.ok) {
      expect(verdictStatus(works.value)).toBe("verified");
      expect(verdictStatus(broken.value)).toBe("triaged");
    }
  });

  it("refuses anything else", () => {
    expect(parseVerdict({ verdict: "maybe" })).toMatchObject({ ok: false, path: "/verdict" });
    expect(parseVerdict({ verdict: "works", note: 7 })).toMatchObject({ ok: false, path: "/note" });
  });
});

describe("statusPairs", () => {
  it("pairs ids and tokens in order", () => {
    expect(statusPairs(`${ID_A},${ID_B}`, "st_1, st_2")).toEqual({ ok: true, value: [{ id: ID_A, token: "st_1" }, { id: ID_B, token: "st_2" }] });
  });

  it("needs one token per id", () => {
    expect(statusPairs(`${ID_A},${ID_B}`, "st_1")).toMatchObject({ ok: false });
    expect(statusPairs(null, null)).toMatchObject({ ok: false, path: "/ids" });
    expect(statusPairs("nope", "st_1")).toMatchObject({ ok: false, path: "/ids/0" });
  });
});

it("fixedComment names the iteration and its preview", () => {
  expect(fixedComment("ada", iteration("B", 1, "https://b.example.test"))).toBe("@ada this is fixed in B. Try it: https://b.example.test");
  expect(fixedComment("ada", iteration("B", 1))).toBe("@ada this is fixed in B.");
});
