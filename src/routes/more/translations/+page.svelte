<script lang="ts">
  // Android: the chapters waiting to be translated (translations.svelte.ts).
  import { goBack } from "$lib/androidBack";
  import Icon from "$lib/components/Icon.svelte";
  import { languageName } from "$lib/reader/translate.svelte";
  import { translations } from "$lib/translations.svelte";

  const how = (q: (typeof translations.queue)[number]) => `${languageName(q.to)} · ${q.high ? "High quality" : "Fast"}`;
</script>

<div class="screen">
  <header class="top-bar">
    <button class="icon-btn" title="Back" onclick={goBack}><Icon name="arrow_back" /></button>
    <h1>Translation queue</h1>
    <button class="icon-btn" title={translations.paused ? "Go on" : "Pause"} disabled={!translations.queue.length} onclick={() => translations.pause(!translations.paused)}>
      <Icon name={translations.paused ? "play_arrow" : "pause"} />
    </button>
    <button class="icon-btn" title="Cancel all" disabled={!translations.queue.length} onclick={() => translations.cancel(translations.queue.map((q) => q.chapterId))}><Icon name="delete" /></button>
  </header>
  <div class="scroll">
    {#if !translations.queue.length}
      <div class="empty"><div class="face">(・ω・)</div><div>Nothing to translate</div><p class="body-small muted">Hold a chapter in a title's list, pick more if you like, and tap Translate.</p></div>
    {:else}
      <ul>
        {#each translations.queue as q, i (q.chapterId)}
          {@const now = translations.current === q.chapterId}
          <li class:now>
            <a class="text" href="/novel/{q.novelId}">
              <span class="body-medium ellipsis">{q.name}</span>
              <span class="body-small muted ellipsis">{q.title}</span>
              <span class="body-small muted ellipsis">{how(q)}{now ? ` · ${translations.percent}%` : ""}</span>
              {#if now}<span class="bar" role="progressbar" aria-valuenow={translations.percent} aria-label="Translated"><span style:width="{translations.percent}%"></span></span>{/if}
            </a>
            {#if i > 1 || (i === 1 && !now && translations.current === null)}<button class="icon-btn" title="Translate next" onclick={() => translations.next(q.chapterId)}><Icon name="vertical_align_top" size={20} /></button>{/if}
            <button class="icon-btn" title="Cancel" onclick={() => translations.cancel([q.chapterId])}><Icon name="close" size={20} /></button>
          </li>
        {/each}
      </ul>
      {#if translations.paused}<p class="body-small muted note">Paused</p>{/if}
    {/if}
  </div>
</div>

<style>
  ul { list-style: none; margin: 0; padding: 8px 16px; }
  li { display: flex; align-items: center; gap: 8px; padding: 8px 4px 8px 12px; border-radius: var(--radius-m); }
  li.now { background: var(--surface-container-high); }
  .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .ellipsis { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .bar { height: 4px; margin-top: 6px; border-radius: 2px; background: var(--surface-container-highest); overflow: hidden; }
  .bar span { display: block; height: 100%; border-radius: 2px; background: var(--primary); transition: width 600ms linear; }
  .note { padding: 0 28px; }
  .empty p { max-width: 260px; margin: 8px auto 0; text-align: center; }
</style>
