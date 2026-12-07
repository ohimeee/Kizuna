// Importing a phone backup (More -> Library and the onboarding share it). The file picker,
// the import itself and the summary it leaves for <BackupImportDialog>.
import { toast } from "$lib/components/Toasts.svelte";
import { api, errorText, type BackupImportResult } from "./api";
import { settings } from "./settings.svelte";
import { isMobile } from "./platform";

class BackupImportStore {
  importing = $state(false);
  result = $state<BackupImportResult | null>(null);
  reposAdded = $state(0);
  dialogOpen = $state(false);

  /** Opens the file picker; must run from a click. */
  pick() {
    if (this.importing) return;
    const input = document.createElement("input");
    input.type = "file";
    // iOS and Android map `accept` to known file types and grey out the rest, and .tachibk isn't
    // one; there, allow any file (the import itself rejects anything that isn't a backup).
    if (!isMobile) input.accept = ".tachibk,.proto.gz,.gz";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file) this.run(file);
    };
    input.click();
  }

  private async run(file: File) {
    await this.runBytes(new Uint8Array(await file.arrayBuffer()));
  }

  /** Imports a backup's bytes (a picked file, or an automatic backup being restored). */
  async runBytes(bytes: Uint8Array) {
    if (this.importing) return;
    this.importing = true;
    try {
      const result = await api.backupImport(bytes);
      const known = new Set(settings.values.mangaRepos);
      const fresh = [...new Set(result.repos.map((r) => r.trim()))].filter((r) => r && !known.has(r));
      if (fresh.length) settings.set("mangaRepos", [...settings.values.mangaRepos, ...fresh]);
      this.reposAdded = fresh.length;
      this.result = result;
      this.dialogOpen = true;
    } catch (err) {
      toast(`Couldn't import: ${errorText(err)}`);
    } finally {
      this.importing = false;
    }
  }
}

export const backupImport = new BackupImportStore();
