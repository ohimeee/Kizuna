<script lang="ts">
  import type { Snippet } from "svelte";
  import { isAndroid } from "$lib/platform";
  import { sheetDrag } from "$lib/sheetDrag";

  let {
    open = $bindable(false),
    title,
    children,
    header,
    corner,
    actions,
    width = 400,
  }: {
    open: boolean;
    title: string;
    children: Snippet;
    /** Stays in place between the title and the scrolling content; hairlines then mark where that begins and ends. */
    header?: Snippet;
    /** A button at the end of the title's row. */
    corner?: Snippet;
    actions?: Snippet;
    width?: number;
  } = $props();

  function onKey(e: KeyboardEvent) {
    if (!open || e.key !== "Escape") return;
    // A picker opened from this dialog closes by itself first.
    const all = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    if (isAndroid && el && all[all.length - 1] !== el) return;
    open = false;
  }
  let el = $state<HTMLElement>();
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" onclick={() => (open = false)}>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="dialog" bind:this={el} style:width="{width}px" use:sheetDrag={() => (open = false)} onclick={(e) => e.stopPropagation()} role="dialog" tabindex="-1" aria-modal="true" aria-label={title}>
      {#if corner}<div class="title-row"><h2 class="title-large">{title}</h2>{@render corner()}</div>
      {:else}<h2 class="title-large">{title}</h2>{/if}
      {#if header}{@render header()}{/if}
      <div class="content body-medium" class:framed={!!header}>{@render children()}</div>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 500;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.4);
    animation: fade 150ms;
  }
  .dialog {
    max-width: calc(100vw - 48px);
    max-height: calc(100vh - 48px);
    max-height: calc(100dvh - 48px - var(--safe-top) - var(--safe-bottom));
    display: flex;
    flex-direction: column;
    padding: 24px;
    border-radius: var(--radius-xl);
    background: var(--surface-container-high);
    color: var(--on-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    animation: pop 200ms var(--ease);
  }
  h2 {
    margin: 0 0 16px;
  }
  .title-row { display: flex; align-items: center; justify-content: space-between; margin: -8px -12px 8px 0; }
  .title-row h2 { margin: 0; }
  .content {
    min-height: 0; /* lets the content shrink and scroll inside the dialog's max-height */
    overflow-y: auto;
    color: var(--on-surface-variant);
  }
  /* To the sides of the sheet, so the lines and the scrollbar sit at its edges. */
  .content.framed {
    margin: 0 -24px;
    padding: 0 24px;
    border: solid var(--outline-variant);
    border-width: 1px 0;
    overscroll-behavior-y: contain;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 24px;
  }
  .framed + .actions { margin-top: 16px; }
  /* Only the content gives way when the sheet is full. */
  .dialog:has(> .framed)::before,
  .dialog:has(> .framed) > :not(.framed) { flex: none; }
  @keyframes fade { from { opacity: 0; } }
  @keyframes pop { from { opacity: 0; transform: scale(0.95); } }

  /* Phones: a bottom sheet (full width, slides up, above the home indicator). */
  @media (max-width: 600px) {
    .scrim {
      place-items: end stretch;
    }
    /* A header row that scrolls sideways doesn't widen the sheet. */
    .scrim:has(.framed) {
      grid-template-columns: minmax(0, 1fr);
    }
    .dialog {
      width: auto !important;
      max-width: none;
      max-height: calc(100dvh - 48px - var(--safe-top));
      padding: 12px 24px calc(24px + var(--safe-bottom));
      border-radius: var(--radius-xl) var(--radius-xl) 0 0;
      animation: sheet 260ms var(--ease);
    }
    .dialog::before {
      content: "";
      align-self: center;
      width: 32px;
      height: 4px;
      margin-bottom: 16px;
      border-radius: 2px;
      background: var(--on-surface-variant);
      opacity: 0.4;
    }
    .actions {
      flex-wrap: wrap;
    }
  }
  @keyframes sheet { from { transform: translateY(100%); } }
  @media (prefers-reduced-motion: reduce) {
    .dialog { animation: none; }
  }
</style>
