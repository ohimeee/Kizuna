<script lang="ts">
  // The short version of Statistics, on More: four headline tiles and this week's screen time,
  // with a link to the full page.
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import { loadStats, usageTotal, type StatsView } from "$lib/statsView";
  import { duration } from "$lib/stats";

  let v = $state<StatsView | null>(null);
  onMount(async () => {
    v = await loadStats().catch(() => null);
  });

  const week = $derived(v ? v.usage.slice(-7) : []);
  const weekMax = $derived(Math.max(1, ...week.map(usageTotal)));
  const weekSum = $derived(week.reduce((s, d) => s + usageTotal(d), 0));
  const tiles = $derived(
    v
      ? [
          { icon: "local_library", value: (v.lib.novels + v.lib.manga).toLocaleString(), label: "Titles" },
          { icon: "done_all", value: v.lib.chaptersRead.toLocaleString(), label: "Chapters read" },
          { icon: "schedule", value: duration(usageTotal(v.today)), label: "Today" },
          {
            icon: "local_fire_department",
            value: `${v.streak.current} ${v.streak.current === 1 ? "day" : "days"}`,
            label: "Streak",
          },
        ]
      : [],
  );
  const dayLetter = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "narrow" });
  };
</script>

<a class="summary" href="/more/stats">
  <div class="head">
    <span class="title">Statistics</span>
    <span class="more">See all<Icon name="chevron_right" size={18} /></span>
  </div>

  <div class="body">
    {#if v}
      {#each tiles as t}
        <div class="tile">
          <span class="ic"><Icon name={t.icon} size={20} fill /></span>
          <span class="txt"><span class="v">{t.value}</span><span class="l">{t.label}</span></span>
        </div>
      {/each}
      <div class="tile week-tile">
        <span class="l">Screen time this week · <b>{duration(weekSum)}</b></span>
        <div class="week" aria-label="Screen time this week">
          {#each week as d, i}
            {@const t = usageTotal(d)}
            <div class="day" class:today={i === week.length - 1} title="{d.day}: {duration(t)}">
              <span class="track"><span class="fill" style:height="{t ? Math.max(10, (t / weekMax) * 100) : 0}%"></span></span>
              <span class="dl">{dayLetter(d.day)}</span>
            </div>
          {/each}
        </div>
      </div>
    {:else}
      {#each [0, 1, 2, 3] as _}<div class="tile loading"></div>{/each}
      <div class="tile week-tile loading"></div>
    {/if}
  </div>
</a>

<style>
  .summary {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 12px 12px;
    border-radius: var(--radius-l);
    background: var(--surface-container-low);
    color: inherit;
    text-decoration: none;
  }
  .summary:hover .tile { background: var(--surface-container-high); }
  .head { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 0 6px; }
  .title { font-size: 14px; font-weight: 600; }
  .more { display: inline-flex; align-items: center; color: var(--primary); font-size: 13px; font-weight: 500; }

  .body { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(220px, 1.6fr); gap: 8px; }
  .tile {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 72px;
    padding: 10px 12px;
    border-radius: var(--radius-m, 12px);
    background: var(--surface-container);
    transition: background 0.15s;
  }
  .ic {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--primary) 16%, transparent);
    color: var(--primary);
  }
  .txt { display: flex; flex-direction: column; min-width: 0; }
  .v { font-size: 18px; font-weight: 600; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .l { font-size: 12px; color: var(--on-surface-variant); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .l b { color: var(--on-surface); font-weight: 600; }
  .loading { opacity: 0.6; }

  .week-tile { flex-direction: column; align-items: stretch; gap: 6px; }
  .week { flex: 1; display: flex; align-items: stretch; justify-content: space-between; gap: 6px; min-height: 36px; }
  .day { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; max-width: 22px; }
  .track {
    flex: 1;
    position: relative;
    width: 100%;
    border-radius: 6px;
    background: color-mix(in srgb, var(--on-surface) 7%, transparent);
    overflow: hidden;
  }
  .fill {
    position: absolute;
    inset: auto 0 0 0;
    border-radius: 6px;
    background: color-mix(in srgb, var(--primary) 55%, transparent);
  }
  .today .fill { background: var(--primary); }
  .dl { font-size: 10px; line-height: 1; color: var(--on-surface-variant); }
  .today .dl { color: var(--primary); font-weight: 600; }

  @media (max-width: 760px) {
    .body { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .week-tile { grid-column: 1 / -1; }
  }
</style>
