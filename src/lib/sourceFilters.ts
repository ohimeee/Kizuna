// Search filters of a source, for the filter sheets in Browse. Two kinds:
//   * a Mihon extension's filters (FilterNode): a list whose items can be groups, sent back whole
//     with their states (src-tauri/plugins/kizuna-mihon, Filters.kt);
//   * a novel plugin's (FilterDef in api.ts): one string per filter.
import type { FilterDef } from "./api";

/** 0 = not set, 1 = include, 2 = exclude (Mihon's TriState values). */
export type Pick = 0 | 1 | 2;

/** Lists up to this long are always open. */
export const SHORT_LIST = 6;
export const TRI_HINT = "Tap to include, tap again to exclude";

export type FilterNode =
  | { type: "header"; name: string }
  | { type: "separator"; name: string }
  | { type: "select"; name: string; values: string[]; state: number }
  | { type: "text"; name: string; state: string }
  | { type: "check"; name: string; state: boolean }
  | { type: "tri"; name: string; state: Pick }
  | { type: "sort"; name: string; values: string[]; state: { index: number; ascending: boolean } | null }
  | { type: "group"; name: string; state: FilterNode[] };

/** One option of a list of choices (ChoiceChips.svelte). `key` is what a change reports. */
export interface Choice {
  key: string | number;
  label: string;
  group?: string;
  pick: Pick;
}

// ---- novel plugins: "a,b" (multi) and "a,!b" (tri, "!" = exclude) ----------------------------

export function parsePicks(value: string | undefined): Map<string, Pick> {
  const out = new Map<string, Pick>();
  for (const part of (value ?? "").split(",")) {
    const v = part.trim();
    if (v.startsWith("!")) out.set(v.slice(1), 2);
    else if (v) out.set(v, 1);
  }
  return out;
}

/** `value` with one option set to `pick`; the rest keep their order. */
export function withPick(value: string | undefined, option: string, pick: Pick): string {
  const picks = parsePicks(value);
  if (pick === 0) picks.delete(option);
  else picks.set(option, pick);
  return [...picks].map(([v, p]) => (p === 2 ? `!${v}` : v)).join(",");
}

/** What a tap does: on / off, or with `tri` include, then exclude, then off. */
export const nextPick = (pick: Pick, tri: boolean): Pick => (tri ? (((pick + 1) % 3) as Pick) : pick ? 0 : 1);

// ---- Mihon extensions ------------------------------------------------------------------------

/** The node a state belongs to in another copy of the list: same place, or the same name when the
 *  extension's list changed meanwhile (genres it had to fetch first). */
function twin(node: FilterNode, i: number, list: FilterNode[]): FilterNode | undefined {
  const same = (n: FilterNode | undefined) => n?.type === node.type && n.name === node.name;
  return same(list[i]) ? list[i] : list.find(same);
}

/** Something set in a filter sheet, for the row of chips under its title. */
export interface SetFilter {
  /** Tells it apart from the others; for a Mihon filter its place in the list ("4.1"). */
  id: string;
  label: string;
  /** It leaves titles out. */
  not: boolean;
  clear: () => void;
}

/** The filters that differ from the extension's own defaults; `clear` puts one back (in `nodes`). */
export function changedFilters(nodes: FilterNode[], defaults: FilterNode[], at = "", group = ""): SetFilter[] {
  return nodes.flatMap((node, i): SetFilter[] => {
    if (node.type === "header" || node.type === "separator") return [];
    const id = at + i;
    const base = twin(node, i, defaults);
    if (node.type === "group") return changedFilters(node.state, base?.type === "group" ? base.state : [], `${id}.`, node.name);
    const was = base && "state" in base ? base.state : node.type === "text" ? "" : node.type === "check" ? false : node.type === "sort" ? null : 0;
    if (JSON.stringify(node.state) === JSON.stringify(was)) return [];
    const clear = () => void ((node as { state: unknown }).state = structuredClone(was));
    return [{ id, label: label(node, group), not: node.type === "tri" && node.state === 2, clear }];
  });
}

/** Inside a group ("Year"), a field's own name ("From") says too little. */
function label(node: FilterNode, group: string): string {
  const name = group ? `${group}, ${node.name}` : node.name;
  switch (node.type) {
    case "check": return node.state ? node.name : `${node.name}: off`; // it was on by default
    case "tri": return node.state === 2 ? `Not ${node.name}` : node.state ? node.name : `${node.name}: any`;
    case "text": return `${name}: ${node.state.trim() || "empty"}`;
    case "select": return `${name}: ${node.values[node.state] ?? node.state}`;
    case "sort": return node.state ? `${name}: ${node.values[node.state.index] ?? ""}, ${node.state.ascending ? "ascending" : "descending"}` : `${name}: default`;
    default: return name;
  }
}

export const countChanged = (nodes: FilterNode[], defaults: FilterNode[]) => changedFilters(nodes, defaults).length;

/** What's set in a novel plugin's filters, one entry per picked option. `clear` gets the new values. */
export function setFilters(defs: FilterDef[], values: Record<string, string>, change: (id: string, value: string) => void): SetFilter[] {
  return defs.flatMap((f): SetFilter[] => {
    const value = (values[f.id] ?? "").trim();
    if (!value) return [];
    const name = (v: string) => f.options.find((o) => o.value === v)?.label ?? v;
    if (f.type === "multi" || f.type === "tri") {
      return [...parsePicks(value)].map(([v, p]) => ({ id: `${f.id}.${v}`, label: p === 2 ? `Not ${name(v)}` : name(v), not: p === 2, clear: () => change(f.id, withPick(value, v, 0)) }));
    }
    return [{ id: f.id, label: `${f.name}: ${f.type === "text" ? value : name(value)}`, not: false, clear: () => change(f.id, "") }];
  });
}

/** One line for a closed list: what's picked in it. */
export function pickSummary(choices: { label: string; pick: Pick }[]): string {
  const text = choices.filter((c) => c.pick).slice(0, 12).map((c) => (c.pick === 2 ? `not ${c.label}` : c.label)).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What goes to the extension: every node's place, name and state, without the option lists. */
export function filterStates(nodes: FilterNode[]): unknown[] {
  return nodes.map((n) => {
    if (n.type === "header" || n.type === "separator") return { type: n.type, name: n.name };
    return { type: n.type, name: n.name, state: n.type === "group" ? filterStates(n.state) : n.state };
  });
}

/** A list cut into what is drawn together: a run of checkboxes or tri-states is one set of chips. */
export type FilterBlock = { kind: "choices"; tri: boolean; from: number; nodes: FilterNode[] } | { kind: "node"; from: number; node: FilterNode };

export function filterBlocks(nodes: FilterNode[]): FilterBlock[] {
  const out: FilterBlock[] = [];
  nodes.forEach((node, i) => {
    // Groups have their own lines and headers their own space: a separator only shows between fields.
    if (node.type === "separator" && [nodes[i - 1], nodes[i + 1]].some((n) => !n || ["header", "separator", "group"].includes(n.type))) return;
    if (node.type !== "check" && node.type !== "tri") return void out.push({ kind: "node", from: i, node });
    const tri = node.type === "tri";
    const last = out[out.length - 1];
    if (last?.kind === "choices" && last.tri === tri) last.nodes.push(node);
    else out.push({ kind: "choices", tri, from: i, nodes: [node] });
  });
  return out;
}
