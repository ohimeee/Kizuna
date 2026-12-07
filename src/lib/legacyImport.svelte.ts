// First launch after updating from the old Kotlin Kizuna (same Android app): Rust moves the old
// library, history and settings in (legacy.rs); this applies the settings the UI owns, installs
// the manga extensions the library uses, and shows what moved in <LegacyImportDialog>.
import { invoke } from "@tauri-apps/api/core";
import { errorText, type BackupImportResult } from "./api";
import { mangaApi } from "./manga";
import { isAndroid } from "./platform";
import { defaults, settings } from "./settings.svelte";

export interface LegacyImportResult extends BackupImportResult {
  excludedScanlators: Record<string, string[]>;
  settings: Record<string, unknown>;
  /** [id, name] */
  missingMangaSources: [string, string][];
  novelSourcesInstalled: number;
  storageDir: string | null;
}

class LegacyImportStore {
  /** "moving" while Rust reads the old app, "extensions" while installing, then "done". */
  phase = $state<"idle" | "moving" | "extensions" | "done" | "failed">("idle");
  result = $state<LegacyImportResult | null>(null);
  error = $state("");
  extensionsInstalled = $state(0);
  /** Manga sources still missing after installing (names from the old app). */
  stillMissing = $state<string[]>([]);
  open = $state(false);
  /** Bumped when the library changed, so open screens reload. */
  version = $state(0);

  /** Returns true when there was an old app to move from. */
  async run(): Promise<boolean> {
    if (!isAndroid) return false;
    let r: LegacyImportResult | null;
    try {
      this.phase = "moving";
      // Only opens the dialog if there's something to move (the call returns at once otherwise).
      const pending = invoke<LegacyImportResult | null>("legacy_import");
      const timer = setTimeout(() => (this.open = true), 300);
      r = await pending;
      clearTimeout(timer);
    } catch (e) {
      this.error = errorText(e);
      this.phase = "failed";
      this.open = true;
      return true;
    }
    if (!r) {
      this.phase = "idle";
      this.open = false;
      return false;
    }
    this.open = true;
    this.result = r;
    this.applySettings(r);
    this.version++;
    await this.installExtensions(r);
    this.phase = "done";
    this.version++;
    return true;
  }

  private applySettings(r: LegacyImportResult) {
    const d = defaults as Record<string, unknown>;
    for (const [k, v] of Object.entries(r.settings)) {
      if (k in d && v !== null && typeof v === typeof d[k]) settings.set(k as keyof typeof defaults, v as never);
    }
    const known = new Set(settings.values.mangaRepos);
    const fresh = [...new Set(r.repos.map((x) => x.trim()))].filter((x) => x && !known.has(x));
    if (fresh.length) settings.set("mangaRepos", [...settings.values.mangaRepos, ...fresh]);
    if (Object.keys(r.excludedScanlators).length) {
      settings.set("excludedScanlators", { ...settings.values.excludedScanlators, ...r.excludedScanlators });
    }
    settings.set("onboarded", true);
  }

  /** Installs, from the added repos, every extension whose sources the library uses. */
  private async installExtensions(r: LegacyImportResult) {
    const want = new Map(r.missingMangaSources);
    if (!want.size) return;
    this.phase = "extensions";
    try {
      const { extensions } = await mangaApi.repoList(settings.values.mangaRepos);
      const picks = extensions.filter((e) => e.sources.some((s) => want.has(s.id)));
      const seen = new Set<string>();
      for (const e of picks) {
        if (seen.has(e.pkg)) continue;
        seen.add(e.pkg);
        try {
          await mangaApi.install(e);
          this.extensionsInstalled++;
          for (const s of e.sources) want.delete(s.id);
        } catch (err) {
          console.error("installing", e.pkg, err);
        }
      }
    } catch (err) {
      console.error("listing repos", err);
    }
    // Whatever is left, by the old app's source names.
    this.stillMissing = [...new Set(want.values())];
  }
}

export const legacyImport = new LegacyImportStore();
