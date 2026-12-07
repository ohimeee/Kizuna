<script lang="ts">
  // Moving in from the old Kizuna (mounted once in the layout; see legacyImport.svelte.ts).
  import Dialog from "./Dialog.svelte";
  import { legacyImport as li } from "$lib/legacyImport.svelte";

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const r = $derived(li.result);
  const busy = $derived(li.phase === "moving" || li.phase === "extensions");
  const novelMissing = $derived(r?.missingSources.filter((m) => m.kind === "novel") ?? []);
</script>

<Dialog bind:open={li.open} title={li.phase === "failed" ? "Couldn't move your library" : "Welcome to the new Kizuna"} width={440}>
  {#if li.phase === "failed"}
    <p>Something went wrong reading the old app's library: {li.error}</p>
    <p class="body-small muted">Nothing was lost: the old data is still on your phone. Restart Kizuna to try again.</p>
  {:else if li.phase === "moving" || !r}
    <p class="row"><span class="spinner" aria-hidden="true"></span>Moving your library from the old Kizuna…</p>
  {:else}
    <p>
      Everything from the old app is here: {plural(r.novels, "novel")} and {r.manga} manga, with
      {plural(r.chapters, "chapter")}, {plural(r.history, "history entry", "history entries")}, your categories,
      reading progress, notes and settings.
    </p>
    {#if r.novelSourcesInstalled || li.extensionsInstalled}
      <p class="body-small muted">
        Installed {[r.novelSourcesInstalled && plural(r.novelSourcesInstalled, "novel source"), li.extensionsInstalled && plural(li.extensionsInstalled, "manga extension")].filter(Boolean).join(" and ")} your library uses.
      </p>
    {/if}
    {#if li.phase === "extensions"}
      <p class="row body-small"><span class="spinner" aria-hidden="true"></span>Installing the manga extensions your library uses…</p>
    {/if}
    {#if !busy && (li.stillMissing.length || novelMissing.length)}
      <p class="body-small muted">
        These sources couldn't be installed. Their titles are in your library and will open once you install them in
        Browse (novels) or Browse → Manga → Extensions:
      </p>
      <ul class="missing">
        {#each novelMissing as m}<li><span>{m.name}</span><span class="muted body-small">novel</span></li>{/each}
        {#each li.stillMissing as name}<li><span>{name}</span><span class="muted body-small">manga</span></li>{/each}
      </ul>
    {/if}
  {/if}
  {#snippet actions()}
    <button class="btn" disabled={busy} onclick={() => (li.open = false)}>{busy ? "Please wait…" : "Start reading"}</button>
  {/snippet}
</Dialog>

<style>
  .row { display: flex; align-items: center; gap: 12px; }
  .spinner { width: 18px; height: 18px; flex: none; border-radius: 50%; border: 2px solid var(--outline-variant); border-top-color: var(--primary); animation: spin 0.9s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .missing { list-style: none; margin: 8px 0 0; padding: 0; max-height: 220px; overflow: auto; }
  .missing li { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; }
</style>
