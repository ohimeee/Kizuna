<script lang="ts">
  // A labelled field of a filter sheet. Text boxes, pickers and the button beside them all get the
  // same height, corners and border here.
  import type { Snippet } from "svelte";

  let { name, children }: { name: string; children: Snippet } = $props();
</script>

<div class="field">
  <span class="label-medium" aria-hidden="true">{name}</span>
  <div class="row">{@render children()}</div>
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .row :global(:is(.sel-pill, .text-field, .square)) {
    height: 48px;
    border: 1px solid var(--outline-variant);
    border-radius: var(--radius-m);
    background: var(--surface-container-highest);
    color: var(--on-surface);
  }
  .row :global(:is(.sel-pill, .text-field)) {
    flex: 1;
    min-width: 0;
    padding: 0 16px;
    font-size: 16px;
    font-weight: 400;
  }
  .row :global(.sel-pill) {
    justify-content: space-between;
    padding-right: 12px;
  }
  .row :global(.text-field::placeholder) { color: var(--on-surface-variant); }
  .row :global(.square) {
    display: grid;
    flex: none;
    place-items: center;
    width: 48px;
    padding: 0;
  }
</style>
