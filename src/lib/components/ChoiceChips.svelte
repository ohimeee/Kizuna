<script lang="ts">
  // The options of a "pick any" filter as chips. `tri`: a tap includes, a second one excludes, a
  // third clears; each has its own icon, so they don't differ by colour alone.
  import Icon from "./Icon.svelte";
  import { nextPick, type Choice, type Pick } from "$lib/sourceFilters";

  let { choices, tri = false, onpick }: { choices: Choice[]; tri?: boolean; onpick: (key: Choice["key"], pick: Pick) => void } = $props();

  /** With more options than this there's a box to find one. */
  const FIND_FROM = 24;
  /** Chips drawn at a time (WTR-LAB has 900 tags). */
  const BATCH = 120;
  let find = $state("");
  let shown = $state(BATCH);
  const found = $derived.by(() => {
    const q = find.trim().toLowerCase();
    return q ? choices.filter((c) => c.label.toLowerCase().includes(q)) : choices;
  });
  const drawn = $derived(found.slice(0, shown));
  const said = (p: Pick) => (p === 1 ? (tri ? ", included" : "") : p === 2 ? ", excluded" : "");
</script>

{#if choices.length > FIND_FROM}
  <div class="find"><Icon name="search" size={20} /><input type="search" placeholder="Find in {choices.length}" aria-label="Find an option" bind:value={find} oninput={() => (shown = BATCH)} /></div>
{/if}
<div class="chips">
  {#each drawn as c, i (c.key)}
    {#if c.group && c.group !== drawn[i - 1]?.group}<div class="label-medium group">{c.group}</div>{/if}
    <button type="button" class="chip" class:in={c.pick === 1} class:out={c.pick === 2} aria-pressed={c.pick !== 0} aria-label="{c.label}{said(c.pick)}" onclick={() => onpick(c.key, nextPick(c.pick, tri))}>
      {#if c.pick}<Icon name={c.pick === 1 ? "check" : "remove"} size={16} />{/if}<span class="text">{c.label}</span>
    </button>
  {/each}
</div>
{#if !found.length}<p class="body-medium none">Nothing called “{find.trim()}”</p>{/if}
{#if found.length > shown}
  <button type="button" class="btn text more" onclick={() => (shown += BATCH)}>Show more ({found.length - shown} left)</button>
{/if}

<style>
  .find {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    margin-bottom: 12px;
    padding: 0 12px;
    border: 1px solid var(--outline-variant);
    border-radius: var(--radius-m);
    background: var(--surface-container-highest);
    color: var(--on-surface-variant);
  }
  .find:focus-within { outline: 2px solid var(--primary); outline-offset: -1px; }
  .find input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: none;
    outline: none;
    background: none;
    color: var(--on-surface);
    font-size: 16px;
  }
  .find input::placeholder { color: var(--on-surface-variant); }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  /* 22 px on both sides without an icon make up for the icon and its gap, so a tap doesn't change the
     width and the chips after it stay where they are. */
  .chip {
    gap: 6px;
    max-width: 100%;
    height: 40px;
    padding: 0 21px;
    color: var(--on-surface);
  }
  .chip.in, .chip.out {
    padding: 0 10px;
    border-color: transparent;
  }
  .chip.in { background: var(--secondary-container); color: var(--on-secondary-container); }
  .chip.out {
    border-color: var(--error);
    background: color-mix(in srgb, var(--error-container) 50%, transparent);
    color: var(--on-error-container);
  }
  .chip :global(.icon) { flex: none; }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .group {
    width: 100%;
    margin-top: 12px;
    color: var(--on-surface-variant);
  }
  .group:first-child { margin-top: 0; }
  .none { margin: 0; }
  .more {
    margin: 8px 0 -8px;
    padding: 0;
  }
</style>
