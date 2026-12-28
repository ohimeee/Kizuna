<script lang="ts">
  // A Mihon extension's filters, drawn from the list it gives (FilterNode). Changes the states in
  // `nodes`, which is the sheet's own copy. `defaults`: the same list as the extension made it.
  // `inGroup`: the inside of a group, where a list of checkboxes is chips and not rows of switches.
  import ChoiceChips from "./ChoiceChips.svelte";
  import FilterField from "./FilterField.svelte";
  import FilterSection from "./FilterSection.svelte";
  import FilterToggle from "./FilterToggle.svelte";
  import Icon from "./Icon.svelte";
  import Select from "./Select.svelte";
  import Self from "./FilterNodes.svelte";
  import { changedFilters, filterBlocks, pickSummary, SHORT_LIST, TRI_HINT, type FilterNode, type Pick } from "$lib/sourceFilters";

  let { nodes = $bindable(), defaults, inGroup = false }: { nodes: FilterNode[]; defaults: FilterNode[]; inGroup?: boolean } = $props();

  // By place, as chips can share a name.
  function pick(i: number, p: Pick) {
    const n = nodes[i];
    if (n.type === "check") n.state = p === 1;
    else if (n.type === "tri") n.state = p;
  }
  const picked = (n: FilterNode): Pick => (n.type === "tri" ? n.state : n.type === "check" && n.state ? 1 : 0);
  const base = (i: number) => (defaults[i]?.type === nodes[i]?.type && defaults[i]?.name === nodes[i]?.name ? defaults[i] : undefined);
  const inside = (i: number) => {
    const b = base(i);
    return b?.type === "group" ? b.state : [];
  };
  const isChoice = (n: FilterNode) => n.type === "check" || n.type === "tri";
  /** What a closed group has set: its picks by name, or for a group of fields what was changed. */
  const summary = (list: FilterNode[], was: FilterNode[]) =>
    list.every(isChoice) ? pickSummary(list.map((n) => ({ label: n.name, pick: picked(n) }))) : changedFilters(list, was).map((f) => f.label).join(", ");
  /** "Default" only when the extension starts without an order: others don't expect none. */
  function sortOptions(i: number, values: string[]) {
    const b = base(i);
    const none = b?.type === "sort" && !b.state;
    return [...(none ? [[-1, "Default"] as const] : []), ...values.map((v, k) => [k, v] as const)];
  }
</script>

<div class="nodes">
  {#each filterBlocks(nodes) as b (b.from)}
    {#if b.kind === "choices"}
      {#if b.nodes.length === 1 || (!inGroup && b.nodes.length <= SHORT_LIST)}
        <div>
          {#each b.nodes as n, k (k)}
            <FilterToggle name={n.name} pick={picked(n)} tri={b.tri} onpick={(p) => pick(b.from + k, p)} />
          {/each}
        </div>
      {:else}
        <div><ChoiceChips tri={b.tri} onpick={(k, p) => pick(Number(k), p)} choices={b.nodes.map((n, k) => ({ key: b.from + k, label: n.name, pick: picked(n) }))} /></div>
      {/if}
    {:else if b.node.type === "header"}
      {#if b.node.name.trim()}<p class="body-medium">{b.node.name}</p>{/if}
    {:else if b.node.type === "separator"}
      <hr />
    {:else if b.node.type === "group"}
      {@const g = b.node}
      {#if g.state.length}
        <FilterSection name={g.name} count={changedFilters(g.state, inside(b.from)).length} summary={summary(g.state, inside(b.from))}
          fixed={g.state.length <= SHORT_LIST} hint={g.state.length > 1 && g.state.every((n) => n.type === "tri") ? TRI_HINT : ""}>
          <Self bind:nodes={g.state} defaults={inside(b.from)} inGroup />
        </FilterSection>
      {/if}
    {:else if b.node.type === "text"}
      {@const t = b.node}
      <FilterField name={t.name}><input class="text-field" aria-label={t.name} bind:value={t.state} /></FilterField>
    {:else if b.node.type === "select"}
      {@const s = b.node}
      <FilterField name={s.name}><Select title={s.name} value={s.state} onchange={(v) => (s.state = v)} options={s.values.map((v, k) => [k, v] as const)} /></FilterField>
    {:else if b.node.type === "sort"}
      {@const s = b.node}
      <FilterField name={s.name}>
        <Select title={s.name} value={s.state?.index ?? -1} options={sortOptions(b.from, s.values)}
          onchange={(v) => (s.state = v < 0 ? null : { index: v, ascending: s.state?.ascending ?? false })} />
        {#if s.state}
          {@const way = s.state.ascending ? "Ascending" : "Descending"}
          <button type="button" class="square" aria-label={way} title={way} onclick={() => s.state && (s.state.ascending = !s.state.ascending)}>
            <Icon name={s.state.ascending ? "arrow_upward" : "arrow_downward"} size={20} />
          </button>
        {/if}
      </FilterField>
    {/if}
  {/each}
</div>

<style>
  .nodes {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  p {
    margin: 0;
    color: var(--on-surface-variant);
  }
  hr {
    width: 100%;
    margin: 0;
    border: none;
    border-top: 1px solid var(--outline-variant);
  }
</style>
