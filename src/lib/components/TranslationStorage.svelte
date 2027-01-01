<script lang="ts">
  // More, Data and storage, "Translation downloads": what each translator has on the phone, to delete or
  // to add to. Also opened from the novel reader's Translate sheet.
  import { onMount } from "svelte";
  import Dialog from "./Dialog.svelte";
  import Icon from "./Icon.svelte";
  import { api, errorText } from "$lib/api";
  import { languageName, languages } from "$lib/reader/translate.svelte";
  import { translations } from "$lib/translations.svelte";

  let { open = $bindable(false), onchange }: { open: boolean; onchange?: () => void } = $props();

  let stored = $state<Awaited<ReturnType<typeof api.translateStorage>> | null>(null);
  let error = $state<string | null>(null);
  let adding = $state(false);
  const of = (kind: string) => (stored ?? []).filter((s) => s.kind === kind);
  const text = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
  const pair = (name: string) => name.split("_") as [string, string];
  const total = $derived((stored ?? []).filter((s) => s.kind !== "chapters").reduce((n, s) => n + s.size, 0));
  const missing = $derived((languages.all ?? []).filter((l) => !l.here).map((l) => ({ ...l, name: languageName(l.code) })).sort((a, b) => a.name.localeCompare(b.name)));

  async function refresh() {
    try {
      stored = await api.translateStorage();
      await languages.refresh(languages.from);
    } catch (e) {
      error = errorText(e);
    }
    onchange?.();
    void translations.refresh();
  }
  onMount(() => void refresh());

  async function act(work: () => Promise<unknown>) {
    error = null;
    try {
      await work();
    } catch (e) {
      error = errorText(e);
    }
    await refresh();
  }
  let sure = $state(false);
  let why = $state(false);
  function deleteAll() {
    sure = false;
    return act(async () => {
      for (const s of (stored ?? []).filter((x) => x.kind !== "chapters")) await api.translateStorageDelete(s.name);
    });
  }
  const percent = $derived(`${Math.round(languages.progress * 100)}%`);
</script>

{#snippet row(title: string, note: string, size: number, name: string)}
  <div class="row">
    <span class="what"><span class="body-large">{title}</span><span class="body-small">{note}{note ? " · " : ""}{text(size)}</span></span>
    <button class="icon-btn" title="Delete {title}" disabled={!!languages.downloading} onclick={() => act(() => api.translateStorageDelete(name))}><Icon name="delete" size={20} /></button>
  </div>
{/snippet}

<Dialog bind:open title={adding ? "Add a language" : "Translation downloads"}>
  {#if adding}
    <div class="list">
      {#each missing as l (l.code)}
        <button class="row pick" onclick={() => { adding = false; act(() => languages.download(l.code)); }}><span class="body-large">{l.name}</span><span class="body-small">{text(l.size)}</span></button>
      {/each}
    </div>
    <button class="btn text" onclick={() => (adding = false)}>Back</button>
  {:else if stored}
    {#each of("chapters") as s (s.name)}
      <h3 class="label-large">Translated chapters</h3>
      {@render row("All chapters", "Their downloads stay", s.size, s.name)}
    {/each}
    {#if languages.high?.offered || of("high").length}
      <h3 class="label-large">High quality</h3>
      {#each of("high") as s (s.name)}{@render row("Hy-MT3", "Every language", s.size, s.name)}
      {:else}
        <div class="row">
          <span class="what"><span class="body-large">Not downloaded</span><span class="body-small">Every language · {text(languages.high?.size ?? 0)}</span></span>
          {#if languages.downloading === "high"}<span class="body-small">{percent}</span>
          {:else}<button class="icon-btn" title="Download High quality" disabled={!!languages.downloading} onclick={() => act(() => languages.download("high"))}><Icon name="download" size={20} /></button>{/if}
        </div>
      {/each}
    {/if}

    <h3 class="label-large">Fast</h3>
    {#each of("fast") as s (s.name)}{@render row(languageName(pair(s.name)[1]), `From ${languageName(pair(s.name)[0])}`, s.size, s.name)}{/each}
    {#if languages.downloading && languages.downloading !== "high"}
      <div class="row"><span class="body-large">{languageName(languages.downloading)}</span><span class="body-small">Downloading… {percent}</span></div>
    {:else}
      <button class="row pick add" disabled={!missing.length || !!languages.downloading} onclick={() => (adding = true)}><Icon name="add" size={20} /><span class="body-large">Add a language</span></button>
    {/if}

    {#each of("pages") as s (s.name)}
      <h3 class="label-large">Manga pages</h3>
      <div class="row">
        <span class="what">
          <span class="with-info"><span class="body-large">Page reader</span><button class="icon-btn small-info" class:on={why} title="What is the page reader?" aria-expanded={why} onclick={() => (why = !why)}><Icon name="info" size={18} /></button></span>
          <span class="body-small">{text(s.size)}</span>
        </span>
        <button class="icon-btn" title="Delete Page reader" disabled={!!languages.downloading} onclick={() => act(() => api.translateStorageDelete(s.name))}><Icon name="delete" size={20} /></button>
      </div>
      {#if why}<p class="why body-medium">Finds the speech bubbles on a manga page and reads the words in them. Fast and High quality both need it for manga; novels don't. If you delete it, it's downloaded again the next time you translate manga.</p>{/if}
    {/each}
    {#each of("part") as s, i (s.name)}
      {#if !i}<h3 class="label-large">Unfinished</h3>{/if}
      {@render row("Stopped download", "Carries on when you download again", s.size, s.name)}
    {/each}
    {#if !total}<p class="total body-small">Nothing downloaded yet</p>
    {:else if sure}
      <div class="sure" role="alert">
        <span class="body-medium">Delete Fast, High quality and everything else here? You can download it again.</span>
        <div><button class="btn text" onclick={() => (sure = false)}>Cancel</button><button class="btn danger" onclick={deleteAll}>Delete all</button></div>
      </div>
    {:else}<button class="btn text all" disabled={!!languages.downloading} onclick={() => (sure = true)}><Icon name="delete" size={18} />Delete all · {text(total)}</button>{/if}
  {:else if !error}<div class="spinner small"></div>{/if}
  {#if error}<p class="err body-small" role="alert">{error}</p>{/if}
</Dialog>

<style>
  h3 { margin: 16px 0 0; color: var(--primary); }
  h3:first-child { margin-top: 0; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 56px; color: var(--on-surface); text-align: left; }
  .row .body-small { color: var(--on-surface-variant); }
  .what { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .with-info { display: flex; align-items: center; gap: 2px; }
  .small-info { width: 36px; height: 36px; margin: -6px 0; color: var(--on-surface-variant); }
  .small-info.on { color: var(--primary); }
  .why { margin: 4px 0 0; padding: 10px 14px; border-radius: var(--radius-m); background: var(--surface-container-highest); color: var(--on-surface); }
  .pick { min-height: 48px; padding: 0; border: none; background: none; }
  .add { justify-content: flex-start; color: var(--primary); }
  .add:disabled { opacity: 0.4; }
  .total { margin: 16px 0 0; }
  .all { display: flex; margin: 16px auto 0; color: var(--error); }
  .sure { margin-top: 16px; padding: 12px 16px; border-radius: var(--radius-m); background: var(--surface-container-highest); color: var(--on-surface); }
  .sure > div { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
  .danger { background: var(--error); color: var(--on-error); }
  .err { color: var(--error); }
</style>
