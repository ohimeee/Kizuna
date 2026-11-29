<script lang="ts">
  import "../app.css";
  import { page } from "$app/state";
  import NavRail from "$lib/components/NavRail.svelte";
  import Icon from "$lib/components/Icon.svelte";
  import Toasts from "$lib/components/Toasts.svelte";
  import ErrorLog from "$lib/components/ErrorLog.svelte";
  import { isIOS, isMobile } from "$lib/platform";
  import { api } from "$lib/api";
  import { swipeBack } from "$lib/swipeBack";
  import * as haptics from "$lib/haptics";
  import { settings } from "$lib/settings.svelte";
  import { downloads } from "$lib/downloads.svelte";
  import UpdateDialog from "$lib/components/UpdateDialog.svelte";
  import Onboarding from "$lib/components/Onboarding.svelte";
  import BackupImportDialog from "$lib/components/BackupImportDialog.svelte";
  import { onboarding } from "$lib/onboarding.svelte";
  import { updater } from "$lib/updater.svelte";
  import { applyTheme } from "$lib/theme/apply";
  import { onMount, tick, untrack } from "svelte";
  import { startUsageTracking } from "$lib/usage.svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";

  let { children } = $props();

  onMount(() => {
    startUsageTracking();
    // The window starts hidden (tauri.conf.json) so it never flashes white; the splash in
    // app.html is already painted by now, so show it.
    getCurrentWindow().show().catch(() => {});
    const shownAt = performance.now();
    settings.load().then(async () => {
      onboarding.checkFirstRun();
      await tick();
      // Startup is quicker than a blink, so hold the splash long enough to be seen (asked
      // 2026-11-26: ~0.8 s). The app keeps loading underneath; nothing waits on this.
      const SPLASH_MIN_MS = 800;
      await new Promise((r) => setTimeout(r, Math.max(0, SPLASH_MIN_MS - (performance.now() - shownAt))));
      const splash = document.getElementById("splash");
      if (splash) {
        splash.classList.add("hide");
        setTimeout(() => splash.remove(), 300);
      }
    });
    downloads.start();
    // Quiet update check shortly after start (skipped in dev builds).
    if (!import.meta.env.DEV) setTimeout(() => updater.check(true), 4000);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(settings.values.appTheme, settings.values.themeMode, settings.values.pureBlack);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  });

  $effect(() => {
    applyTheme(settings.values.appTheme, settings.values.themeMode, settings.values.pureBlack);
  });
  // iOS: native UI (status bar text, the verification sheet, pickers) follows the same Light/Dark
  // choice; "system" leaves it to the phone.
  $effect(() => {
    if (!isIOS || !settings.loaded) return;
    const mode = settings.values.themeMode;
    untrack(() => api.appearanceSet(mode).catch(() => {}));
  });

  // Swipe back from the left edge on phones, except on the tab roots (nothing to go back to).
  const TAB_ROOTS = ["/", "/library", "/updates", "/history", "/browse", "/more"];
  const canSwipeBack = $derived(isMobile && !TAB_ROOTS.includes(page.url.pathname));

  // The reader is full-window, no rail.
  const immersive = $derived(page.url.pathname.startsWith("/reader") || page.url.pathname.startsWith("/manga-reader"));
</script>

{#if settings.loaded}
  <div class="shell">
    {#if settings.values.incognito && !immersive}
      <!-- like Android's banner: never forget nothing is being saved (not in the full-window readers) -->
      <!-- clicking the bar turns it off (tooltip + hover tint are the hint) -->
      <button class="incognito-bar" title="Click to turn off incognito mode" onclick={() => settings.set("incognito", false)}>
        <span class="inc-msg">
          <Icon name="visibility_off" size={15} />
          <b>Incognito mode</b>
          <span class="inc-sub">History and reading progress aren't being saved</span>
        </span>
      </button>
    {/if}
    <div class="app" class:immersive>
      {#if !immersive}<NavRail />{/if}
      <main use:swipeBack={{ enabled: canSwipeBack, onBack: () => { haptics.impact("soft"); history.back(); } }}>{@render children()}</main>
    </div>
  </div>
{/if}
{#if settings.loaded && onboarding.open}<Onboarding />{/if}
<BackupImportDialog />
<Toasts />
<UpdateDialog />
{#if isMobile}<ErrorLog />{/if}

<style>
  /* dvh: iOS's 100vh includes the area under the toolbar. Safe areas: notch/status bar on top
     (bottom is handled by the tab bar). All insets are 0 on desktop. */
  .shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    height: 100dvh;
    padding-top: env(safe-area-inset-top);
    padding-left: env(safe-area-inset-left);
    padding-right: env(safe-area-inset-right);
    box-sizing: border-box;
  }
  .app {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  /* Phones: the rail becomes a bottom tab bar (NavRail.svelte), like the Android app. */
  @media (max-width: 600px) {
    .app { flex-direction: column-reverse; }
    main { height: auto; flex: 1; min-height: 0; }
  }
  .incognito-bar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
    height: 26px;
    padding: 0 16px;
    width: 100%;
    border: none;
    background: var(--tertiary-container, var(--secondary-container));
    color: var(--on-tertiary-container, var(--on-secondary-container));
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .incognito-bar:hover { background: color-mix(in srgb, currentColor 10%, var(--tertiary-container, var(--secondary-container))); }
  .inc-msg { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
  .inc-msg b { font-weight: 600; white-space: nowrap; }
  .inc-sub { opacity: 0.8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .inc-sub::before { content: "·"; margin-right: 8px; opacity: 0.7; }
  main {
    flex: 1;
    min-width: 0;
    height: 100%;
    background: var(--background);
  }
</style>
