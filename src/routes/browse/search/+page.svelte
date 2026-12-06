<script lang="ts">
  // Global search: one query sent to every installed source of a kind (novels or manga), results
  // in a row per source, like Mihon. Sources with results come first; ones without collapse into
  // a line at the bottom. A new search drops the old one's late answers.
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { onMount, tick, untrack } from "svelte";
  import { api, errorText, type BrowseItem } from "$lib/api";
  import CoverCard from "$lib/components/CoverCard.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { sources } from "$lib/sources.svelte";
  import { settings } from "$lib/settings.svelte";
  import { mangaApi, mangaImage, mangaSourceFilter, type CachedSource } from "$lib/manga";
  import { hasMihon } from "$lib/platform";

  /** At most this many sources are searched at once (some sites are slow). */
  const PARALLEL = 5;

  type Row = { id: string; name: string; lang: string; state: "waiting" | "loading" | "done" | "error"; items: BrowseItem[]; error?: string };

  let kind = $state<"novels" | "manga">(page.url.searchParams.get("kind") === "manga" ? "manga" : "novels");
  let query = $state(page.url.searchParams.get("q") ?? "");
  let searched = $state("");
  let rows = $state<Row[]>([]);
  let cached = $state<Record<string, CachedSource>>({});
  let generation = 0;
  let input: HTMLInputElement | undefined = $state();

  onMount(async () => {
    if (!sources.loaded) await sources.refresh();
    if (hasMihon) cached = await mangaApi.sourcesCached().catch(() => ({}));
    // Opened without a kind (text shared from another app): search manga when that's all there is.
    if (!page.url.searchParams.get("kind") && targets().length === 0) {
      kind = "manga";
      await tick(); // let the kind effect pass first (nothing searched yet), then search once
    }
    if (query.trim()) run();
    else input?.focus();
  });

  /** The sources one search goes to, A-Z within the kind. */
  function targets(): { id: string; name: string; lang: string }[] {
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    if (kind === "manga" && hasMihon) {
      const shown = mangaSourceFilter(cached, settings.values.mangaLanguages);
      return Object.entries(cached)
        .filter(([, s]) => shown(s))
        .map(([id, s]) => ({ id, name: s.name, lang: s.lang }))
        .sort(byName);
    }
    const want = kind === "manga" ? "manga" : "novel";
    return sources.valid.filter((s) => (s.kind ?? "novel") === want).map((s) => ({ id: s.id, name: s.name, lang: s.lang })).sort(byName);
  }

  async function searchOne(row: Row, q: string, gen: number) {
    row.state = "loading";
    try {
      const res =
        kind === "manga" && hasMihon
          ? await mangaApi.browse(row.id, "search", 1, q)
          : await api.sourceBrowse(row.id, { kind: "search", query: q, filters: {} }, 1);
      if (gen !== generation) return;
      row.items = res.novels;
      row.state = "done";
    } catch (e) {
      if (gen !== generation) return;
      row.error = errorText(e);
      row.state = "error";
    }
  }

  async function run() {
    const q = query.trim();
    if (!q) return;
    const gen = ++generation;
    searched = q;
    rows = targets().map((t) => ({ ...t, state: "waiting", items: [] }));
    // Keep the URL in step, so going back to this page shows the same search.
    goto(`?kind=${kind}&q=${encodeURIComponent(q)}`, { replaceState: true, keepFocus: true, noScroll: true });
    let next = 0;
    const worker = async () => {
      while (gen === generation && next < rows.length) await searchOne(rows[next++], q, gen);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
  }

  function submit(e: Event) {
    e.preventDefault();
    input?.blur(); // closes the phone keyboard
    run();
  }

  // A new ?q= from outside (more text shared while this page is open) starts that search.
  $effect(() => {
    const q = page.url.searchParams.get("q") ?? "";
    untrack(() => {
      if (q && searched && q !== searched) {
        query = q;
        run();
      }
    });
  });

  // Switching Novels/Manga searches the other kind with the same words.
  $effect(() => {
    void kind;
    untrack(() => {
      if (searched) run();
    });
  });

  const withResults = $derived(rows.filter((r) => r.state === "done" && r.items.length > 0));
  const pending = $derived(rows.filter((r) => r.state === "waiting" || r.state === "loading"));
  const empty = $derived(rows.filter((r) => (r.state === "done" && r.items.length === 0) || r.state === "error"));
  const moreHref = (r: Row) =>
    (kind === "manga" && hasMihon ? `/browse/manga/${r.id}` : `/browse/${r.id}`) + `?q=${encodeURIComponent(searched)}`;
  const cover = (r: Row, n: BrowseItem) => (kind === "manga" && hasMihon ? mangaImage(r.id, n.cover) : n.cover);
</script>

<div class="screen">
  <header class="top-bar">
    <button class="icon-btn" title="Back" onclick={() => history.back()}><Icon name="arrow_back" /></button>
    <form class="search-form" onsubmit={submit}>
      <input bind:this={input} class="text-field search" type="search" enterkeyhint="search" placeholder="Search all sources" bind:value={query} />
    </form>
  </header>
  <div class="kinds">
    <button class="chip" class:selected={kind === "novels"} onclick={() => (kind = "novels")}><Icon name="menu_book" size={16} />Novels</button>
    <button class="chip" class:selected={kind === "manga"} onclick={() => (kind = "manga")}><Icon name="auto_stories" size={16} />Manga</button>
    {#if rows.length}
      <span class="progress body-small muted">{rows.length - pending.length} / {rows.length} sources</span>
    {/if}
  </div>

  <div class="scroll">
    {#if !searched}
      <div class="empty"><Icon name="travel_explore" size={48} /><div class="body-large">Search every installed source at once</div></div>
    {:else if rows.length === 0}
      <div class="empty">
        <div class="face">(・o・;)</div>
        <div class="body-large">No {kind === "manga" ? "manga" : "novel"} sources installed</div>
        <a class="btn tonal" href="/browse?kind={kind}"><Icon name="extension" size={18} />Get sources</a>
      </div>
    {:else}
      {#each withResults as r (r.id)}
        <section>
          <a class="src" href={moreHref(r)}>
            <span class="title-small">{r.name}</span>
            <span class="label-small muted">{r.lang.toUpperCase()}</span>
            <span class="spacer"></span>
            <Icon name="chevron_right" />
          </a>
          <div class="strip">
            {#each r.items as n (n.url)}
              <div class="cell"><CoverCard href="/novel/{n.id}" title={n.title} cover={cover(r, n)} inLibrary={n.favorite} /></div>
            {/each}
          </div>
        </section>
      {/each}
      {#each pending as r (r.id)}
        <section>
          <div class="src"><span class="title-small">{r.name}</span><span class="label-small muted">{r.lang.toUpperCase()}</span></div>
          <div class="strip loading"><div class="spinner small"></div></div>
        </section>
      {/each}
      {#if empty.length}
        <div class="none body-small muted">
          No results in {empty.map((r) => (r.state === "error" ? `${r.name} (failed)` : r.name)).join(", ")}
        </div>
      {/if}
    {/if}
  </div>
</div>

<style>
  .search-form { flex: 1; display: flex; }
  .search { flex: 1; width: auto; }
  .kinds { display: flex; align-items: center; gap: 8px; padding: 0 16px 8px; flex: none; }
  .progress { margin-left: auto; }
  section { padding: 4px 0 8px; }
  .src {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px 4px 20px;
    color: var(--on-surface);
  }
  .spacer { flex: 1; }
  .strip {
    display: flex;
    gap: 2px;
    overflow-x: auto;
    padding: 0 14px;
    scrollbar-width: none;
    overscroll-behavior-x: contain;
  }
  .strip::-webkit-scrollbar { display: none; }
  .cell { flex: none; width: 112px; }
  .strip.loading { height: 60px; align-items: center; padding-left: 20px; }
  .spinner.small { width: 22px; height: 22px; border-width: 3px; }
  .none { padding: 12px 20px 24px; }
  .empty :global(.icon) { color: var(--on-surface-variant); }
</style>
