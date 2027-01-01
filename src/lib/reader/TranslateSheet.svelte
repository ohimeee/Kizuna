<script lang="ts">
  // The novel reader's Translate button (Android): pick a language, download it once, and the
  // novel's chapters open translated until it's turned off here.
  import { onMount } from "svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import TranslationStorage from "$lib/components/TranslationStorage.svelte";
  import { errorText } from "$lib/api";
  import { settings } from "$lib/settings.svelte";
  import { baseLanguage, languageName, languages } from "./translate.svelte";

  let { open = $bindable(false), source, on, onturn, chapters = 0, manga = false }: {
    open: boolean;
    /** The language the novel is written in. */
    source: string;
    on: boolean;
    onturn: (on: boolean) => void;
    /** From the chapter list: how many chapters are to be translated now. */
    chapters?: number;
    manga?: boolean;
  } = $props();

  let error = $state<string | null>(null);
  onMount(() => {
    languages.refresh(source, manga).catch((e) => (error = errorText(e)));
  });

  const options = $derived((languages.all ?? []).map((l) => [l.code, languageName(l.code)] as const).sort((a, b) => a[1].localeCompare(b[1])));
  // Until one is picked: the phone's own language.
  const to = $derived.by(() => {
    const own = baseLanguage(navigator.language);
    return [settings.values.translateTo, own].find((l) => languages.get(l)) ?? "";
  });
  const high = $derived(settings.values.translateQuality === "high" && languages.highFor(to));
  const here = $derived(languages.here(to, high));
  /** High quality is here but not the small translator that's shown first. */
  const smallMissing = $derived(!chapters && high && here && settings.values.translateFastFirst && !languages.get(to)?.here);
  const megabytes = (l: string) => Math.round((languages.get(l)?.size ?? 0) / 1e6);

  async function start() {
    error = null;
    const target = to;
    try {
      // High quality with Fast first needs the language's small translator as well.
      const small = !chapters && high && settings.values.translateFastFirst && !languages.get(target)?.here;
      if (manga) await (here || languages.downloadPages(target, high));
      else if (!here || small) await (high ? languages.download("high", target) : languages.download(target));
      await settings.set("translateTo", target);
      onturn(true);
      open = false;
    } catch (e) {
      error = `Couldn't download it: ${errorText(e)}`;
    }
  }

  async function pick(l: string) {
    picking = false;
    find = "";
    await settings.set("translateTo", l);
    // While it's on, a language that still has to be downloaded waits for the button.
    if (on && !here) onturn(false);
  }

  async function pickQuality(q: "fast" | "high") {
    await settings.set("translateQuality", q);
    if (on && !here) onturn(false);
  }

  async function remove(l: string) {
    error = null;
    try {
      await languages.remove(l);
      if (on && l === to) onturn(false);
    } catch (e) {
      error = errorText(e);
    }
  }

  // The language list replaces the sheet's content while picking; the ones on the phone come first.
  let picking = $state(false);
  let info = $state(false);
  let storage = $state(false);
  const gigabytes = $derived(`${((languages.high?.size ?? 0) / 1e9).toFixed(1)} GB`);
  let find = $state("");
  const found = $derived(options.filter(([, n]) => n.toLowerCase().includes(find.trim().toLowerCase())));
  const groups = $derived([
    { title: "On this phone", here: true, list: found.filter(([l]) => languages.get(l)?.here) },
    { title: "To download", here: false, list: found.filter(([l]) => !languages.get(l)?.here) },
  ].filter((g) => g.list.length));
</script>

{#snippet search()}
  <div class="find">
    <button class="icon-btn" title="Back" onclick={() => { picking = false; find = ""; }}><Icon name="arrow_back" /></button>
    <input class="text-field" type="search" placeholder="Find a language" aria-label="Find a language" bind:value={find} />
  </div>
{/snippet}

{#snippet about()}
  <button class="icon-btn" title={info ? "Back" : "About translation"} aria-pressed={info} onclick={() => (info = !info)}><Icon name={info ? "close" : "info"} /></button>
{/snippet}

<Dialog bind:open title={picking ? "Translate to" : info ? "About translation" : chapters ? `Translate ${chapters} chapter${chapters === 1 ? "" : "s"}` : "Translate"} header={picking ? search : undefined} corner={picking ? undefined : about}>
  {#if picking}
    <div class="langs">
      {#each groups as g (g.title)}
        <h3 class="label-large">{g.title}</h3>
        {#each g.list as [l, name] (l)}
          <div class="lang" class:on={l === to}>
            <button class="name body-large" onclick={() => pick(l)}><span>{name}</span>{#if l === to}<Icon name="check" size={20} />{/if}</button>
            {#if g.here}
              <button class="icon-btn" title="Delete {name}" disabled={!!languages.downloading} onclick={() => remove(l)}><Icon name="delete" size={20} /></button>
            {:else}<span class="size body-small">{megabytes(l)} MB</span>{/if}
          </div>
        {/each}
      {:else}
        <p class="nothing">No language called "{find.trim()}"</p>
      {/each}
    </div>
  {:else if info}
    <dl>
      <dt>Fast</dt>
      <dd>A chapter in seconds. Mozilla's translator, {to ? `${megabytes(to)} MB` : "about 25 MB"} per language.</dd>
      {#if languages.highFor(to)}
        <dt>High quality</dt>
        <dd>More accurate, but a chapter can take several minutes and it uses more battery. Tencent's Hy-MT3, {gigabytes} once for every language.</dd>
        <dt>Show Fast first</dt>
        <dd>Read the fast translation right away; the better one takes its place where you're not looking. Off: you see the original until High quality is ready.</dd>
        <dt>Several at once</dt>
        <dd>High quality works on four parts together, up to twice as fast in all. It takes more memory and battery: turn it off if your phone gets hot or slow.</dd>
      {/if}
      <dt>Private and offline</dt>
      <dd>Everything is translated on your phone. Names and jokes can come out wrong.</dd>
    </dl>
    <button class="btn tonal remove" onclick={() => (storage = true)}><Icon name="storage" size={18} />Manage downloads</button>
  {:else}
    <div class="pair">
      <div class="side"><span class="label-medium">From</span><span class="title-medium">{languageName(source)}</span></div>
      <Icon name="chevron_right" size={24} />
      <button class="side to" disabled={!options.length || !!languages.downloading} onclick={() => (picking = true)}>
        <span class="label-medium">To</span>
        <span class="title-medium"><span class="ellipsis">{to ? languageName(to) : "Choose"}</span><Icon name="keyboard_arrow_down" size={20} /></span>
      </button>
    </div>

    {#if languages.highFor(to)}
      <div class="quality" role="radiogroup" aria-label="Quality">
        {#each [["fast", "Fast", "Ready in seconds"], ["high", "High quality", "More accurate"]] as const as [q, label, note] (q)}
          {@const here = languages.here(to, q === "high")}
          <button role="radio" aria-checked={(q === "high") === high} class:on={(q === "high") === high} disabled={!!languages.downloading} onclick={() => pickQuality(q)}>
            <span class="q-name">{label}</span>
            {#if here}<span class="q-state here" title="On this phone"><Icon name="check_circle" size={18} fill /></span>
            {:else}<span class="q-state">{q === "high" ? gigabytes : `${megabytes(to)} MB`}<Icon name="download" size={16} /></span>{/if}
            <span class="note-line">{note}</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if high && !chapters}
      <label class="first-fast">
        <span class="body-large">Show Fast first</span>
        <input type="checkbox" role="switch" checked={settings.values.translateFastFirst} onchange={(e) => settings.set("translateFastFirst", e.currentTarget.checked)} />
        <span class="switch"></span>
      </label>
    {/if}
    {#if high}
      <label class="first-fast">
        <span class="two"><span class="body-large">Several at once</span><span class="body-small">Faster, but can slow down or heat up weaker phones</span></span>
        <input type="checkbox" role="switch" checked={settings.values.translateSeveral} onchange={(e) => settings.set("translateSeveral", e.currentTarget.checked)} />
        <span class="switch"></span>
      </label>
    {/if}
    {#if chapters}<p class="batch">Chapters that aren't on your phone are downloaded too. Your phone can get warm: many chapters are best translated while it charges.</p>{/if}
    {#if on && here && !chapters}
      <button class="btn tonal main" onclick={() => { onturn(false); open = false; }}>Show original</button>
    {:else}
      {@const percent = Math.round(languages.progress * 100)}
      {#if languages.downloading}
        <!-- Fills up from the left; the words change colour where it has. -->
        <div class="btn main filling" role="progressbar" aria-valuenow={percent} aria-label="Downloading">
          Downloading… {percent}%
          <span aria-hidden="true" style:clip-path="inset(0 {100 - languages.progress * 100}% 0 0)">Downloading… {percent}%</span>
        </div>
      {:else}<button class="btn main" disabled={!languages.all} onclick={() => (to ? start() : (picking = true))}>
        {#if !to}Choose a language{:else if !here}<Icon name="download" size={18} />Download {high ? `High quality · ${gigabytes}` : `Fast ${languageName(to)} · ${megabytes(to)} MB`}{:else if smallMissing}<Icon name="download" size={18} />Download Fast {languageName(to)} · {megabytes(to)} MB{:else}Translate with {high ? "High quality" : "Fast"}{/if}
      </button>{/if}
    {/if}
    {#if error}<p class="note err" role="alert">{error}</p>{/if}
  {/if}
</Dialog>

{#if storage}<TranslationStorage bind:open={storage} onchange={() => { if (on && !here) onturn(false); }} />{/if}

<style>
  .batch { margin: 0 0 16px; color: var(--on-surface-variant); font-size: 13px; }
  .pair {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
  }
  .side {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    height: 68px;
    padding: 0 16px;
    border: 1px solid var(--outline-variant);
    border-radius: var(--radius-m);
    background: none;
    color: var(--on-surface-variant);
    text-align: left;
  }
  .side .title-medium { display: flex; align-items: center; justify-content: space-between; color: var(--on-surface); }
  /* The side that can be changed is the filled one. */
  .to { border-color: transparent; background: var(--surface-container-highest); }
  .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .quality { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 16px; }
  .quality button {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 2px 6px;
    min-height: 68px;
    padding: 10px 12px 10px 16px;
    border: none;
    border-radius: var(--radius-m);
    background: var(--surface-container-highest);
    color: var(--on-surface);
    text-align: left;
    transition: background 150ms, box-shadow 150ms;
  }
  .quality button.on { background: var(--secondary-container); color: var(--on-secondary-container); box-shadow: inset 0 0 0 2px var(--primary); }
  .q-name { font-size: 15px; font-weight: 500; white-space: nowrap; }
  .note-line { grid-column: 1 / -1; font-size: 12px; opacity: 0.75; }
  .q-state { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; opacity: 0.75; white-space: nowrap; }
  .q-state.here { color: var(--primary); opacity: 1; }
  .first-fast { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 48px; margin: -4px 4px 16px; color: var(--on-surface); }
  .two { display: flex; flex-direction: column; gap: 2px; }
  .two .body-small { color: var(--on-surface-variant); }
  .first-fast input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .first-fast .switch {
    position: relative;
    flex: none;
    width: 52px;
    height: 32px;
    border: 2px solid var(--outline);
    border-radius: 16px;
    background: var(--surface-container-highest);
    transition: background 150ms;
  }
  .first-fast .switch::after {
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
  .remove { display: flex; margin: 16px auto 0; }
  dl { margin: 0; }
  dt { color: var(--on-surface); font-weight: 500; }
  dd { margin: 2px 0 14px; line-height: 1.45; }
  .main { width: 100%; height: 48px; justify-content: center; border-radius: 24px; }
  .filling { position: relative; overflow: hidden; background: var(--surface-container-highest); color: var(--on-surface); }
  .filling span {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--primary);
    color: var(--on-primary);
    transition: clip-path 600ms linear;
  }
  .note { margin: 12px 0 0; font-size: 13px; line-height: 1.45; text-align: center; }
  .err { color: var(--error); }

  .find { display: flex; align-items: center; gap: 4px; margin: -4px 0 12px -12px; }
  .find .text-field { flex: 1; min-width: 0; }
  .langs { height: 56dvh; padding-bottom: 8px; }
  h3 { margin: 16px 0 4px; color: var(--primary); }
  .lang { display: flex; align-items: center; margin: 0 -12px; border-radius: var(--radius-m); }
  .lang.on { background: var(--secondary-container); }
  .lang.on .name { color: var(--on-secondary-container); }
  .name {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
    min-height: 48px;
    padding: 0 12px;
    border: none;
    background: none;
    color: var(--on-surface);
    text-align: left;
  }
  .size { padding: 0 12px; }
  .nothing { padding: 32px 0; text-align: center; }
</style>
