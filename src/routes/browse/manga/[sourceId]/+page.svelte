<script lang="ts">
  import { goBack } from "$lib/androidBack";
  // One manga source: Popular / Latest / Search. Infinite scroll.
  import { page } from "$app/state";
  import { errorText, type BrowseItem } from "$lib/api";
  import CoverCard from "$lib/components/CoverCard.svelte";
  import CoverSkeleton from "$lib/components/CoverSkeleton.svelte";
  import { settings } from "$lib/settings.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import FilterNodes from "$lib/components/FilterNodes.svelte";
  import FilterSheet from "$lib/components/FilterSheet.svelte";
  import { changedFilters, countChanged, filterStates, type FilterNode } from "$lib/sourceFilters";
  import { isAndroid } from "$lib/platform";
  import { LOCAL_SOURCE_ID, mangaApi, mangaCover, type CachedSource } from "$lib/manga";
  import { toast } from "$lib/components/Toasts.svelte";
  import { onMount, untrack } from "svelte";
  import type { Snapshot } from "./$types";
  import { restoreScrollTop } from "$lib/scrollRestore";

  const sourceId = $derived(page.params.sourceId ?? "");
  let source = $state<CachedSource | null>(null);

  type Tab = "popular" | "latest" | "search";
  // ?q= (from global search's "more" link) opens straight into a search.
  const startQuery = page.url.searchParams.get("q") ?? "";
  let query = $state(startQuery);
  let tab = $state<Tab>(startQuery ? "search" : page.url.searchParams.get("tab") === "latest" ? "latest" : "popular");
  let items = $state<BrowseItem[]>([]);
  let pageNo = $state(0);
  let hasNext = $state(true);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let generation = 0;

  // The extension's own search filters (Android). `defaults` is the list as the extension makes it,
  // `applied` the one with your changes (null = none), `draft` the open sheet's copy.
  let defaults = $state.raw<FilterNode[]>([]);
  let applied = $state.raw<FilterNode[] | null>(null);
  let draft = $state<FilterNode[]>([]);
  let showFilters = $state(false);
  const hasFilters = $derived(defaults.some((n) => n.type !== "header" && n.type !== "separator"));
  const activeFilters = $derived(applied ? countChanged(applied, defaults) : 0);
  const drafted = $derived(showFilters ? changedFilters(draft, defaults) : []);
  /** Some extensions say "press Reset to load the genres": that has to work with nothing set too. */
  const resetLoads = $derived(defaults.some((n) => n.type === "header" && /reset/i.test(n.name)));

  /** Asks the extension for its list again: some fetch their genres first and have them the next time. */
  async function loadFilters() {
    if (!isAndroid || isLocal) return;
    const id = sourceId;
    try {
      const list = await mangaApi.filters(id);
      if (id !== sourceId || JSON.stringify(list) === JSON.stringify(defaults)) return;
      const untouched = !drafted.length;
      defaults = list;
      if (showFilters && untouched) draft = structuredClone(list);
    } catch (e) {
      console.warn("filters", e); // the source still browses and searches without them
    }
  }
  function openFilters() {
    draft = structuredClone(applied ?? defaults);
    showFilters = true;
    if (!applied) loadFilters();
  }
  function resetFilters() {
    draft = structuredClone(defaults);
    loadFilters();
  }
  function applyFilters() {
    const changed = drafted.length > 0;
    showFilters = false;
    applied = changed ? ($state.snapshot(draft) as FilterNode[]) : null;
    // Nothing picked and nothing typed: back to the plain list.
    if (!changed && !query.trim()) {
      if (tab === "search") tab = "popular";
      return;
    }
    // With something typed, the change of tab loads the results by itself (the effect below).
    const loads = tab !== "search" && !!query.trim();
    tab = "search";
    if (!loads) reset();
  }

  // The local source (Android) reads a folder the user chooses; until one is chosen the page
  // explains the layout instead of loading. undefined = not known yet.
  const isLocal = $derived(sourceId === LOCAL_SOURCE_ID);
  let folder = $state<string | null | undefined>(undefined);

  onMount(async () => {
    loadFilters();
    source = (await mangaApi.sourcesCached())[sourceId] ?? null;
    if (isLocal) {
      folder = await mangaApi.localFolder().catch(() => null);
      if (folder && !items.length) reset();
    }
  });

  async function chooseFolder() {
    try {
      const name = await mangaApi.pickLocalFolder();
      if (!name) return;
      folder = name;
      reset();
    } catch (e) {
      toast(errorText(e));
    }
  }

  function reset() {
    generation++;
    // A new list (tab switch, search) starts at the top, not at the old list's scroll offset.
    if (scrollEl) scrollEl.scrollTop = 0;
    items = [];
    pageNo = 0;
    hasNext = true;
    error = null;
    loading = false;
    loadMore();
  }

  async function loadMore() {
    if (loading || !hasNext || !sourceId || (isLocal && !folder)) return;
    loading = true;
    const gen = generation;
    let added = 0;
    try {
      const res = await mangaApi.browse(sourceId, tab, pageNo + 1, tab === "search" ? query.trim() : undefined, tab === "search" && applied ? filterStates(applied) : undefined);
      if (gen !== generation) return;
      const seen = new Set(items.map((i) => i.url));
      const fresh = res.novels.filter((n) => !seen.has(n.url));
      // A fling that began before the skeleton locked scrolling can still have moved the list.
      if (!items.length && scrollEl) scrollEl.scrollTop = 0;
      items.push(...fresh);
      added = fresh.length;
      pageNo += 1;
      hasNext = res.hasNextPage && res.novels.length > 0;
    } catch (e) {
      if (gen === generation) error = errorText(e);
    } finally {
      if (gen === generation) {
        loading = false;
        // A page that doesn't fill the screen (a big or full-screen window) leaves the sentinel
        // in view, and the observer only fires when visibility changes: keep filling.
        if (sentinelVisible && hasNext && added > 0 && !error) setTimeout(loadMore, 0);
      }
    }
  }

  // Back from a title: the list, its paging and the scroll position come back as they were,
  // instead of reloading page 1 at the top.
  let scrollEl: HTMLElement | undefined = $state();
  let restoredKey: string | null = null;
  type Saved = { tab: Tab; query: string; items: BrowseItem[]; pageNo: number; hasNext: boolean; top: number; defaults?: FilterNode[]; applied?: FilterNode[] | null };
  export const snapshot: Snapshot<Saved> = {
    capture: () => ({ tab, query, items: $state.snapshot(items) as BrowseItem[], pageNo, hasNext, top: scrollEl?.scrollTop ?? 0, defaults, applied }),
    restore: (s) => {
      if (!s?.items?.length) return;
      generation++; // drops the page-1 load that mounting started
      restoredKey = `${sourceId}|${s.tab}`;
      setTimeout(() => (restoredKey = null), 0);
      tab = s.tab;
      query = s.query;
      if (!defaults.length) defaults = s.defaults ?? [];
      applied = s.applied ?? null;
      items = s.items;
      pageNo = s.pageNo;
      hasNext = s.hasNext;
      loading = false;
      error = null;
      restoreScrollTop(scrollEl, s.top);
    },
  };

  $effect(() => {
    const id = sourceId;
    const t = tab;
    if (restoredKey === `${id}|${t}`) return void (restoredKey = null);
    if (id && (t !== "search" || untrack(() => query.trim()))) untrack(reset);
  });

  function submitSearch(e: Event) {
    e.preventDefault();
    if (!query.trim() && !activeFilters) return;
    tab = "search";
    reset();
  }

  let sentinel: HTMLElement | undefined = $state();
  let sentinelVisible = false;
  $effect(() => {
    if (!sentinel) return;
    const io = new IntersectionObserver((entries) => {
      sentinelVisible = entries[0].isIntersecting;
      if (sentinelVisible) loadMore();
    }, { rootMargin: "800px" });
    io.observe(sentinel);
    return () => io.disconnect();
  });
</script>

{#snippet localSetup()}
  <div class="empty local">
    <div class="face">(・o・)</div>
    <div class="body-large">{folder ? `No series in “${folder}”` : "Read manga from your phone"}</div>
    <div class="body-medium muted how">
      Choose a folder with one folder per series. Each chapter is a folder of images or a
      <b>.cbz</b>, <b>.zip</b> or <b>.epub</b> file. A <b>cover.jpg</b> and a Mihon
      <b>details.json</b> in a series folder are used too. Mihon's own <b>local</b> folder works as it is.
    </div>
    <pre class="tree body-small">Manga/
  Series name/
    cover.jpg
    Chapter 1.cbz
    Chapter 2/
      001.jpg</pre>
    <button class="btn" onclick={chooseFolder}><Icon name="folder" size={18} />{folder ? "Choose another folder" : "Choose folder"}</button>
  </div>
{/snippet}

<div class="screen">
  <header class="top-bar">
    <button class="icon-btn" title="Back" onclick={goBack}><Icon name="arrow_back" /></button>
    <h1>{source?.name ?? "Source"} {#if source && !isLocal}<span class="muted body-medium">{source.lang.toUpperCase()}</span>{/if}</h1>
    <form class="search" onsubmit={submitSearch}>
      <input class="text-field" placeholder="Search {source?.name ?? ''}" bind:value={query} />
    </form>
    {#if isLocal && folder}
      <button class="icon-btn" title="Change folder ({folder})" onclick={chooseFolder}><Icon name="folder" /></button>
    {/if}
    {#if source?.baseUrl}
      <a class="icon-btn" href={source.baseUrl} target="_blank" rel="noreferrer" title="Open site in browser"><Icon name="open_in_new" /></a>
    {/if}
  </header>

  <div class="chips">
    <button class="chip" class:selected={tab === "popular"} onclick={() => (tab = "popular")}><Icon name={isLocal ? "sort_by_alpha" : "favorite"} size={18} />{isLocal ? "A–Z" : "Popular"}</button>
    {#if source?.supportsLatest !== false}
      <button class="chip" class:selected={tab === "latest"} onclick={() => (tab = "latest")}><Icon name={isLocal ? "schedule" : "new_label"} size={18} />{isLocal ? "Recently added" : "Latest"}</button>
    {/if}
    {#if hasFilters}
      <button class="chip" class:selected={activeFilters > 0} onclick={openFilters}><Icon name="filter_list" size={18} />Filter{activeFilters ? ` (${activeFilters})` : ""}</button>
    {/if}
    {#if tab === "search" && query}<span class="chip selected"><Icon name="search" size={18} />{query}</span>{/if}
  </div>

  {#if hasFilters}
    <FilterSheet bind:open={showFilters} set={drafted} canReset={resetLoads} onreset={resetFilters} onapply={applyFilters}>
      <FilterNodes bind:nodes={draft} {defaults} />
    </FilterSheet>
  {/if}

  <div class="scroll" class:locked={loading && !items.length} bind:this={scrollEl}>
    {#if items.length}
      <div class="grid">
        {#each settings.values.browseHideInLibrary ? items.filter((n) => !n.favorite) : items as n (n.url)}
          <CoverCard href="/novel/{n.id}" title={n.title} cover={mangaCover(sourceId, n.cover)} inLibrary={n.favorite} />
        {/each}
      </div>
    {/if}
    {#if isLocal && folder === null}
      {@render localSetup()}
    {:else if error}
      <div class="empty">
        <div class="face">(╥﹏╥)</div>
        <div class="error-text">{error}</div>
        <button class="btn tonal" onclick={() => { error = null; loadMore(); }}><Icon name="refresh" size={18} />Retry</button>
      </div>
    {:else if loading && !items.length}
      <CoverSkeleton />
    {:else if loading}
      <div class="loading"><div class="spinner"></div></div>
    {:else if !items.length && !hasNext && isLocal && tab !== "search"}
      {@render localSetup()}
    {:else if !items.length && !hasNext}
      <div class="empty"><div class="face">(・_・;)</div><div>No results found</div></div>
    {/if}
    <div bind:this={sentinel} class="sentinel"></div>
  </div>
</div>

<style>
  /* Only the skeleton is showing: scrolling it would leave the results at that offset. */
  .scroll.locked { overflow: hidden; }
  .search { display: flex; margin-left: auto; }
  .search .text-field { width: min(360px, 40vw); }
  .chips { display: flex; gap: 8px; padding: 0 24px 12px; flex-wrap: wrap; flex: none; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--cover-min, 150px), 1fr)); gap: 4px; padding: 0 20px 20px; }
  .loading { display: grid; place-items: center; gap: 8px; padding: 32px; }
  .error-text { max-width: 640px; word-break: break-word; white-space: pre-line; }
  .sentinel { height: 1px; }
  .local .how { max-width: 460px; text-align: center; line-height: 1.5; }
  .local .tree { margin: 4px 0 8px; padding: 10px 14px; border-radius: 12px; background: var(--surface-container-high); text-align: left; }
</style>
