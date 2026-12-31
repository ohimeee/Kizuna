<script lang="ts">
  // The novel reader's Translate button (Android): pick a language, download it once, and the
  // novel's chapters open translated until it's turned off here.
  import { onMount } from "svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import { errorText } from "$lib/api";
  import { settings } from "$lib/settings.svelte";
  import { baseLanguage, languageName, languages } from "./translate.svelte";

  let { open = $bindable(false), source, on, onturn }: {
    open: boolean;
    /** The language the novel is written in. */
    source: string;
    on: boolean;
    onturn: (on: boolean) => void;
  } = $props();

  let error = $state<string | null>(null);
  onMount(() => {
    languages.refresh(source).catch((e) => (error = errorText(e)));
  });

  const options = $derived((languages.all ?? []).map((l) => [l.code, languageName(l.code)] as const).sort((a, b) => a[1].localeCompare(b[1])));
  // Until one is picked: the phone's own language.
  const to = $derived.by(() => {
    const own = baseLanguage(navigator.language);
    return [settings.values.translateTo, own].find((l) => languages.get(l)) ?? "";
  });
  const high = $derived(settings.values.translateQuality === "high" && languages.highFor(to));
  const here = $derived(high ? !!languages.high?.here : !!languages.get(to)?.here);
  const megabytes = (l: string) => Math.round((languages.get(l)?.size ?? 0) / 1e6);

  async function start() {
    error = null;
    const target = to;
    try {
      // High quality with Fast first needs the language's small translator as well.
      const small = high && settings.values.translateFastFirst && !languages.get(target)?.here;
      if (!here || small) await (high ? languages.download("high", target) : languages.download(target));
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

<Dialog bind:open title={picking ? "Translate to" : "Translate"} header={picking ? search : undefined}>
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
        {#each [["fast", "Fast"], ["high", "High quality"]] as const as [q, label] (q)}
          <button role="radio" aria-checked={(q === "high") === high} class:on={(q === "high") === high} disabled={!!languages.downloading} onclick={() => pickQuality(q)}>{label}</button>
        {/each}
      </div>
    {/if}
    {#if high}
      <label class="first-fast">
        <span><span class="body-large">Show Fast first</span><span class="body-small">{settings.values.translateFastFirst ? "Read right away; the better text takes its place as you go" : "Wait for High quality and see the original until then"}</span></span>
        <input type="checkbox" role="switch" checked={settings.values.translateFastFirst} onchange={(e) => settings.set("translateFastFirst", e.currentTarget.checked)} />
        <span class="switch"></span>
      </label>
    {/if}
    {#if on && here}
      <button class="btn tonal main" onclick={() => { onturn(false); open = false; }}>Show original</button>
    {:else}
      <button class="btn main" disabled={!to || !!languages.downloading} onclick={start}>
        {#if languages.downloading}<div class="spinner small"></div>Downloading… {Math.round(languages.progress * 100)}%{:else}Translate this novel{/if}
      </button>
    {/if}
    {#if error}<p class="note err" role="alert">{error}</p>
    {:else if high}
      <p class="note">{here ? "" : `Downloads once, ${((languages.high?.size ?? 0) / 1e9).toFixed(1)} GB, for every language. `}More accurate but slow: a chapter can take several minutes, and it uses more battery.</p>
      {#if here && !on}<button class="btn text remove" onclick={() => remove("high")}>Delete High quality ({((languages.high?.size ?? 0) / 1e9).toFixed(1)} GB)</button>{/if}
    {:else if to && !here}<p class="note">{languageName(to)} downloads once, {megabytes(to)} MB, then works offline.</p>
    {/if}
    <p class="note">Translated on your phone, by {high ? "Tencent's Hy-MT3" : "Mozilla's translator"}. Names and jokes can come out wrong.</p>
  {/if}
</Dialog>

<style>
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
  .quality { display: grid; grid-template-columns: 1fr 1fr; margin-bottom: 16px; border: 1px solid var(--outline-variant); border-radius: 22px; overflow: hidden; }
  .quality button { height: 44px; border: none; background: none; color: var(--on-surface-variant); font-weight: 500; }
  .quality button.on { background: var(--secondary-container); color: var(--on-secondary-container); }
  .first-fast { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; margin: -4px 0 16px; color: var(--on-surface); }
  .first-fast > span:first-child { display: flex; flex-direction: column; gap: 2px; }
  .first-fast .body-small { color: var(--on-surface-variant); }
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
  .remove { display: block; margin: 4px auto 0; }
  .main { width: 100%; height: 48px; justify-content: center; border-radius: 24px; }
  .note { margin: 12px 0 0; font-size: 13px; line-height: 1.45; text-align: center; }
  .note + .note { margin-top: 4px; }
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
