// Fake Tauri backend for previewing the UI in a plain browser (Playwright WebKit with an iPhone
// profile: `npm run preview:ios`). Only loaded when VITE_MOCK_IPC is set; never in real builds.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type { LibraryItem } from "$lib/api";

const day = 86_400_000;
const now = Date.now();

// Covers are inline SVGs so the preview works offline.
const cover = (hue: number, label: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="hsl(${hue} 55% 55%)"/><text x="100" y="160" font-size="28" text-anchor="middle" fill="white" font-family="sans-serif">${label}</text></svg>`,
  )}`;

const titles = [
  "Lord of the Mysteries",
  "Omniscient Reader",
  "The Beginning After the End",
  "Shadow Slave",
  "Reverend Insanity",
  "Solo Leveling",
  "Release That Witch",
  "Overgeared",
  "Trash of the Count's Family",
];

const library: LibraryItem[] = titles.map((title, i) => ({
  id: i + 1,
  sourceId: "royalroad",
  url: `/novel/${i + 1}`,
  title,
  cover: cover((i * 40) % 360, title.split(" ")[0]),
  author: "Author",
  description: "A preview novel used by the mock backend.",
  genres: ["Fantasy", "Action"],
  status: "Ongoing",
  favorite: true,
  initialized: true,
  dateAdded: now - i * day,
  lastUpdate: now - i * day,
  kind: "novel",
  unread: (i * 7) % 23,
  total: 120 + i * 10,
  lastRead: now - i * 3_600_000,
  categoryIds: [],
  downloaded: i % 3 === 0 ? 10 : 0,
}));

const settings: Record<string, unknown> = { onboarded: true };

const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
  settings_get: () => settings,
  settings_set: (a) => {
    settings[a.key as string] = a.value;
  },
  library_list: () => library,
  categories_list: () => [],
  history_list: () => [],
  updates_list: () => [],
  sources_installed: () => [],
  sources_index: () => [],
  downloads_state: () => ({ active: null, queue: [], paused: false }),
  downloads_size: () => 0,
  downloads_location: () => ({ path: "/preview/downloads", isDefault: true }),
  now_ms: () => Date.now(),
};

export function installMockTauri() {
  mockWindows("main");
  mockIPC((cmd, args) => {
    const h = handlers[cmd];
    if (h) return h((args ?? {}) as Record<string, unknown>);
    if (cmd.startsWith("plugin:event|")) return 0;
    console.warn("[mock] unhandled command", cmd, args);
    return null;
  });
}
