<script lang="ts">
  // A top bar's search, Mihon-style: a search icon that turns the bar into a full-width field with
  // a back arrow. The page hides its title and other actions while `open`. Back (arrow, Escape or
  // Android's back via data-back-closes) closes it and clears the query.
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";

  let { value = $bindable(""), open = $bindable(false), placeholder = "Search" }: { value?: string; open?: boolean; placeholder?: string } = $props();
  let input: HTMLInputElement | undefined = $state();

  async function show() {
    open = true;
    await tick();
    input?.focus();
  }
  function close() {
    open = false;
    value = "";
  }
  function onKey(e: KeyboardEvent) {
    if (open && e.key === "Escape") close();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <div class="hs" data-back-closes>
    <button class="icon-btn" title="Close search" onclick={close}><Icon name="arrow_back" /></button>
    <input
      bind:this={input}
      class="hs-input body-large"
      type="search"
      enterkeyhint="search"
      {placeholder}
      bind:value
      onkeydown={(e) => e.key === "Enter" && input?.blur()}
    />
    {#if value}<button class="icon-btn" title="Clear" onclick={() => { value = ""; input?.focus(); }}><Icon name="close" /></button>{/if}
  </div>
{:else}
  <button class="icon-btn" title={placeholder} onclick={show}><Icon name="search" /></button>
{/if}

<style>
  .hs { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; margin-left: -8px; }
  .hs-input {
    flex: 1;
    min-width: 0;
    height: 48px;
    border: none;
    outline: none;
    background: none;
    color: var(--on-surface);
    font: inherit;
    padding: 0 4px;
  }
  .hs-input::placeholder { color: var(--on-surface-variant); }
  .hs-input::-webkit-search-cancel-button { display: none; }
</style>
