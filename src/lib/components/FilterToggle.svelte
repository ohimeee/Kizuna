<script lang="ts">
  // A single yes/no filter as a row with a switch, or with `tri` as Any / Only / Not.
  import type { Pick } from "$lib/sourceFilters";

  let { name, pick, tri = false, onpick }: { name: string; pick: Pick; tri?: boolean; onpick: (pick: Pick) => void } = $props();
  const STATES: [Pick, string][] = [[0, "Any"], [1, "Only"], [2, "Not"]];
  const id = $props.id();
</script>

{#if tri}
  <div class="row" role="radiogroup" aria-labelledby={id}>
    <span class="body-large name" {id}>{name}</span>
    <div class="seg">
      {#each STATES as [p, label] (p)}
        <label class="label-large"><input type="radio" name={id} checked={pick === p} onchange={() => onpick(p)} /><span class:any={p === 0} class:not={p === 2}>{label}</span></label>
      {/each}
    </div>
  </div>
{:else}
  <label class="row">
    <span class="body-large name">{name}</span>
    <input type="checkbox" role="switch" checked={pick === 1} onchange={(e) => onpick(e.currentTarget.checked ? 1 : 0)} />
    <span class="switch"></span>
  </label>
{/if}

<style>
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 48px;
    color: var(--on-surface);
  }
  label { cursor: pointer; }
  .name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  /* The same switch as in More. */
  .switch {
    position: relative;
    flex: none;
    width: 52px;
    height: 32px;
    border: 2px solid var(--outline);
    border-radius: 16px;
    background: var(--surface-container-highest);
    transition: background 150ms;
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 6px;
    left: 6px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--outline);
    transition: all 150ms var(--ease);
  }
  input:checked + .switch { background: var(--primary); border-color: var(--primary); }
  input:checked + .switch::after { left: 22px; top: 2px; width: 24px; height: 24px; background: var(--on-primary); }
  .seg {
    display: flex;
    flex: none;
    height: 40px;
    border: 1px solid var(--outline-variant);
    border-radius: var(--radius-m);
    background: var(--surface-container-highest);
  }
  .seg label { display: flex; }
  .seg span {
    display: grid;
    place-items: center;
    min-width: 48px;
    padding: 0 10px;
    border-radius: 11px;
    color: var(--on-surface-variant);
  }
  .seg input:checked + span { background: var(--secondary-container); color: var(--on-secondary-container); }
  .seg input:checked + .any { background: color-mix(in srgb, var(--on-surface) 12%, transparent); color: var(--on-surface); }
  .seg input:checked + .not { background: color-mix(in srgb, var(--error-container) 50%, transparent); box-shadow: 0 0 0 1px var(--error); color: var(--on-error-container); }
  input:focus-visible + span { outline: 2px solid var(--primary); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) {
    .switch, .switch::after { transition: none; }
  }
</style>
