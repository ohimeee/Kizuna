import { describe, expect, it } from "vitest";
import { changedFilters, countChanged, filterBlocks, filterStates, nextPick, parsePicks, pickSummary, setFilters, withPick, type FilterNode } from "./sourceFilters";

describe("novel filter strings", () => {
  it("reads included and excluded values", () => {
    expect([...parsePicks("a,!b, c")]).toEqual([["a", 1], ["b", 2], ["c", 1]]);
    expect(parsePicks("").size).toBe(0);
    expect(parsePicks(undefined).size).toBe(0);
  });
  it("sets, changes and clears one value", () => {
    expect(withPick("", "a", 1)).toBe("a");
    expect(withPick("a", "b", 2)).toBe("a,!b");
    expect(withPick("a,!b", "a", 2)).toBe("!a,!b");
    expect(withPick("a,!b", "b", 0)).toBe("a");
    expect(withPick("a", "a", 0)).toBe("");
  });
  it("steps through the states of a tap", () => {
    expect([0, 1, 2].map((p) => nextPick(p as 0 | 1 | 2, true))).toEqual([1, 2, 0]);
    expect([0, 1].map((p) => nextPick(p as 0 | 1, false))).toEqual([1, 0]);
  });
});

describe("a novel plugin's set filters", () => {
  const defs = [
    { id: "sort", name: "Sort", options: [{ label: "Popular", value: "pop" }] },
    { id: "genre", name: "Genre", type: "tri" as const, options: [{ label: "Action", value: "a" }, { label: "Horror", value: "h" }] },
    { id: "author", name: "Author", type: "text" as const, options: [] },
  ];
  it("lists every pick and clears one at a time", () => {
    const values: Record<string, string> = { sort: "pop", genre: "a,!h", author: " Oda " };
    const set = () => setFilters(defs, values, (id, v) => (values[id] = v));
    expect(set().map((s) => s.label)).toEqual(["Sort: Popular", "Action", "Not Horror", "Author: Oda"]);
    set()[1].clear();
    expect(values.genre).toBe("!h");
    set().forEach((s) => s.clear());
    expect(set()).toEqual([]);
  });
  it("sums a list up", () => {
    expect(pickSummary([{ label: "Action", pick: 2 }, { label: "Drama", pick: 0 }, { label: "Horror", pick: 1 }])).toBe("Not Action, Horror");
    expect(pickSummary([])).toBe("");
  });
});

describe("extension filters", () => {
  const list = (): FilterNode[] => [
    { type: "header", name: "Ignored with a search" },
    { type: "select", name: "Type", values: ["All", "Manga"], state: 0 },
    { type: "text", name: "Author", state: "" },
    { type: "sort", name: "Sort", values: ["Views", "New"], state: { index: 0, ascending: false } },
    { type: "group", name: "Genres", state: [{ type: "tri", name: "Action", state: 0 }, { type: "tri", name: "Horror", state: 0 }] },
    { type: "check", name: "Finished", state: true },
  ];
  const changed = () => {
    const l = list();
    (l[1] as { state: number }).state = 1;
    (l[3] as { state: unknown }).state = { index: 0, ascending: true };
    (l[4] as { state: { state: number }[] }).state[1].state = 2;
    (l[5] as { state: boolean }).state = false;
    return l;
  };
  it("counts what differs from the defaults, also when a default is on", () => {
    expect(countChanged(list(), list())).toBe(0);
    expect(countChanged(changed(), list())).toBe(4);
  });
  it("finds a filter by name when the list moved", () => {
    expect(countChanged(changed(), [{ type: "text", name: "New", state: "" }, ...list()])).toBe(4);
    expect(countChanged([{ type: "tri", name: "Gone", state: 1 }, { type: "tri", name: "Gone too", state: 0 }], [])).toBe(1);
  });
  it("names what's set, and puts one back", () => {
    const l = changed();
    l.push({ type: "group", name: "Year", state: [{ type: "text", name: "From", state: "1999" }] });
    const set = changedFilters(l, list());
    expect(set.map((s) => s.label)).toEqual(["Type: Manga", "Sort: Views, ascending", "Not Horror", "Finished: off", "Year, From: 1999"]);
    expect(new Set(set.map((s) => s.id)).size).toBe(5);
    set.forEach((s) => s.clear());
    expect(countChanged(l, list())).toBe(0);
  });
  it("sends states without the option lists", () => {
    expect(filterStates(changed())).toEqual([
      { type: "header", name: "Ignored with a search" },
      { type: "select", name: "Type", state: 1 },
      { type: "text", name: "Author", state: "" },
      { type: "sort", name: "Sort", state: { index: 0, ascending: true } },
      { type: "group", name: "Genres", state: [{ type: "tri", name: "Action", state: 0 }, { type: "tri", name: "Horror", state: 2 }] },
      { type: "check", name: "Finished", state: false },
    ]);
  });
  it("draws runs of checkboxes and of tri-states together", () => {
    const b = filterBlocks([
      { type: "check", name: "a", state: false }, { type: "check", name: "b", state: false },
      { type: "tri", name: "c", state: 0 }, { type: "text", name: "d", state: "" }, { type: "check", name: "e", state: false },
    ]);
    expect(b.map((x) => [x.kind, x.from])).toEqual([["choices", 0], ["choices", 2], ["node", 3], ["choices", 4]]);
  });
  it("keeps separators only between fields", () => {
    const text = (name: string): FilterNode => ({ type: "text", name, state: "" });
    const line: FilterNode = { type: "separator", name: "" };
    const b = filterBlocks([line, { type: "header", name: "h" }, line, text("a"), line, text("b"), line, { type: "group", name: "g", state: [] }, line]);
    expect(b.map((x) => (x.kind === "node" ? x.node.type : x.kind))).toEqual(["header", "text", "separator", "text", "group"]);
  });
});
