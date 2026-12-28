<script lang="ts">
  // A list of choices in a filter sheet: a row that folds out, with what's picked under its name. The
  // inside is only there while it's open, as a source can have hundreds of tags. `fixed`: a short
  // list, always open.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let { name, count = 0, summary = "", hint = "", fixed = false, children }: { name: string; count?: number; summary?: string; hint?: string; fixed?: boolean; children: Snippet } = $props();
  let open = $state(false);
</script>

<section class:open>
  {#if fixed}
    <h3 class="title-medium">{name}</h3>
  {:else}
    <button type="button" class="head" aria-expanded={open} onclick={() => (open = !open)}>
      <span class="names">
        <span class="title-medium">{name}</span>
        {#if summary && !open}<span class="body-medium summary">{summary}</span>{/if}
      </span>
      {#if count}<span class="label-large count" aria-label="{count} set">{count}</span>{/if}
      <span class="arrow"><Icon name="keyboard_arrow_down" /></span>
    </button>
  {/if}
  {#if fixed || open}
    <div class="body">
      {#if hint}<p class="body-small">{hint}</p>{/if}
      {@render children()}
    </div>
  {/if}
</section>

<style>
  section { border-top: 1px solid var(--outline-variant); }
  section:first-child { border-top: none; }
  /* The line of the next section and the end of the sheet come right after a row. */
  section + :global(section) { margin-top: -16px; }
  section:last-child { margin-bottom: -16px; }
  section:first-child { margin-top: -16px; }
  h3 {
    margin: 0;
    padding: 16px 0 10px;
    color: var(--on-surface);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 60px;
    padding: 8px 0;
    border: none;
    border-radius: var(--radius-s);
    background: none;
    color: var(--on-surface);
    text-align: left;
  }
  .names {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .summary {
    overflow: hidden;
    color: var(--on-surface-variant);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count { color: var(--primary); }
  .arrow {
    display: grid;
    flex: none;
    color: var(--on-surface-variant);
    transition: transform 150ms var(--ease);
  }
  .open .arrow { transform: rotate(180deg); }
  .body { padding-bottom: 20px; }
  p {
    margin: 0 0 12px;
    color: var(--on-surface-variant);
  }
  @media (prefers-reduced-motion: reduce) {
    .arrow { transition: none; }
  }
</style>
