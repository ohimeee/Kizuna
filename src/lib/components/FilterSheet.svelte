<script lang="ts">
  // The filter sheet of a source: what's set as a row of chips under the title and the buttons at the
  // bottom stay in place, the filters scroll between them. Both Browse pages fill it.
  import { tick, type Snippet } from "svelte";
  import Dialog from "./Dialog.svelte";
  import Icon from "./Icon.svelte";
  import type { SetFilter } from "$lib/sourceFilters";

  let {
    open = $bindable(false),
    set,
    canReset = false,
    onreset,
    onapply,
    children,
  }: { open: boolean; set: SetFilter[]; /** Reset does something even with nothing set. */ canReset?: boolean; onreset: () => void; onapply: () => void; children: Snippet } = $props();

  let row = $state<HTMLElement>();
  async function remove(f: SetFilter, i: number) {
    f.clear();
    // The chip that had the focus is gone: on to the one that took its place.
    await tick();
    const left = row?.querySelectorAll("button");
    if (left?.length) left[Math.min(i, left.length - 1)].focus({ preventScroll: true });
  }
</script>

<Dialog bind:open title="Filter">
  {#snippet header()}
    <!-- Always there, so the first pick doesn't push the filters down under the finger. -->
    <div class="set" role="group" aria-label="Filters set" bind:this={row}>
      {#each set as f, i (f.id)}
        <button type="button" class="label-large" class:not={f.not} aria-label="Remove {f.label}" onclick={() => remove(f, i)}>
          <span class="text">{f.label}</span><Icon name="close" size={16} />
        </button>
      {:else}
        <span class="body-medium none">Nothing set yet</span>
      {/each}
    </div>
  {/snippet}
  <div class="list">{@render children()}</div>
  {#snippet actions()}
    <button type="button" class="btn text" disabled={!set.length && !canReset} onclick={onreset}>Reset</button>
    <button type="button" class="btn show" onclick={onapply}>Show results</button>
  {/snippet}
</Dialog>

<style>
  .set {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 48px;
    margin: -12px -24px 0;
    padding: 0 24px 8px;
    overflow-x: auto;
    scrollbar-width: none;
    /* Fades out at the sides, where more can be scrolled to. */
    mask-image: linear-gradient(to right, transparent, #000 24px calc(100% - 24px), transparent);
  }
  .set::-webkit-scrollbar { display: none; }
  .set button {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    max-width: 240px;
    height: 36px;
    padding: 0 8px 0 12px;
    border: none;
    border-radius: var(--radius-s);
    background: var(--secondary-container);
    color: var(--on-secondary-container);
    white-space: nowrap;
  }
  /* As its chip in the list (ChoiceChips.svelte). */
  .set .not {
    background: color-mix(in srgb, var(--error-container) 50%, transparent);
    box-shadow: inset 0 0 0 1px var(--error);
    color: var(--on-error-container);
  }
  .set button:focus-visible { outline-offset: -2px; }
  .set :global(.icon) { flex: none; }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .none { color: var(--on-surface-variant); }
  .list {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px 0;
  }
  .show {
    flex: 1;
    height: 48px;
    border-radius: 24px;
  }
  .btn.text { height: 48px; }
</style>
